import { WorldId } from '../shared/types.ts';

function readStoredVolume(key: string, fallback: number): number {
  try {
    if (typeof localStorage === 'undefined') return fallback;
    const raw = localStorage.getItem(key);
    if (raw === null) return fallback;
    const num = Number(raw);
    if (Number.isFinite(num)) return Math.max(0, Math.min(1, num));
  } catch {
    // Ignore storage errors
  }
  return fallback;
}

class SoundEngine {
  private ctx: AudioContext | null = null;
  private musicTimer: number | null = null;
  private currentTrack: string | null = null;
  private stepIdx = 0;

  // Continuous speed-reactive Car Engine synth nodes
  private engineOsc: OscillatorNode | null = null;
  private engineSubOsc: OscillatorNode | null = null;
  private engineFilter: BiquadFilterNode | null = null;
  private engineGain: GainNode | null = null;
  private lastBrakeSfxMs = 0;
  private lastCollisionSfxMs = 0;

  public sfxVolume = readStoredVolume('cc_sfx_vol', 0.72);
  public musicVolume = readStoredVolume('cc_music_vol', 0.42);
  public muted = false;

  public setMusicVolume(v: number): void {
    this.musicVolume = Math.max(0, Math.min(1, v));
    try {
      localStorage.setItem('cc_music_vol', String(this.musicVolume));
    } catch {
      // Ignore storage errors
    }
  }

  public setSfxVolume(v: number): void {
    this.sfxVolume = Math.max(0, Math.min(1, v));
    try {
      localStorage.setItem('cc_sfx_vol', String(this.sfxVolume));
    } catch {
      // Ignore storage errors
    }
    if (this.engineGain && this.ctx && (this.muted || this.sfxVolume <= 0.01)) {
      this.engineGain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.04);
    }
  }

  private ensureContext(allowCreate = true): AudioContext | null {
    if (this.muted) return null;
    if (!this.ctx && allowCreate && typeof window !== 'undefined') {
      const AC =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (AC) this.ctx = new AC();
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  public unlock(): void {
    const ctx = this.ensureContext(true);
    if (ctx && ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }
  }

  public isRunning(): boolean {
    return Boolean(this.ctx && this.ctx.state === 'running');
  }

  private playTone(
    freq: number,
    endFreq: number,
    duration: number,
    type: OscillatorType,
    volume: number,
    delay = 0,
    requireRunning = false,
  ): void {
    const ctx = this.ensureContext(!requireRunning);
    if (!ctx || volume <= 0.0005) return;
    if (requireRunning && ctx.state !== 'running') return;
    const now = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    if (endFreq !== freq) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(30, endFreq), now + duration);
    }
    gain.gain.setValueAtTime(0.0008, now);
    gain.gain.linearRampToValueAtTime(volume, now + Math.min(0.022, duration * 0.25));
    gain.gain.exponentialRampToValueAtTime(0.0008, now + duration);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + duration + 0.025);
  }

  private playHiHat(volume: number, delay = 0, requireRunning = false): void {
    const ctx = this.ensureContext(!requireRunning);
    if (!ctx || volume <= 0.0005) return;
    if (requireRunning && ctx.state !== 'running') return;
    const now = ctx.currentTime + delay;
    const len = Math.floor(ctx.sampleRate * 0.045);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) {
      data[i] = (Math.random() * 2 - 1) * (1 - i / len);
    }
    const src = ctx.createBufferSource();
    src.buffer = buf;

    const filter = ctx.createBiquadFilter();
    filter.type = 'highpass';
    filter.frequency.value = 5400;

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(volume, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.045);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(ctx.destination);
    src.start(now);
  }

  public updateCarEngine(
    speed: number,
    throttle: number,
    turbo: boolean,
    braking: boolean,
    destroyed: boolean,
  ): void {
    if (this.muted || this.sfxVolume <= 0.01 || destroyed) {
      if (this.engineGain && this.ctx) {
        this.engineGain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.05);
      }
      return;
    }

    const ctx = this.ensureContext();
    if (!ctx || ctx.state !== 'running') return;

    if (!this.engineOsc || !this.engineSubOsc || !this.engineFilter || !this.engineGain) {
      const osc = ctx.createOscillator();
      const sub = ctx.createOscillator();
      const filter = ctx.createBiquadFilter();
      const gain = ctx.createGain();

      // Warm, non-fatiguing engine hum (triangle + soft sine sub, low gentle Q)
      osc.type = 'triangle';
      sub.type = 'sine';
      filter.type = 'lowpass';
      filter.Q.value = 0.65;
      gain.gain.value = 0;

      osc.connect(filter);
      sub.connect(filter);
      filter.connect(gain);
      gain.connect(ctx.destination);

      osc.start();
      sub.start();

      this.engineOsc = osc;
      this.engineSubOsc = sub;
      this.engineFilter = filter;
      this.engineGain = gain;
    }

    const absSpeed = Math.min(48, Math.abs(speed));
    const speedRatio = absSpeed / 40;
    const revBias = Math.max(0, throttle) * 0.14;
    const baseFreq = turbo
      ? 72 + speedRatio * 48
      : 44 + speedRatio * 54 + revBias * 16;

    const now = ctx.currentTime;
    this.engineOsc.frequency.setTargetAtTime(baseFreq, now, 0.08);
    this.engineSubOsc.frequency.setTargetAtTime(baseFreq * 0.5, now, 0.08);
    this.engineFilter.frequency.setTargetAtTime(
      turbo ? 460 : 155 + speedRatio * 235 + revBias * 85,
      now,
      0.09,
    );

    const isIdle = absSpeed < 1.5 && revBias < 0.05;
    const rawLevel = isIdle
      ? 0.009
      : 0.014 + Math.min(1, speedRatio * 0.85 + revBias) * 0.022 + (turbo ? 0.01 : 0);
    const targetGain = rawLevel * this.sfxVolume;
    this.engineGain.gain.setTargetAtTime(targetGain, now, 0.08);

    if (braking && absSpeed > 9.5) {
      this.playCarBrake();
    }
  }

  public stopCarEngine(): void {
    try {
      if (this.engineOsc) {
        this.engineOsc.stop();
        this.engineOsc.disconnect();
      }
      if (this.engineSubOsc) {
        this.engineSubOsc.stop();
        this.engineSubOsc.disconnect();
      }
      this.engineFilter?.disconnect();
      this.engineGain?.disconnect();
    } catch {
      // Ignore already stopped oscillators
    }
    this.engineOsc = null;
    this.engineSubOsc = null;
    this.engineFilter = null;
    this.engineGain = null;
  }

  public playJump(): void {
    this.playTone(260, 560, 0.16, 'sine', 0.22 * this.sfxVolume);
  }

  public playBounce(): void {
    this.playTone(220, 780, 0.28, 'triangle', 0.3 * this.sfxVolume);
  }

  public playStep(onIce = false): void {
    this.playTone(onIce ? 880 : 140, onIce ? 620 : 95, 0.05, 'triangle', 0.07 * this.sfxVolume);
  }

  public playRopeStrain(): void {
    this.playTone(130, 175, 0.12, 'sawtooth', 0.05 * this.sfxVolume);
  }

  public playHit(): void {
    this.playTone(180, 65, 0.2, 'sawtooth', 0.26 * this.sfxVolume);
  }

  public playKO(): void {
    this.playTone(420, 110, 0.38, 'sawtooth', 0.28 * this.sfxVolume);
    this.playTone(290, 80, 0.35, 'square', 0.15 * this.sfxVolume, 0.08);
  }

  public playRevive(): void {
    this.playTone(440, 587, 0.12, 'triangle', 0.22 * this.sfxVolume, 0);
    this.playTone(587, 880, 0.22, 'triangle', 0.24 * this.sfxVolume, 0.1);
  }

  public playCheckpoint(): void {
    const notes = [523.25, 659.25, 783.99, 1046.5];
    notes.forEach((n, idx) => {
      this.playTone(n, n, 0.14, 'triangle', 0.2 * this.sfxVolume, idx * 0.07);
    });
  }

  public playInfect(): void {
    this.playTone(190, 95, 0.28, 'sawtooth', 0.24 * this.sfxVolume);
    this.playTone(120, 62, 0.35, 'triangle', 0.18 * this.sfxVolume, 0.08);
  }

  public playKnife(): void {
    this.playTone(920, 210, 0.14, 'sawtooth', 0.28 * this.sfxVolume);
    this.playTone(320, 90, 0.22, 'square', 0.16 * this.sfxVolume, 0.05);
  }

  public playObjective(): void {
    const notes = [523.25, 659.25, 987.77];
    notes.forEach((n, idx) => {
      this.playTone(n, n, 0.14, 'triangle', 0.22 * this.sfxVolume, idx * 0.07);
    });
  }

  public playBlackout(): void {
    this.playTone(310, 68, 0.55, 'sawtooth', 0.24 * this.sfxVolume);
  }

  public playPowerRestored(): void {
    this.playTone(220, 660, 0.32, 'triangle', 0.24 * this.sfxVolume);
  }

  public playRadar(): void {
    this.playTone(880, 1320, 0.16, 'sine', 0.22 * this.sfxVolume);
    this.playTone(1320, 880, 0.18, 'sine', 0.16 * this.sfxVolume, 0.16);
  }

  public playDoorLock(): void {
    this.playTone(240, 140, 0.22, 'square', 0.2 * this.sfxVolume);
  }

  public playHideEnter(): void {
    this.playTone(320, 180, 0.16, 'triangle', 0.2 * this.sfxVolume);
  }

  public playHideExit(): void {
    this.playTone(210, 420, 0.16, 'triangle', 0.2 * this.sfxVolume);
  }

  public playCapture(): void {
    this.playTone(540, 120, 0.28, 'sawtooth', 0.28 * this.sfxVolume);
    this.playTone(260, 80, 0.3, 'square', 0.16 * this.sfxVolume, 0.06);
  }

  public playHuntStart(): void {
    const notes = [330, 440, 587.3, 659.25];
    notes.forEach((n, idx) => {
      this.playTone(n, n, 0.16, 'triangle', 0.22 * this.sfxVolume, idx * 0.08);
    });
  }

  public playVictory(): void {
    const notes = [523.25, 659.25, 783.99, 1046.5, 1318.5];
    notes.forEach((n, idx) => {
      this.playTone(n, n, 0.22, 'triangle', 0.26 * this.sfxVolume, idx * 0.1);
    });
  }

  public playDefeat(): void {
    const notes = [392, 349.2, 311.1, 261.6];
    notes.forEach((n, idx) => {
      this.playTone(n, n * 0.96, 0.24, 'sawtooth', 0.16 * this.sfxVolume, idx * 0.13);
    });
  }

  public playCarBox(): void {
    this.playTone(587.3, 880, 0.11, 'triangle', 0.22 * this.sfxVolume, 0);
    this.playTone(880, 1174.7, 0.14, 'triangle', 0.2 * this.sfxVolume, 0.06);
  }

  public playCarMissile(): void {
    this.playTone(620, 190, 0.24, 'sawtooth', 0.24 * this.sfxVolume);
    this.playTone(940, 310, 0.18, 'triangle', 0.14 * this.sfxVolume, 0.03);
  }

  public playCarTurbo(): void {
    this.playTone(190, 540, 0.28, 'triangle', 0.16 * this.sfxVolume);
    this.playTone(285, 720, 0.24, 'sine', 0.12 * this.sfxVolume, 0.03);
  }

  public playCarLightning(): void {
    this.playTone(980, 140, 0.32, 'square', 0.24 * this.sfxVolume);
    this.playTone(480, 90, 0.35, 'sawtooth', 0.18 * this.sfxVolume, 0.05);
  }

  public playCarShockwave(): void {
    this.playTone(360, 110, 0.3, 'sine', 0.28 * this.sfxVolume);
    this.playTone(720, 220, 0.26, 'triangle', 0.16 * this.sfxVolume, 0.03);
  }

  public playCarRepair(): void {
    this.playTone(440, 660, 0.12, 'triangle', 0.22 * this.sfxVolume, 0);
    this.playTone(660, 990, 0.18, 'triangle', 0.22 * this.sfxVolume, 0.09);
  }

  public playCarShield(): void {
    this.playTone(392, 784, 0.22, 'sine', 0.22 * this.sfxVolume);
  }

  public playCarShieldBlock(): void {
    this.playTone(880, 520, 0.18, 'triangle', 0.25 * this.sfxVolume);
  }

  public playCarExplode(): void {
    this.playTone(160, 42, 0.45, 'sawtooth', 0.32 * this.sfxVolume);
    this.playTone(120, 38, 0.42, 'square', 0.22 * this.sfxVolume, 0.04);
  }

  public playCarJump(): void {
    this.playTone(210, 690, 0.24, 'triangle', 0.24 * this.sfxVolume);
    this.playTone(340, 920, 0.2, 'sine', 0.16 * this.sfxVolume, 0.03);
  }

  public playCarLand(): void {
    this.playTone(135, 52, 0.16, 'triangle', 0.26 * this.sfxVolume);
    this.playTone(88, 38, 0.14, 'sine', 0.2 * this.sfxVolume, 0.02);
  }

  public playCarBrake(): void {
    const now = performance.now();
    if (now - this.lastBrakeSfxMs < 320) return;
    this.lastBrakeSfxMs = now;
    this.playTone(540, 320, 0.11, 'triangle', 0.038 * this.sfxVolume);
  }

  public playCarCollision(): void {
    const now = performance.now();
    if (now - this.lastCollisionSfxMs < 180) return;
    this.lastCollisionSfxMs = now;
    this.playTone(170, 58, 0.16, 'sawtooth', 0.24 * this.sfxVolume);
    this.playTone(280, 95, 0.12, 'square', 0.14 * this.sfxVolume, 0.02);
  }

  public playCarLap(): void {
    const notes = [523.25, 659.25, 783.99, 1046.5];
    notes.forEach((n, idx) => {
      this.playTone(n, n, 0.13, 'triangle', 0.22 * this.sfxVolume, idx * 0.06);
    });
  }

  public startMenuMusic(): void {
    if (this.currentTrack === 'menu' && this.musicTimer !== null) return;
    this.stopMusic();
    this.currentTrack = 'menu';
    this.stepIdx = 0;

    // Catchy, warm arcade home/lobby groove (C - G - Am - F progression)
    const melody = [
      523.25, 0, 659.25, 783.99, 659.25, 0, 587.33, 523.25,
      493.88, 0, 587.33, 783.99, 659.25, 0, 587.33, 493.88,
      440.0, 0, 523.25, 659.25, 587.33, 0, 523.25, 440.0,
      349.23, 440.0, 523.25, 659.25, 587.33, 0, 659.25, 783.99,
    ];
    const chords = [
      261.63, 0, 329.63, 0, 261.63, 0, 329.63, 0,
      246.94, 0, 293.66, 0, 246.94, 0, 293.66, 0,
      220.0, 0, 261.63, 0, 220.0, 0, 261.63, 0,
      174.61, 0, 220.0, 0, 196.0, 0, 246.94, 0,
    ];
    const bass = [
      130.81, 0, 0, 130.81, 130.81, 0, 196.0, 0,
      123.47, 0, 0, 123.47, 123.47, 0, 196.0, 0,
      110.0, 0, 0, 110.0, 110.0, 0, 164.81, 0,
      87.31, 0, 0, 87.31, 98.0, 0, 146.83, 0,
    ];

    this.musicTimer = window.setInterval(() => {
      if (this.muted || this.musicVolume <= 0.01 || !this.isRunning()) return;
      const i = this.stepIdx % melody.length;
      const mNote = melody[i];
      const cNote = chords[i];
      const bNote = bass[i];

      if (mNote > 0) {
        this.playTone(mNote, mNote, 0.16, 'triangle', 0.08 * this.musicVolume, 0, true);
      }
      if (cNote > 0) {
        this.playTone(cNote, cNote, 0.2, 'sine', 0.045 * this.musicVolume, 0, true);
      }
      if (bNote > 0) {
        this.playTone(bNote, bNote, 0.22, 'sine', 0.085 * this.musicVolume, 0, true);
      }
      if (i % 4 === 2) {
        this.playHiHat(0.018 * this.musicVolume, 0, true);
      }
      this.stepIdx++;
    }, 175);
  }

  public startWorldMusic(worldId: WorldId): void {
    const trackKey = `world_${worldId}`;
    if (this.currentTrack === trackKey && this.musicTimer !== null) return;
    this.stopMusic();
    this.currentTrack = trackKey;
    this.stepIdx = 0;

    if (worldId === 'circuit') {
      // Clean, upbeat Grand Prix track with warm triangle bass & melodic arpeggio (no harsh sawtooth)
      const melody = [
        440.0, 0, 523.25, 659.25, 0, 587.33, 523.25, 659.25,
        783.99, 0, 659.25, 587.33, 523.25, 0, 440.0, 523.25,
        392.0, 0, 493.88, 587.33, 0, 523.25, 493.88, 587.33,
        659.25, 0, 587.33, 523.25, 587.33, 659.25, 783.99, 0,
      ];
      const bass = [
        110.0, 0, 110.0, 164.81, 130.81, 0, 130.81, 196.0,
        146.83, 0, 146.83, 220.0, 130.81, 0, 196.0, 0,
        98.0, 0, 98.0, 146.83, 123.47, 0, 123.47, 196.0,
        146.83, 0, 164.81, 0, 196.0, 0, 146.83, 0,
      ];
      this.musicTimer = window.setInterval(() => {
        if (this.muted || this.musicVolume <= 0.01 || !this.isRunning()) return;
        const i = this.stepIdx % melody.length;
        const mNote = melody[i];
        const bNote = bass[i];
        if (mNote > 0) {
          this.playTone(mNote, mNote, 0.14, 'triangle', 0.08 * this.musicVolume, 0, true);
        }
        if (bNote > 0) {
          this.playTone(bNote, bNote, 0.17, 'sine', 0.095 * this.musicVolume, 0, true);
        }
        if (i % 4 === 2) {
          this.playHiHat(0.022 * this.musicVolume, 0, true);
        }
        this.stepIdx++;
      }, 155);
      return;
    }

    const scales: Record<WorldId, { notes: number[]; tempoMs: number; wave: OscillatorType }> = {
      island: { notes: [293.7, 369.9, 440, 587.3, 440, 392, 329.6, 440], tempoMs: 185, wave: 'triangle' },
      lab: { notes: [220, 261.6, 246.9, 293.7, 220, 207.7, 246.9, 196], tempoMs: 260, wave: 'sine' },
      complex: { notes: [246.9, 293.7, 329.6, 293.7, 220, 261.6, 293.7, 246.9], tempoMs: 240, wave: 'sine' },
      circuit: { notes: [329.6, 392, 440, 523.3, 659.3, 523.3, 440, 392], tempoMs: 155, wave: 'triangle' },
    };

    const cfg = scales[worldId] || scales.island;
    this.musicTimer = window.setInterval(() => {
      if (this.muted || this.musicVolume <= 0.01 || !this.isRunning()) return;
      const note = cfg.notes[this.stepIdx % cfg.notes.length];
      const bass = note * 0.5;
      this.playTone(note, note, 0.14, cfg.wave, 0.08 * this.musicVolume, 0, true);
      if (this.stepIdx % 2 === 0) {
        this.playTone(bass, bass, 0.2, 'sine', 0.09 * this.musicVolume, 0, true);
      }
      this.stepIdx++;
    }, cfg.tempoMs);
  }

  public startPodiumMusic(): void {
    if (this.currentTrack === 'podium' && this.musicTimer !== null) return;
    this.stopMusic();
    this.currentTrack = 'podium';
    this.stepIdx = 0;

    // Celebratory Victory Ceremony Fanfare + uplifting major-key podium groove
    const fanfare = [523.25, 659.25, 783.99, 1046.5];
    fanfare.forEach((n, idx) => {
      this.playTone(n, n, 0.26, 'triangle', 0.13 * this.musicVolume, idx * 0.11);
    });

    const groove = [
      523.25, 659.25, 783.99, 1046.5, 783.99, 659.25, 587.33, 783.99,
      659.25, 783.99, 880, 1046.5, 987.77, 783.99, 659.25, 523.25,
    ];
    this.musicTimer = window.setInterval(() => {
      if (this.muted || this.musicVolume <= 0.01 || !this.isRunning()) return;
      const i = this.stepIdx % groove.length;
      const note = groove[i];
      this.playTone(note, note, 0.16, 'triangle', 0.085 * this.musicVolume, 0, true);
      if (i % 4 === 0) {
        this.playTone(note * 0.25, note * 0.25, 0.28, 'sine', 0.09 * this.musicVolume, 0, true);
      }
      this.stepIdx++;
    }, 185);
  }

  public stopMusic(): void {
    if (this.musicTimer !== null) {
      clearInterval(this.musicTimer);
      this.musicTimer = null;
    }
    this.currentTrack = null;
  }
}

export const soundEngine = new SoundEngine();

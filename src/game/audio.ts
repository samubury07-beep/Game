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

function makeSoftClipCurve(amount = 2.4): Float32Array<ArrayBuffer> {
  const n = 512;
  const buf = new ArrayBuffer(n * 4);
  const curve = new Float32Array(buf);
  for (let i = 0; i < n; i++) {
    const x = (i * 2) / n - 1;
    curve[i] = Math.tanh(x * amount) / Math.tanh(amount);
  }
  return curve;
}

type StepSchedulerFn = (step: number, time: number) => void;

class SoundEngine {
  private ctx: AudioContext | null = null;
  private compressor: DynamicsCompressorNode | null = null;
  private musicGain: GainNode | null = null;
  private sfxGain: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;

  // Lookahead music scheduler state (immune to React route switches / GC / frame hitches)
  private musicTimer: number | null = null;
  private currentTrack: string | null = null;
  private stepIdx = 0;
  private nextNoteTime = 0;
  private stepDurationSec = 0.13;
  private stepCount = 32;
  private activeScheduler: StepSchedulerFn | null = null;

  // Continuous multi-layered Car Engine + Exhaust + Turbo + Tire Screech nodes
  private engineCombustionOsc: OscillatorNode | null = null;
  private engineHarmonicOsc: OscillatorNode | null = null;
  private engineSubOsc: OscillatorNode | null = null;
  private engineShaper: WaveShaperNode | null = null;
  private engineBodyFilter: BiquadFilterNode | null = null;
  private engineGain: GainNode | null = null;

  private engineExhaustSrc: AudioBufferSourceNode | null = null;
  private engineExhaustFilter: BiquadFilterNode | null = null;
  private engineExhaustGain: GainNode | null = null;

  private turboWhineOsc: OscillatorNode | null = null;
  private turboWhineGain: GainNode | null = null;

  private tireNoiseSrc: AudioBufferSourceNode | null = null;
  private tireFilter: BiquadFilterNode | null = null;
  private tireGain: GainNode | null = null;

  private currentGear = 1;
  private smoothRpm = 0.14;
  private prevThrottle = 0;
  private lastExhaustPopMs = 0;
  private lastBrakeSfxMs = 0;
  private lastCollisionSfxMs = 0;
  private visibilityHooked = false;

  public sfxVolume = readStoredVolume('cc_sfx_vol', 0.72);
  public musicVolume = readStoredVolume('cc_music_vol', 0.42);
  public muted = false;

  private syncBusGains(): void {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    if (this.musicGain) {
      const m = this.muted ? 0 : this.musicVolume;
      this.musicGain.gain.setTargetAtTime(m, now, 0.04);
    }
    if (this.sfxGain) {
      const s = this.muted ? 0 : this.sfxVolume;
      this.sfxGain.gain.setTargetAtTime(s, now, 0.03);
    }
  }

  public setMusicVolume(v: number): void {
    this.musicVolume = Math.max(0, Math.min(1, v));
    try {
      localStorage.setItem('cc_music_vol', String(this.musicVolume));
    } catch {
      // Ignore storage errors
    }
    this.syncBusGains();
  }

  public setSfxVolume(v: number): void {
    this.sfxVolume = Math.max(0, Math.min(1, v));
    try {
      localStorage.setItem('cc_sfx_vol', String(this.sfxVolume));
    } catch {
      // Ignore storage errors
    }
    this.syncBusGains();
    if (this.engineGain && this.ctx && (this.muted || this.sfxVolume <= 0.01)) {
      this.engineGain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.04);
    }
  }

  private hookVisibilityResume(): void {
    if (this.visibilityHooked || typeof document === 'undefined') return;
    this.visibilityHooked = true;
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && this.ctx && this.ctx.state === 'suspended') {
        this.ctx.resume().catch(() => {});
      }
    });
  }

  private ensureContext(allowCreate = true): AudioContext | null {
    this.hookVisibilityResume();
    if (!this.ctx && allowCreate && typeof window !== 'undefined') {
      const AC =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (AC) {
        const ctx = new AC();
        const compressor = ctx.createDynamicsCompressor();
        compressor.threshold.value = -11;
        compressor.knee.value = 12;
        compressor.ratio.value = 4;
        compressor.attack.value = 0.004;
        compressor.release.value = 0.14;
        compressor.connect(ctx.destination);

        const musicGain = ctx.createGain();
        musicGain.gain.value = this.muted ? 0 : this.musicVolume;
        musicGain.connect(compressor);

        const sfxGain = ctx.createGain();
        sfxGain.gain.value = this.muted ? 0 : this.sfxVolume;
        sfxGain.connect(compressor);

        this.ctx = ctx;
        this.compressor = compressor;
        this.musicGain = musicGain;
        this.sfxGain = sfxGain;
      }
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    this.syncBusGains();
    return this.ctx;
  }

  private getNoiseBuffer(ctx: AudioContext): AudioBuffer {
    if (this.noiseBuffer && this.noiseBuffer.sampleRate === ctx.sampleRate) {
      return this.noiseBuffer;
    }
    const len = Math.floor(ctx.sampleRate * 1.6);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    // Slightly warm pink-ish/white blend so noise textures never sound shrill
    let b0 = 0;
    let b1 = 0;
    for (let i = 0; i < len; i++) {
      const white = Math.random() * 2 - 1;
      b0 = 0.72 * b0 + white * 0.28;
      b1 = 0.35 * b1 + white * 0.65;
      data[i] = Math.max(-1, Math.min(1, b0 * 0.45 + b1 * 0.55));
    }
    this.noiseBuffer = buf;
    return buf;
  }

  public unlock(): void {
    const ctx = this.ensureContext(true);
    if (!ctx) return;
    if (ctx.state === 'suspended') {
      ctx
        .resume()
        .then(() => {
          if (this.currentTrack && this.activeScheduler) {
            this.nextNoteTime = ctx.currentTime + 0.02;
          }
        })
        .catch(() => {});
    }
  }

  public isRunning(): boolean {
    return Boolean(this.ctx && this.ctx.state === 'running');
  }

  private playToneAt(
    freq: number,
    endFreq: number,
    duration: number,
    type: OscillatorType,
    volume: number,
    when: number,
    bus: 'sfx' | 'music' = 'sfx',
    filterCutoff?: number,
  ): void {
    if (this.muted || volume <= 0.0005) return;
    const ctx = this.ensureContext(bus === 'sfx');
    if (!ctx || ctx.state !== 'running') return;
    const dest = bus === 'music' ? this.musicGain : this.sfxGain;
    if (!dest) return;

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(Math.max(24, freq), when);
    if (endFreq !== freq) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(24, endFreq), when + duration);
    }

    const attack = Math.min(0.016, duration * 0.22);
    gain.gain.setValueAtTime(0.0005, when);
    gain.gain.linearRampToValueAtTime(volume, when + attack);
    gain.gain.exponentialRampToValueAtTime(0.0005, when + duration);

    if (filterCutoff) {
      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(filterCutoff, when);
      filter.Q.value = 0.9;
      osc.connect(filter);
      filter.connect(gain);
    } else {
      osc.connect(gain);
    }
    gain.connect(dest);
    osc.start(when);
    osc.stop(when + duration + 0.03);
  }

  private playTone(
    freq: number,
    endFreq: number,
    duration: number,
    type: OscillatorType,
    volume: number,
    delay = 0,
  ): void {
    if (this.muted || this.sfxVolume <= 0.01 || volume <= 0.0005) return;
    const ctx = this.ensureContext(true);
    if (!ctx) return;
    this.playToneAt(freq, endFreq, duration, type, volume, ctx.currentTime + delay, 'sfx');
  }

  private playNoiseBurstAt(
    duration: number,
    filterType: BiquadFilterType,
    startFreq: number,
    endFreq: number,
    q: number,
    volume: number,
    when: number,
    bus: 'sfx' | 'music' = 'sfx',
  ): void {
    if (this.muted || volume <= 0.0005) return;
    const ctx = this.ensureContext(bus === 'sfx');
    if (!ctx || ctx.state !== 'running') return;
    const dest = bus === 'music' ? this.musicGain : this.sfxGain;
    if (!dest) return;

    const src = ctx.createBufferSource();
    src.buffer = this.getNoiseBuffer(ctx);
    src.loop = false;

    const filter = ctx.createBiquadFilter();
    filter.type = filterType;
    filter.Q.value = q;
    filter.frequency.setValueAtTime(Math.max(40, startFreq), when);
    if (endFreq !== startFreq) {
      filter.frequency.exponentialRampToValueAtTime(Math.max(40, endFreq), when + duration);
    }

    const gain = ctx.createGain();
    const attack = Math.min(0.012, duration * 0.2);
    gain.gain.setValueAtTime(0.0005, when);
    gain.gain.linearRampToValueAtTime(volume, when + attack);
    gain.gain.exponentialRampToValueAtTime(0.0005, when + duration);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(dest);
    const offset = Math.random() * 0.6;
    src.start(when, offset, duration + 0.02);
  }

  private playNoiseBurst(
    duration: number,
    filterType: BiquadFilterType,
    startFreq: number,
    endFreq: number,
    q: number,
    volume: number,
    delay = 0,
  ): void {
    if (this.muted || this.sfxVolume <= 0.01 || volume <= 0.0005) return;
    const ctx = this.ensureContext(true);
    if (!ctx) return;
    this.playNoiseBurstAt(
      duration,
      filterType,
      startFreq,
      endFreq,
      q,
      volume,
      ctx.currentTime + delay,
      'sfx',
    );
  }

  // Drum synthesizers for music scheduler
  private playKickAt(when: number, volume: number): void {
    this.playToneAt(138, 42, 0.14, 'sine', volume, when, 'music');
    this.playToneAt(220, 62, 0.045, 'triangle', volume * 0.45, when, 'music');
  }

  private playSnareAt(when: number, volume: number): void {
    this.playNoiseBurstAt(0.11, 'bandpass', 2100, 1100, 0.85, volume * 0.72, when, 'music');
    this.playToneAt(185, 110, 0.08, 'triangle', volume * 0.42, when, 'music');
  }

  private playHiHatAt(when: number, volume: number, open = false): void {
    this.playNoiseBurstAt(
      open ? 0.12 : 0.042,
      'highpass',
      open ? 6200 : 7400,
      7800,
      0.8,
      volume,
      when,
      'music',
    );
  }

  private playChordPadAt(notes: number[], duration: number, volume: number, when: number): void {
    for (const n of notes) {
      this.playToneAt(n, n, duration, 'triangle', volume, when, 'music', 1350);
    }
  }

  private playSynthLeadAt(
    freq: number,
    duration: number,
    volume: number,
    when: number,
    cutoff = 2400,
  ): void {
    this.playToneAt(freq, freq, duration, 'sawtooth', volume * 0.55, when, 'music', cutoff);
    this.playToneAt(freq * 1.003, freq * 1.003, duration, 'triangle', volume * 0.65, when, 'music', cutoff);
  }

  private ensureEngineGraph(ctx: AudioContext): void {
    if (this.engineCombustionOsc && this.engineGain && this.sfxGain) return;
    const dest = this.sfxGain;
    if (!dest) return;

    // 1. Multi-harmonic combustion core + soft saturation + engine-bay lowpass
    const combOsc = ctx.createOscillator();
    const harmOsc = ctx.createOscillator();
    const subOsc = ctx.createOscillator();
    combOsc.type = 'sawtooth';
    harmOsc.type = 'triangle';
    subOsc.type = 'sine';

    const oscMix = ctx.createGain();
    oscMix.gain.value = 0.52;

    const combGain = ctx.createGain();
    combGain.gain.value = 0.48;
    const harmGain = ctx.createGain();
    harmGain.gain.value = 0.34;
    const subGain = ctx.createGain();
    subGain.gain.value = 0.65;

    const shaper = ctx.createWaveShaper();
    shaper.curve = makeSoftClipCurve(2.2);
    shaper.oversample = '2x';

    const bodyFilter = ctx.createBiquadFilter();
    bodyFilter.type = 'lowpass';
    bodyFilter.Q.value = 1.35;
    bodyFilter.frequency.value = 180;

    const engGain = ctx.createGain();
    engGain.gain.value = 0;

    combOsc.connect(combGain);
    harmOsc.connect(harmGain);
    subOsc.connect(subGain);
    combGain.connect(oscMix);
    harmGain.connect(oscMix);
    subGain.connect(oscMix);
    oscMix.connect(shaper);
    shaper.connect(bodyFilter);
    bodyFilter.connect(engGain);
    engGain.connect(dest);

    // 2. Looping filtered exhaust rumble texture
    const exSrc = ctx.createBufferSource();
    exSrc.buffer = this.getNoiseBuffer(ctx);
    exSrc.loop = true;

    const exFilter = ctx.createBiquadFilter();
    exFilter.type = 'bandpass';
    exFilter.frequency.value = 135;
    exFilter.Q.value = 1.05;

    const exGain = ctx.createGain();
    exGain.gain.value = 0;

    exSrc.connect(exFilter);
    exFilter.connect(exGain);
    exGain.connect(dest);

    // 3. Turbocharger compressor spool whine
    const tOsc = ctx.createOscillator();
    tOsc.type = 'sine';
    tOsc.frequency.value = 1950;
    const tGain = ctx.createGain();
    tGain.gain.value = 0;
    tOsc.connect(tGain);
    tGain.connect(dest);

    // 4. Continuous tire screech / drift noise loop
    const tireSrc = ctx.createBufferSource();
    tireSrc.buffer = this.getNoiseBuffer(ctx);
    tireSrc.loop = true;

    const tireFilter = ctx.createBiquadFilter();
    tireFilter.type = 'bandpass';
    tireFilter.frequency.value = 1280;
    tireFilter.Q.value = 4.2;

    const tireGain = ctx.createGain();
    tireGain.gain.value = 0;

    tireSrc.connect(tireFilter);
    tireFilter.connect(tireGain);
    tireGain.connect(dest);

    combOsc.start();
    harmOsc.start();
    subOsc.start();
    exSrc.start();
    tOsc.start();
    tireSrc.start();

    this.engineCombustionOsc = combOsc;
    this.engineHarmonicOsc = harmOsc;
    this.engineSubOsc = subOsc;
    this.engineShaper = shaper;
    this.engineBodyFilter = bodyFilter;
    this.engineGain = engGain;

    this.engineExhaustSrc = exSrc;
    this.engineExhaustFilter = exFilter;
    this.engineExhaustGain = exGain;

    this.turboWhineOsc = tOsc;
    this.turboWhineGain = tGain;

    this.tireNoiseSrc = tireSrc;
    this.tireFilter = tireFilter;
    this.tireGain = tireGain;
  }

  public updateCarEngine(
    speed: number,
    throttle: number,
    turbo: boolean,
    braking: boolean,
    destroyed: boolean,
    drifting = false,
    physicsGear?: number,
  ): void {
    if (this.muted || this.sfxVolume <= 0.01 || destroyed) {
      if (this.ctx) {
        const now = this.ctx.currentTime;
        this.engineGain?.gain.setTargetAtTime(0, now, 0.05);
        this.engineExhaustGain?.gain.setTargetAtTime(0, now, 0.05);
        this.turboWhineGain?.gain.setTargetAtTime(0, now, 0.05);
        this.tireGain?.gain.setTargetAtTime(0, now, 0.04);
      }
      return;
    }

    const ctx = this.ensureContext(true);
    if (!ctx || ctx.state !== 'running') return;
    this.ensureEngineGraph(ctx);

    const absSpeed = Math.min(62, Math.abs(speed));
    const speedRatio = Math.min(1, absSpeed / 50);
    const thr = Math.max(0, Math.min(1, throttle));

    // 5-speed automatic gearbox RPM simulation synced with vehicle physics
    const gearThresholds = [0, 10.0, 19.5, 29.5, 38.5, 62];
    if (typeof physicsGear === 'number') {
      const targetGear = physicsGear === -1 ? 1 : Math.max(1, Math.min(5, physicsGear));
      if (targetGear > this.currentGear && thr > 0.15) {
        this.playNoiseBurst(0.06, 'lowpass', 340, 115, 1.1, 0.085);
      }
      this.currentGear = targetGear;
    } else {
      if (this.currentGear < 5 && absSpeed > gearThresholds[this.currentGear] + 1.4 && thr > 0.25) {
        this.currentGear += 1;
        this.playNoiseBurst(0.06, 'lowpass', 340, 115, 1.1, 0.085);
      } else if (this.currentGear > 1 && absSpeed < gearThresholds[this.currentGear - 1] - 1.8) {
        this.currentGear -= 1;
      }
      if (absSpeed < 1.5) this.currentGear = 1;
    }

    const gLow = Math.max(0, gearThresholds[this.currentGear - 1] - 3);
    const gHigh = gearThresholds[this.currentGear];
    const gearSpan = Math.max(4, gHigh - gLow);
    const inGearFrac = Math.max(0, Math.min(1, (absSpeed - gLow) / gearSpan));

    const targetRpm = Math.min(
      1,
      0.13 + inGearFrac * 0.72 + thr * 0.14 + (turbo ? 0.12 : 0),
    );
    this.smoothRpm += (targetRpm - this.smoothRpm) * 0.22;

    // Exhaust deceleration burble when lifting off throttle at high speed
    const nowMs = performance.now();
    if (
      this.prevThrottle > 0.45 &&
      thr < 0.08 &&
      absSpeed > 18 &&
      nowMs - this.lastExhaustPopMs > 520
    ) {
      this.lastExhaustPopMs = nowMs;
      this.playNoiseBurst(0.085, 'bandpass', 240, 110, 1.4, 0.095);
      this.playNoiseBurst(0.065, 'bandpass', 290, 125, 1.4, 0.075, 0.075);
    }
    this.prevThrottle = thr;

    // Firing frequency (~28 Hz idle -> ~116 Hz redline, realistic 4/6-cyl range)
    const baseFreq = 28 + this.smoothRpm * 76 + (turbo ? 12 : 0);
    const now = ctx.currentTime;

    this.engineCombustionOsc?.frequency.setTargetAtTime(baseFreq, now, 0.045);
    this.engineHarmonicOsc?.frequency.setTargetAtTime(baseFreq * 1.5, now, 0.045);
    this.engineSubOsc?.frequency.setTargetAtTime(baseFreq * 0.5, now, 0.045);

    const filterFreq =
      155 + this.smoothRpm * 520 + thr * 210 + (turbo ? 160 : 0);
    this.engineBodyFilter?.frequency.setTargetAtTime(filterFreq, now, 0.05);

    const isIdle = absSpeed < 1.5 && thr < 0.08;
    const engLevel = isIdle
      ? 0.055
      : 0.072 + this.smoothRpm * 0.085 + thr * 0.042 + (turbo ? 0.025 : 0);
    this.engineGain?.gain.setTargetAtTime(engLevel, now, 0.055);

    // Exhaust air rumble scales with speed & throttle
    const exFreq = 115 + this.smoothRpm * 195 + (turbo ? 90 : 0);
    this.engineExhaustFilter?.frequency.setTargetAtTime(exFreq, now, 0.06);
    const exLevel = isIdle ? 0.018 : 0.032 + speedRatio * 0.055 + thr * 0.028;
    this.engineExhaustGain?.gain.setTargetAtTime(exLevel, now, 0.06);

    // Turbocharger spool whistle
    if (turbo) {
      this.turboWhineOsc?.frequency.setTargetAtTime(1950 + this.smoothRpm * 1450, now, 0.08);
      this.turboWhineGain?.gain.setTargetAtTime(0.024, now, 0.08);
    } else {
      this.turboWhineGain?.gain.setTargetAtTime(0, now, 0.1);
    }

    // Continuous realistic tire screech when braking hard or drifting at speed
    const screechIntensity =
      (braking || drifting) && absSpeed > 6.5
        ? Math.min(1, (absSpeed - 6.5) / 26) * (drifting ? 1 : 0.72)
        : 0;
    this.tireFilter?.frequency.setTargetAtTime(1080 + speedRatio * 480, now, 0.05);
    this.tireGain?.gain.setTargetAtTime(screechIntensity * 0.082, now, 0.045);
  }

  public stopCarEngine(): void {
    const nodes: Array<{ stop?: () => void; disconnect: () => void } | null> = [
      this.engineCombustionOsc,
      this.engineHarmonicOsc,
      this.engineSubOsc,
      this.engineExhaustSrc,
      this.turboWhineOsc,
      this.tireNoiseSrc,
    ];
    for (const n of nodes) {
      try {
        n?.stop?.();
        n?.disconnect();
      } catch {
        // Ignore already stopped nodes
      }
    }
    const passiveNodes: Array<{ disconnect: () => void } | null> = [
      this.engineShaper,
      this.engineBodyFilter,
      this.engineGain,
      this.engineExhaustFilter,
      this.engineExhaustGain,
      this.turboWhineGain,
      this.tireFilter,
      this.tireGain,
    ];
    for (const p of passiveNodes) {
      try {
        p?.disconnect();
      } catch {
        // Ignore
      }
    }
    this.engineCombustionOsc = null;
    this.engineHarmonicOsc = null;
    this.engineSubOsc = null;
    this.engineShaper = null;
    this.engineBodyFilter = null;
    this.engineGain = null;
    this.engineExhaustSrc = null;
    this.engineExhaustFilter = null;
    this.engineExhaustGain = null;
    this.turboWhineOsc = null;
    this.turboWhineGain = null;
    this.tireNoiseSrc = null;
    this.tireFilter = null;
    this.tireGain = null;
    this.currentGear = 1;
    this.smoothRpm = 0.14;
    this.prevThrottle = 0;
  }

  public playJump(): void {
    this.playTone(240, 560, 0.16, 'sine', 0.22);
  }

  public playBounce(): void {
    this.playTone(210, 740, 0.26, 'triangle', 0.28);
  }

  public playStep(onIce = false): void {
    this.playNoiseBurst(0.045, 'bandpass', onIce ? 1400 : 420, 260, 1.2, 0.08);
  }

  public playRopeStrain(): void {
    this.playTone(130, 175, 0.12, 'sawtooth', 0.05);
  }

  public playHit(): void {
    this.playNoiseBurst(0.14, 'bandpass', 540, 140, 1.0, 0.28);
    this.playTone(145, 48, 0.18, 'triangle', 0.28);
  }

  public playKO(): void {
    this.playNoiseBurst(0.24, 'lowpass', 720, 140, 0.9, 0.26);
    this.playTone(360, 88, 0.36, 'sawtooth', 0.22);
  }

  public playRevive(): void {
    this.playTone(440, 587, 0.12, 'triangle', 0.22, 0);
    this.playTone(587, 880, 0.22, 'triangle', 0.24, 0.1);
  }

  public playCheckpoint(): void {
    const notes = [523.25, 659.25, 783.99, 1046.5];
    notes.forEach((n, idx) => {
      this.playTone(n, n, 0.14, 'triangle', 0.2, idx * 0.07);
    });
  }

  public playInfect(): void {
    this.playTone(190, 95, 0.28, 'sawtooth', 0.22);
    this.playNoiseBurst(0.22, 'bandpass', 420, 160, 1.4, 0.2);
  }

  public playKnife(): void {
    this.playNoiseBurst(0.11, 'highpass', 1800, 3200, 1.2, 0.24);
    this.playTone(760, 190, 0.12, 'triangle', 0.2);
  }

  public playObjective(): void {
    const notes = [523.25, 659.25, 987.77];
    notes.forEach((n, idx) => {
      this.playTone(n, n, 0.14, 'triangle', 0.22, idx * 0.07);
    });
  }

  public playBlackout(): void {
    this.playTone(280, 58, 0.55, 'sawtooth', 0.22);
    this.playNoiseBurst(0.38, 'lowpass', 380, 75, 1.0, 0.2);
  }

  public playPowerRestored(): void {
    this.playTone(220, 660, 0.32, 'triangle', 0.24);
  }

  public playRadar(): void {
    this.playTone(880, 1320, 0.16, 'sine', 0.2);
    this.playTone(1320, 880, 0.18, 'sine', 0.16, 0.16);
  }

  public playDoorLock(): void {
    this.playNoiseBurst(0.1, 'bandpass', 640, 240, 1.4, 0.22);
    this.playTone(210, 95, 0.16, 'triangle', 0.2);
  }

  public playHideEnter(): void {
    this.playTone(320, 180, 0.16, 'triangle', 0.2);
  }

  public playHideExit(): void {
    this.playTone(210, 420, 0.16, 'triangle', 0.2);
  }

  public playCapture(): void {
    this.playNoiseBurst(0.2, 'bandpass', 720, 210, 1.1, 0.24);
    this.playTone(460, 105, 0.28, 'sawtooth', 0.22);
  }

  public playHuntStart(): void {
    const notes = [330, 440, 587.3, 659.25];
    notes.forEach((n, idx) => {
      this.playTone(n, n, 0.16, 'triangle', 0.22, idx * 0.08);
    });
  }

  public playVictory(): void {
    const notes = [523.25, 659.25, 783.99, 1046.5, 1318.5];
    notes.forEach((n, idx) => {
      this.playTone(n, n, 0.22, 'triangle', 0.24, idx * 0.1);
    });
  }

  public playDefeat(): void {
    const notes = [392, 349.2, 311.1, 261.6];
    notes.forEach((n, idx) => {
      this.playTone(n, n * 0.96, 0.24, 'triangle', 0.18, idx * 0.13);
    });
  }

  public playCarBox(): void {
    this.playTone(587.3, 880, 0.09, 'triangle', 0.2, 0);
    this.playTone(880, 1318.5, 0.14, 'sine', 0.22, 0.06);
  }

  public playCarMissile(): void {
    // Rocket ignition hiss + propulsion roar
    this.playNoiseBurst(0.28, 'bandpass', 1400, 420, 0.9, 0.24);
    this.playTone(340, 120, 0.22, 'sawtooth', 0.18);
  }

  public playCarTurbo(): void {
    // Wastegate blow-off / pressurized intake boost + turbine surge
    this.playNoiseBurst(0.32, 'bandpass', 520, 2600, 1.3, 0.24);
    this.playTone(185, 580, 0.26, 'triangle', 0.16, 0.02);
  }

  public playCarLightning(): void {
    // High-voltage arc snap + thunder crack
    this.playNoiseBurst(0.24, 'highpass', 2400, 700, 0.8, 0.28);
    this.playTone(720, 110, 0.26, 'sawtooth', 0.18, 0.03);
  }

  public playCarShockwave(): void {
    // Pneumatic bass pulse + radial air blast
    this.playTone(220, 46, 0.34, 'sine', 0.34);
    this.playNoiseBurst(0.28, 'lowpass', 950, 160, 0.9, 0.24);
  }

  public playCarRepair(): void {
    // Ratchet click + clean chime
    this.playNoiseBurst(0.05, 'bandpass', 2200, 1400, 1.5, 0.14);
    this.playTone(440, 660, 0.12, 'triangle', 0.2, 0.02);
    this.playTone(660, 990, 0.18, 'sine', 0.22, 0.09);
  }

  public playCarShield(): void {
    this.playTone(392, 784, 0.22, 'sine', 0.22);
    this.playNoiseBurst(0.18, 'bandpass', 900, 1800, 1.6, 0.12);
  }

  public playCarShieldBlock(): void {
    this.playNoiseBurst(0.14, 'bandpass', 1900, 820, 1.8, 0.22);
    this.playTone(660, 420, 0.16, 'triangle', 0.22);
  }

  public playCarExplode(): void {
    // Realistic layered explosion: sub shock + roaring debris burst
    this.playTone(125, 28, 0.56, 'sine', 0.38);
    this.playNoiseBurst(0.62, 'lowpass', 1100, 95, 0.75, 0.36);
    this.playNoiseBurst(0.28, 'bandpass', 680, 180, 1.1, 0.22, 0.04);
  }

  public playCarJump(): void {
    // Ramp launch: spring compression + air rush
    this.playNoiseBurst(0.18, 'bandpass', 360, 1250, 1.0, 0.18);
    this.playTone(155, 390, 0.2, 'triangle', 0.18);
  }

  public playCarLand(): void {
    // Heavy chassis + suspension + tire rubber thud
    this.playTone(112, 34, 0.16, 'sine', 0.34);
    this.playNoiseBurst(0.13, 'lowpass', 480, 110, 0.9, 0.26);
  }

  public playCarBrake(): void {
    const now = performance.now();
    if (now - this.lastBrakeSfxMs < 260) return;
    this.lastBrakeSfxMs = now;
    this.playNoiseBurst(0.11, 'bandpass', 1350, 980, 3.8, 0.1);
  }

  public playCarCollision(): void {
    const now = performance.now();
    if (now - this.lastCollisionSfxMs < 160) return;
    this.lastCollisionSfxMs = now;
    // Realistic fender crunch + low chassis impact thud
    this.playTone(135, 38, 0.17, 'sine', 0.32);
    this.playNoiseBurst(0.15, 'bandpass', 920, 220, 1.15, 0.3);
    this.playNoiseBurst(0.08, 'highpass', 1600, 900, 1.2, 0.14);
  }

  public playCarLap(): void {
    const notes = [523.25, 659.25, 783.99, 1046.5];
    notes.forEach((n, idx) => {
      this.playTone(n, n, 0.13, 'triangle', 0.2, idx * 0.06);
    });
  }

  private startSchedulerLoop(
    trackKey: string,
    stepDurationSec: number,
    stepCount: number,
    scheduler: StepSchedulerFn,
  ): void {
    if (this.currentTrack === trackKey && this.musicTimer !== null) return;
    this.clearMusicTimerOnly();
    this.currentTrack = trackKey;
    this.stepIdx = 0;
    this.stepDurationSec = stepDurationSec;
    this.stepCount = stepCount;
    this.activeScheduler = scheduler;

    const ctx = this.ensureContext(false);
    this.nextNoteTime = ctx ? ctx.currentTime + 0.03 : 0;

    // 35ms lookahead scheduler writing 160ms ahead onto Web Audio hardware timeline
    this.musicTimer = window.setInterval(() => {
      if (this.muted || this.musicVolume <= 0.01 || !this.activeScheduler) return;
      const c = this.ctx;
      if (!c || c.state !== 'running') return;

      if (this.nextNoteTime < c.currentTime - 0.12) {
        this.nextNoteTime = c.currentTime + 0.025;
      }

      const scheduleAhead = 0.16;
      while (this.nextNoteTime < c.currentTime + scheduleAhead) {
        this.activeScheduler(this.stepIdx % this.stepCount, this.nextNoteTime);
        this.nextNoteTime += this.stepDurationSec;
        this.stepIdx += 1;
      }
    }, 35);
  }

  public startMenuMusic(): void {
    // If menu music is already active, keep it playing continuously without interruption!
    if (this.currentTrack === 'menu' && this.musicTimer !== null) return;

    // Fresh modern Synth-Funk / Arcade Paddock groove (~116 BPM, Dm9 - Fmaj7 - Bbmaj7 - C6)
    const bass = [
      146.83, 0, 146.83, 0, 0, 146.83, 220.0, 0,
      174.61, 0, 174.61, 0, 0, 174.61, 261.63, 0,
      116.54, 0, 116.54, 0, 0, 116.54, 174.61, 0,
      130.81, 0, 130.81, 0, 196.0, 0, 164.81, 0,
    ];
    const lead = [
      587.33, 0, 659.25, 698.46, 0, 880.0, 698.46, 659.25,
      523.25, 0, 659.25, 698.46, 880.0, 0, 783.99, 659.25,
      587.33, 0, 698.46, 783.99, 0, 698.46, 587.33, 523.25,
      659.25, 0, 587.33, 523.25, 587.33, 0, 783.99, 0,
    ];
    const chords: Array<number[] | null> = [
      [293.66, 349.23, 440.0, 523.25], null, null, null, [293.66, 349.23, 440.0], null, null, null,
      [349.23, 440.0, 523.25, 659.25], null, null, null, [349.23, 440.0, 523.25], null, null, null,
      [233.08, 293.66, 349.23, 440.0], null, null, null, [233.08, 293.66, 349.23], null, null, null,
      [261.63, 329.63, 392.0, 440.0], null, null, null, [261.63, 329.63, 392.0], null, null, null,
    ];

    this.startSchedulerLoop('menu', 0.132, 32, (i, t) => {
      if (i % 4 === 0 || i % 8 === 6) {
        this.playKickAt(t, 0.24);
      }
      if (i % 8 === 4) {
        this.playSnareAt(t, 0.16);
      }
      if (i % 2 === 1) {
        this.playHiHatAt(t, i % 4 === 3 ? 0.055 : 0.032, i === 31);
      }
      const b = bass[i];
      if (b > 0) {
        this.playToneAt(b, b, 0.16, 'triangle', 0.21, t, 'music', 560);
        this.playToneAt(b * 0.5, b * 0.5, 0.16, 'sine', 0.16, t, 'music');
      }
      const ch = chords[i];
      if (ch) {
        this.playChordPadAt(ch, 0.42, 0.055, t);
      }
      const m = lead[i];
      if (m > 0) {
        this.playSynthLeadAt(m, 0.17, 0.11, t, 2100);
      }
    });
  }

  public startWorldMusic(worldId: WorldId): void {
    const trackKey = `world_${worldId}`;
    if (this.currentTrack === trackKey && this.musicTimer !== null) return;

    if (worldId === 'circuit') {
      // High-octane Arcade Motorsport Electro (~138 BPM, Em - C - G - D)
      const bass = [
        82.41, 164.81, 82.41, 164.81, 82.41, 164.81, 82.41, 164.81,
        130.81, 261.63, 130.81, 261.63, 130.81, 261.63, 130.81, 261.63,
        98.0, 196.0, 98.0, 196.0, 98.0, 196.0, 98.0, 196.0,
        146.83, 293.66, 146.83, 293.66, 123.47, 246.94, 110.0, 220.0,
      ];
      const lead = [
        659.25, 0, 783.99, 659.25, 987.77, 0, 880.0, 783.99,
        659.25, 0, 783.99, 880.0, 1046.5, 0, 987.77, 783.99,
        783.99, 0, 987.77, 783.99, 1174.66, 0, 987.77, 880.0,
        783.99, 880.0, 987.77, 0, 880.0, 783.99, 739.99, 0,
      ];
      const arp = [
        329.63, 392.0, 493.88, 392.0, 329.63, 392.0, 493.88, 659.25,
        261.63, 329.63, 392.0, 329.63, 261.63, 329.63, 392.0, 523.25,
        392.0, 493.88, 587.33, 493.88, 392.0, 493.88, 587.33, 783.99,
        293.66, 369.99, 440.0, 369.99, 293.66, 369.99, 440.0, 587.33,
      ];

      this.startSchedulerLoop(trackKey, 0.109, 32, (i, t) => {
        if (i % 4 === 0) {
          this.playKickAt(t, 0.28);
        }
        if (i % 8 === 4) {
          this.playSnareAt(t, 0.2);
        }
        if (i % 2 === 1) {
          this.playHiHatAt(t, 0.055, i % 8 === 7);
        }
        const b = bass[i];
        if (b > 0) {
          const isDown = i % 2 === 0;
          this.playToneAt(
            b,
            b,
            0.1,
            isDown ? 'sine' : 'sawtooth',
            isDown ? 0.22 : 0.14,
            t,
            'music',
            680,
          );
        }
        const a = arp[i];
        if (a > 0) {
          this.playToneAt(a, a, 0.08, 'triangle', 0.06, t, 'music', 1700);
        }
        const l = lead[i];
        if (l > 0) {
          this.playSynthLeadAt(l, 0.14, 0.13, t, 2700);
        }
      });
      return;
    }

    const configs: Record<
      WorldId,
      { notes: number[]; tempoSec: number; wave: OscillatorType }
    > = {
      island: {
        notes: [293.66, 369.99, 440.0, 587.33, 440.0, 392.0, 329.63, 440.0],
        tempoSec: 0.16,
        wave: 'triangle',
      },
      lab: {
        notes: [220.0, 261.63, 246.94, 293.66, 220.0, 207.65, 246.94, 196.0],
        tempoSec: 0.21,
        wave: 'sine',
      },
      complex: {
        notes: [246.94, 293.66, 329.63, 293.66, 220.0, 261.63, 293.66, 246.94],
        tempoSec: 0.2,
        wave: 'sine',
      },
      circuit: {
        notes: [329.63, 392.0, 440.0, 523.25, 659.25, 523.25, 440.0, 392.0],
        tempoSec: 0.11,
        wave: 'triangle',
      },
    };
    const cfg = configs[worldId] || configs.island;
    this.startSchedulerLoop(trackKey, cfg.tempoSec, cfg.notes.length, (i, t) => {
      const note = cfg.notes[i];
      if (i % 4 === 0) this.playKickAt(t, 0.2);
      if (i % 4 === 2) this.playHiHatAt(t, 0.04, false);
      this.playToneAt(note, note, 0.15, cfg.wave, 0.12, t, 'music', 1800);
      if (i % 2 === 0) {
        this.playToneAt(note * 0.5, note * 0.5, 0.22, 'sine', 0.16, t, 'music');
      }
    });
  }

  public startPodiumMusic(): void {
    if (this.currentTrack === 'podium' && this.musicTimer !== null) return;

    const fanfare = [523.25, 659.25, 783.99, 1046.5];
    fanfare.forEach((n, idx) => {
      const ctx = this.ensureContext(false);
      if (ctx && ctx.state === 'running') {
        this.playSynthLeadAt(n, 0.28, 0.16, ctx.currentTime + idx * 0.1, 2800);
      }
    });

    const groove = [
      523.25, 659.25, 783.99, 1046.5, 783.99, 659.25, 587.33, 783.99,
      659.25, 783.99, 880.0, 1046.5, 987.77, 783.99, 659.25, 523.25,
    ];
    this.startSchedulerLoop('podium', 0.16, groove.length, (i, t) => {
      const note = groove[i];
      if (i % 4 === 0) this.playKickAt(t, 0.24);
      if (i % 4 === 2) this.playSnareAt(t, 0.14);
      if (i % 2 === 1) this.playHiHatAt(t, 0.045, false);
      this.playSynthLeadAt(note, 0.17, 0.12, t, 2400);
      if (i % 4 === 0) {
        this.playToneAt(note * 0.25, note * 0.25, 0.28, 'sine', 0.18, t, 'music');
      }
    });
  }

  private clearMusicTimerOnly(): void {
    if (this.musicTimer !== null) {
      clearInterval(this.musicTimer);
      this.musicTimer = null;
    }
    this.activeScheduler = null;
  }

  public stopMusic(): void {
    this.clearMusicTimerOnly();
    this.currentTrack = null;
  }
}

export const soundEngine = new SoundEngine();

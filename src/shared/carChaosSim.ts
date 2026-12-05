import {
  CIRCUIT_BOOST_PADS,
  CIRCUIT_FINISH_SAMPLE_IDX,
  CIRCUIT_ITEM_BOXES,
  CIRCUIT_RAMPS,
  CIRCUIT_SAMPLES,
  getStartGridSlot,
  projectToCircuit,
  sampleCircuitSurface,
} from './circuitMap.ts';
import type {
  CarChaosMatchState,
  CarChaosSettings,
  CarConfig,
  CarItemBoxState,
  CarLightningStrikeState,
  CarPowerupKind,
  CarProjectileState,
  CarShockwaveState,
  CarStandingEntry,
  CharacterSkin,
  GameEvent,
  MatchSnapshot,
  PlayerInput,
  PlayerSimState,
  Vec3,
} from './types.ts';
import {
  DEFAULT_CAR_CONFIG,
  getCarPhysicsSpec,
  normalizeCarConfig,
} from './types.ts';

export interface CarPlayerInit {
  playerId: string;
  username: string;
  skin: CharacterSkin;
  carConfig?: CarConfig;
}

interface InternalCar {
  playerId: string;
  username: string;
  skin: CharacterSkin;
  carConfig: CarConfig;
  slotIndex: number;
  connected: boolean;

  pos: Vec3;
  vx: number;
  vz: number;
  velY: number;
  yaw: number;
  yawVel: number;
  speed: number;
  gear: number;
  gearShiftTimer: number;
  steerAngle: number;
  grounded: boolean;
  onShortcut: boolean;
  sampleHint: number;

  // Dynamic suspension & weight transfer telemetry
  pitch: number;
  roll: number;
  suspPos: number;
  suspVel: number;
  slipRatio: number;

  drifting: boolean;
  driftCharge: number;

  hp: number;
  maxHp: number;
  heldItem: CarPowerupKind | null;
  turboTimer: number;
  shieldTimer: number;
  slowTimer: number;
  hitTimer: number;
  repairTimer: number;
  destroyedTimer: number;
  invulnTimer: number;

  virtualLap: number;
  prevProgressT: number;
  progress: number;
  rank: number;
  finished: boolean;
  finishTimeMs: number | null;

  input: PlayerInput;
  lastInputSeq: number;
  prevUseItem: boolean;
  prevDrift: boolean;
  notice: string;
  noticeTimer: number;
}

interface SimProjectile extends CarProjectileState {
  hitCooldown: number;
}

interface SimShockwave extends CarShockwaveState {
  hitPlayers: Set<string>;
}

interface SimLightning extends CarLightningStrikeState {
  hitPlayers: Set<string>;
}

const POWERUP_POOL: CarPowerupKind[] = [
  'homing_missile',
  'lightning',
  'turbo',
  'shockwave',
  'light_missile',
  'wrench',
  'shield',
];

export interface CarKinematicsState {
  carConfig: CarConfig;
  pos: Vec3;
  vx: number;
  vz: number;
  velY: number;
  yaw: number;
  yawVel: number;
  speed: number;
  gear?: number;
  gearShiftTimer?: number;
  steerAngle: number;
  grounded: boolean;
  onShortcut: boolean;
  sampleHint: number;
  pitch: number;
  roll: number;
  suspPos: number;
  suspVel: number;
  slipRatio: number;
  drifting: boolean;
  driftCharge: number;
  turboTimer: number;
  slowTimer: number;
}

export interface CarKinematicsStepResult {
  launchedFromRamp: boolean;
  landedImpact: number;
  hitBoostPad: boolean;
  proj: ReturnType<typeof projectToCircuit>;
}

export function stepCarPhysicsKinematics(
  car: CarKinematicsState,
  input: PlayerInput,
  dt: number,
  isFinished: boolean,
): CarKinematicsStepResult {
  const spec = getCarPhysicsSpec(car.carConfig.modelId);
  const surfaceBefore = sampleCircuitSurface(car.pos.x, car.pos.z, car.onShortcut, car.sampleHint);
  car.sampleHint = surfaceBefore.proj.sample.idx;

  let throttle = 0;
  let steerInput = 0;

  if (isFinished) {
    const targetYaw = Math.atan2(surfaceBefore.proj.sample.dir.x, surfaceBefore.proj.sample.dir.z);
    const diff = wrapAngle(targetYaw - car.yaw);
    steerInput = Math.max(-1, Math.min(1, -diff * 1.4));
    throttle = car.speed < 10 ? 0.45 : 0;
  } else {
    steerInput = Math.max(-1, Math.min(1, input.moveX || 0));
    const mz = Math.max(-1, Math.min(1, input.moveZ || 0));
    throttle = -mz;
  }

  const isTurbo = car.turboTimer > 0;
  const isSlowed = car.slowTimer > 0;
  const surfaceGrip = surfaceBefore.gripMult * spec.tireGrip * (isSlowed ? 0.84 : 1.0);

  let fwdX = Math.sin(car.yaw);
  let fwdZ = Math.cos(car.yaw);
  let rightX = fwdZ;
  let rightZ = -fwdX;

  let vFwd = car.vx * fwdX + car.vz * fwdZ;
  let vLat = car.vx * rightX + car.vz * rightZ;

  const maxTopSpeed = isTurbo
    ? spec.topSpeedMs + 12.5
    : isSlowed
      ? spec.topSpeedMs * 0.56
      : spec.topSpeedMs;
  const maxRevSpeed = -spec.reverseTopSpeedMs;

  // Automatic 5-speed gearbox with hysteresis & short sport-automatic shift transition
  let gear = typeof car.gear === 'number' ? car.gear : 1;
  let gearShiftTimer = Math.max(0, (car.gearShiftTimer ?? 0) - dt);
  if (vFwd < -0.6) {
    gear = -1;
  } else {
    if (gear < 1) gear = 1;
    const upThresholds = [0, 0.22, 0.43, 0.65, 0.84, 2.0];
    const hyst = spec.topSpeedMs * 0.055;
    if (gear < 5 && vFwd > spec.topSpeedMs * upThresholds[gear] && throttle > 0.15) {
      gear += 1;
      gearShiftTimer = 0.065;
    } else if (gear > 1 && vFwd < Math.max(0, spec.topSpeedMs * upThresholds[gear - 1] - hyst)) {
      gear -= 1;
    }
    if (Math.abs(vFwd) < 1.2 && throttle >= -0.05) {
      gear = 1;
    }
  }
  car.gear = gear;
  car.gearShiftTimer = gearShiftTimer;

  const gearTorqueMult = [1.38, 1.18, 1.06, 0.97, 0.90];
  const activeGearMult = gear >= 1 ? gearTorqueMult[Math.min(4, gear - 1)] : 1.05;
  const shiftDip = gearShiftTimer > 0 ? 0.68 : 1.0;

  let longAccel = 0;
  if (car.grounded) {
    if (throttle > 0.06) {
      const speedNorm = Math.max(0, Math.min(1.12, vFwd / Math.max(14, maxTopSpeed)));
      const torqueScale = Math.max(0.28, 1.0 - 0.52 * speedNorm * speedNorm);
      const turboBonus = isTurbo ? 21.5 : 0;
      longAccel +=
        (spec.engineForce * activeGearMult * torqueScale * shiftDip + turboBonus) * throttle;
    } else if (throttle < -0.06) {
      if (vFwd > 0.75) {
        const brakeIntensity = Math.min(1, Math.abs(throttle));
        longAccel -= spec.brakeForce * brakeIntensity * Math.min(1.15, 0.8 + 0.25 * surfaceGrip);
      } else {
        const revScale = Math.max(0.15, 1 - Math.abs(Math.min(0, vFwd) / maxRevSpeed));
        longAccel += 19.5 * throttle * revScale;
      }
    } else {
      longAccel -= Math.sign(vFwd) * Math.min(Math.abs(vFwd) * 0.95, 2.4);
    }
    longAccel -= surfaceBefore.proj.sample.slopeY * 8.5;
  }

  const aeroDrag = 0.0052 * surfaceBefore.dragMult * vFwd * Math.abs(vFwd);
  const rollingDrag = 0.24 * surfaceBefore.dragMult * vFwd;
  const vFwdNext = vFwd + (longAccel - aeroDrag - rollingDrag) * dt;

  if (vFwd > 0.75 && throttle < -0.06 && vFwdNext < 0) {
    vFwd = 0;
  } else {
    vFwd = vFwdNext;
  }

  if (vFwd > maxTopSpeed) {
    vFwd = Math.max(maxTopSpeed, vFwd - 20 * dt);
  } else if (vFwd < maxRevSpeed) {
    vFwd = maxRevSpeed;
  }
  if (Math.abs(throttle) < 0.05 && Math.abs(vFwd) < 0.14) {
    vFwd = 0;
  }

  const loadTransferLong = Math.max(-1, Math.min(1, longAccel / 26));
  const frontLoadFactor = Math.max(0.75, Math.min(1.24, 1.0 - loadTransferLong * 0.18));
  const rearLoadFactor = Math.max(0.72, Math.min(1.24, 1.0 + loadTransferLong * 0.18));

  const absSpeed = Math.abs(vFwd);
  const lowSpeedRamp = Math.min(1, absSpeed / 4.8);
  const highSpeedTighten = 1 - Math.min(0.24, Math.max(0, absSpeed - 24) * 0.011);
  const reverseSign = vFwd < -0.35 ? -1 : 1;

  const visualSteerTarget = -steerInput * (0.48 * highSpeedTighten + 0.06);
  car.steerAngle += (visualSteerTarget - car.steerAngle) * Math.min(1, dt * 15);

  if (car.grounded && absSpeed > 0.2) {
    const speedSlipPenalty = Math.max(
      0.68,
      1 - Math.max(0, absSpeed - 28) * (1 - Math.min(1.18, surfaceGrip) * 0.75) * 0.02,
    );
    const desiredYawVel =
      -steerInput *
      spec.steerAuthority *
      lowSpeedRamp *
      highSpeedTighten *
      frontLoadFactor *
      speedSlipPenalty *
      reverseSign;

    const yawResponse = spec.yawDamping * surfaceGrip;
    car.yawVel += (desiredYawVel - car.yawVel) * Math.min(1, dt * yawResponse);
  } else {
    car.yawVel *= Math.pow(0.2, dt);
  }

  car.yaw = wrapAngle(car.yaw + car.yawVel * dt);

  fwdX = Math.sin(car.yaw);
  fwdZ = Math.cos(car.yaw);
  rightX = fwdZ;
  rightZ = -fwdX;

  if (car.grounded) {
    const worldVx = car.vx;
    const worldVz = car.vz;
    const curFwd = worldVx * fwdX + worldVz * fwdZ;
    const curLat = worldVx * rightX + worldVz * rightZ;

    const tractionAlign = Math.min(1, dt * (7.5 + surfaceGrip * 4.5));
    vFwd = curFwd + (vFwd - curFwd) * tractionAlign;
    vLat = curLat;

    const maxLateralAccel = 26.5 * surfaceGrip * rearLoadFactor;
    const restoringForce = -vLat * spec.cornerStiffness * surfaceGrip;
    const clampedLatAccel = Math.max(-maxLateralAccel, Math.min(maxLateralAccel, restoringForce));
    vLat += clampedLatAccel * dt;

    const latDemand = Math.abs(vFwd * car.yawVel);
    const gripThreshold = 24.0 * surfaceGrip;
    if (latDemand > gripThreshold && absSpeed > 15) {
      const excess = Math.min(1, (latDemand - gripThreshold) / 16);
      vLat += Math.sign(car.yawVel) * excess * spec.oversteerBias * 6.5 * dt;
      vFwd *= Math.max(0.93, 1 - excess * 0.18 * dt);
    }

    const slipAngleNorm = Math.min(1, Math.abs(vLat) / Math.max(5.5, absSpeed * 0.44));
    car.slipRatio += (slipAngleNorm - car.slipRatio) * Math.min(1, dt * 10);
    car.drifting = car.slipRatio > 0.34 && absSpeed > 14;
  } else {
    car.slipRatio *= Math.pow(0.15, dt);
    car.drifting = false;
  }
  car.driftCharge = 0;

  car.vx = fwdX * vFwd + rightX * vLat;
  car.vz = fwdZ * vFwd + rightZ * vLat;
  car.speed = vFwd;

  car.pos.x += car.vx * dt;
  car.pos.z += car.vz * dt;

  const proj = projectToCircuit(car.pos.x, car.pos.z, car.onShortcut, car.sampleHint);
  car.onShortcut = proj.onShortcut;
  car.sampleHint = proj.sample.idx;

  const maxLat = Math.max(1.5, proj.halfWidth - 1.05);
  if (proj.absLateral > maxLat) {
    const sign = proj.signedLateral >= 0 ? 1 : -1;
    car.pos.x = proj.sample.pos.x + proj.sample.right.x * sign * maxLat;
    car.pos.z = proj.sample.pos.z + proj.sample.right.z * sign * maxLat;

    const wallNx = -proj.sample.right.x * sign;
    const wallNz = -proj.sample.right.z * sign;
    const vn = car.vx * wallNx + car.vz * wallNz;
    if (vn < 0) {
      const bounce = Math.min(5.5, -vn * 0.42);
      car.vx += wallNx * (-vn + bounce);
      car.vz += wallNz * (-vn + bounce);
      car.vx *= 0.88;
      car.vz *= 0.88;
      car.suspVel -= Math.min(2.2, Math.abs(vn) * 0.25);
    }

    const trackYaw = Math.atan2(proj.sample.dir.x, proj.sample.dir.z);
    const yawDiff = wrapAngle(trackYaw - car.yaw);
    car.yaw = wrapAngle(car.yaw + yawDiff * Math.min(1, dt * (5.2 + spec.tireGrip * 0.6)));
    car.speed = car.vx * Math.sin(car.yaw) + car.vz * Math.cos(car.yaw);
  }

  let onRampFloorY: number | null = null;
  let rampSlopePitch = 0;
  let launchedFromRamp = false;
  for (const ramp of CIRCUIT_RAMPS) {
    const dx = car.pos.x - ramp.pos.x;
    const dz = car.pos.z - ramp.pos.z;
    const rFwdX = Math.sin(ramp.yaw);
    const rFwdZ = Math.cos(ramp.yaw);
    const rRightX = -rFwdZ;
    const rRightZ = rFwdX;
    const localFwd = dx * rFwdX + dz * rFwdZ;
    const localRight = dx * rRightX + dz * rRightZ;
    if (
      Math.abs(localRight) <= ramp.width * 0.56 &&
      localFwd >= -ramp.length * 0.54 &&
      localFwd <= ramp.length * 0.54
    ) {
      const u = Math.max(0, Math.min(1, (localFwd + ramp.length * 0.5) / ramp.length));
      onRampFloorY = ramp.pos.y + 0.04 + u * 1.48;
      rampSlopePitch = -Math.atan2(1.48, ramp.length);
      if (car.grounded && car.speed > 6 && u >= 0.72) {
        car.grounded = false;
        car.velY = ramp.launchVelY;
        const boostedFwd = Math.max(car.speed, ramp.boostSpeed);
        car.vx = Math.sin(car.yaw) * boostedFwd;
        car.vz = Math.cos(car.yaw) * boostedFwd;
        car.speed = boostedFwd;
        car.pos.y = Math.max(car.pos.y, onRampFloorY + 0.08);
        car.suspVel = 1.6;
        launchedFromRamp = true;
      }
      break;
    }
  }

  let landedImpact = 0;
  const floorY = onRampFloorY !== null ? Math.max(proj.groundY, onRampFloorY) : proj.groundY;
  if (!car.grounded && !launchedFromRamp) {
    car.velY -= 23.5 * dt;
    car.pos.y += car.velY * dt;
    if (car.pos.y <= floorY + 0.08) {
      const impactSpeed = -car.velY;
      car.pos.y = floorY + 0.08;
      if (impactSpeed > 3.5) {
        car.suspVel -= Math.min(4.2, impactSpeed * 0.34);
        landedImpact = impactSpeed;
      }
      car.velY = 0;
      car.grounded = true;
    }
  } else if (!launchedFromRamp) {
    const prevY = car.pos.y;
    car.pos.y = floorY + 0.08;
    const dy = car.pos.y - prevY;
    car.suspVel -= Math.max(-2.0, Math.min(2.0, dy * 6));
    car.velY = 0;
  }

  const suspForce = -spec.suspStiffness * car.suspPos - spec.suspDamping * car.suspVel;
  car.suspVel += suspForce * dt;
  car.suspPos = Math.max(-0.14, Math.min(0.14, car.suspPos + car.suspVel * dt));

  const roadPitch = onRampFloorY !== null ? rampSlopePitch : -Math.atan(proj.sample.slopeY);
  const dynamicPitch = Math.max(
    -spec.maxPitchRad,
    Math.min(spec.maxPitchRad, -(longAccel / 24) * spec.maxPitchRad + (isTurbo ? -0.025 : 0)),
  );
  const targetPitch =
    roadPitch +
    dynamicPitch +
    (car.grounded ? 0 : Math.max(-0.22, Math.min(0.22, -car.velY * 0.015)));
  const latAccelG = Math.max(-18, Math.min(18, vFwd * car.yawVel));
  const targetRoll = Math.max(
    -spec.maxRollRad,
    Math.min(spec.maxRollRad, (latAccelG / 15) * spec.maxRollRad),
  );
  car.pitch += (targetPitch - car.pitch) * Math.min(1, dt * 11);
  car.roll += (targetRoll - car.roll) * Math.min(1, dt * 11);

  let hitBoostPad = false;
  for (const pad of CIRCUIT_BOOST_PADS) {
    const dx = car.pos.x - pad.pos.x;
    const dz = car.pos.z - pad.pos.z;
    if (dx * dx + dz * dz <= pad.radius * pad.radius) {
      if (car.turboTimer < 1.2) {
        car.turboTimer = 1.55;
        const boosted = Math.max(car.speed, spec.topSpeedMs + 7.5);
        car.vx = Math.sin(car.yaw) * boosted;
        car.vz = Math.cos(car.yaw) * boosted;
        car.speed = boosted;
        hitBoostPad = true;
      }
      break;
    }
  }

  return { launchedFromRamp, landedImpact, hitBoostPad, proj };
}

function wrapAngle(a: number): number {
  let out = a;
  while (out > Math.PI) out -= Math.PI * 2;
  while (out < -Math.PI) out += Math.PI * 2;
  return out;
}

export class CarChaosWorld {
  public status: 'countdown' | 'playing' | 'finished' = 'countdown';
  public countdownTimer = 3.2;
  public elapsedMs = 0;
  public raceElapsedMs = 0;
  public tick = 0;

  public totalLaps: number;
  public totalDurationMs: number;
  public timeRemainingMs: number;
  public finishCountdownMs: number | null = null;
  public winnerPlayerId: string | null = null;

  private cars: InternalCar[] = [];
  private itemBoxes: CarItemBoxState[] = [];
  private projectiles: SimProjectile[] = [];
  private lightningStrikes: SimLightning[] = [];
  private shockwaves: SimShockwave[] = [];
  private pendingEvents: GameEvent[] = [];
  private seq = 1;

  constructor(players: CarPlayerInit[], settings: CarChaosSettings) {
    this.totalLaps = settings.laps || 3;
    this.totalDurationMs = (settings.durationMinutes || 5) * 60_000;
    this.timeRemainingMs = this.totalDurationMs;

    this.cars = players.map((p, idx) => {
      const slot = getStartGridSlot(idx);
      const proj = projectToCircuit(slot.pos.x, slot.pos.z, false);
      return {
        playerId: p.playerId,
        username: p.username,
        skin: p.skin,
        carConfig: normalizeCarConfig(p.carConfig || DEFAULT_CAR_CONFIG),
        slotIndex: idx,
        connected: true,
        pos: { ...slot.pos },
        vx: 0,
        vz: 0,
        velY: 0,
        yaw: slot.yaw,
        yawVel: 0,
        speed: 0,
        gear: 1,
        gearShiftTimer: 0,
        steerAngle: 0,
        grounded: true,
        onShortcut: false,
        sampleHint: proj.sample.idx,
        pitch: 0,
        roll: 0,
        suspPos: 0,
        suspVel: 0,
        slipRatio: 0,
        drifting: false,
        driftCharge: 0,
        hp: 100,
        maxHp: 100,
        heldItem: null,
        turboTimer: 0,
        shieldTimer: 0,
        slowTimer: 0,
        hitTimer: 0,
        repairTimer: 0,
        destroyedTimer: 0,
        invulnTimer: 0,
        virtualLap: 0,
        prevProgressT: proj.lapProgressT,
        progress: proj.lapProgressT - 1,
        rank: idx + 1,
        finished: false,
        finishTimeMs: null,
        input: {
          seq: 0,
          moveX: 0,
          moveZ: 0,
          cameraYaw: 0,
          jump: false,
          roll: false,
          grab: false,
          drift: false,
          useItem: false,
        },
        lastInputSeq: 0,
        prevUseItem: false,
        prevDrift: false,
        notice: '',
        noticeTimer: 0,
      };
    });

    this.itemBoxes = CIRCUIT_ITEM_BOXES.map((b) => ({
      id: b.id,
      pos: { x: b.pos.x, y: b.pos.y + 1.0, z: b.pos.z },
      active: true,
      respawnTimer: 0,
    }));
  }

  public setInput(playerId: string, input: PlayerInput): void {
    const c = this.cars.find((p) => p.playerId === playerId);
    if (c) {
      c.input = input;
      if (typeof input.seq === 'number' && input.seq > c.lastInputSeq) {
        c.lastInputSeq = input.seq;
      }
    }
  }

  public setPlayerConnected(playerId: string, connected: boolean): void {
    const c = this.cars.find((p) => p.playerId === playerId);
    if (c) c.connected = connected;
  }

  public step(dt: number): MatchSnapshot {
    const safeDt = Math.min(0.05, Math.max(0.001, dt));
    this.tick += 1;
    this.elapsedMs += safeDt * 1000;
    this.pendingEvents = [];

    if (this.status === 'countdown') {
      this.countdownTimer -= safeDt;
      if (this.countdownTimer <= 0) {
        this.status = 'playing';
      }
      return this.getSnapshot();
    }

    if (this.status === 'finished') {
      return this.getSnapshot();
    }

    this.raceElapsedMs += safeDt * 1000;
    this.timeRemainingMs = Math.max(0, this.timeRemainingMs - safeDt * 1000);

    if (this.finishCountdownMs !== null) {
      this.finishCountdownMs = Math.max(0, this.finishCountdownMs - safeDt * 1000);
    }

    // Step item boxes
    for (const box of this.itemBoxes) {
      if (!box.active) {
        box.respawnTimer -= safeDt;
        if (box.respawnTimer <= 0) {
          box.active = true;
          box.respawnTimer = 0;
        }
      }
    }

    // Step cars
    for (const car of this.cars) {
      this.stepCar(car, safeDt);
    }

    // Car-to-car elastic collisions
    this.resolveCarCollisions();

    // Step projectiles, shockwaves, lightning strikes
    this.stepProjectiles(safeDt);
    this.stepShockwaves(safeDt);
    this.stepLightningStrikes(safeDt);

    // Update rankings
    this.updateStandings();

    // Check match completion
    const allFinished = this.cars.every((c) => c.finished || !c.connected);
    if (
      allFinished ||
      this.timeRemainingMs <= 0 ||
      (this.finishCountdownMs !== null && this.finishCountdownMs <= 0)
    ) {
      this.status = 'finished';
      if (!this.winnerPlayerId && this.cars.length > 0) {
        const sorted = [...this.cars].sort((a, b) => a.rank - b.rank);
        this.winnerPlayerId = sorted[0].playerId;
      }
    }

    return this.getSnapshot();
  }

  private setCarNotice(car: InternalCar, msg: string, sec = 2.4): void {
    car.notice = msg;
    car.noticeTimer = sec;
  }

  private pickPowerupForCar(car: InternalCar): CarPowerupKind {
    // Slightly weighted helpful items when damaged or behind, but stays randomized!
    if (car.hp < 55 && Math.random() < 0.28) return 'wrench';
    if (car.rank > 1 && Math.random() < 0.25) {
      return Math.random() < 0.5 ? 'turbo' : 'homing_missile';
    }
    return POWERUP_POOL[Math.floor(Math.random() * POWERUP_POOL.length)];
  }

  private stepCar(car: InternalCar, dt: number): void {
    if (car.noticeTimer > 0) {
      car.noticeTimer = Math.max(0, car.noticeTimer - dt);
      if (car.noticeTimer <= 0) car.notice = '';
    }

    car.turboTimer = Math.max(0, car.turboTimer - dt);
    car.shieldTimer = Math.max(0, car.shieldTimer - dt);
    car.slowTimer = Math.max(0, car.slowTimer - dt);
    car.hitTimer = Math.max(0, car.hitTimer - dt);
    car.repairTimer = Math.max(0, car.repairTimer - dt);
    car.invulnTimer = Math.max(0, car.invulnTimer - dt);

    // Destroyed / demolition recovery state
    if (car.destroyedTimer > 0) {
      car.destroyedTimer = Math.max(0, car.destroyedTimer - dt);
      const dec = Math.pow(0.08, dt);
      car.vx *= dec;
      car.vz *= dec;
      car.speed = Math.hypot(car.vx, car.vz);
      car.yawVel *= dec;
      car.drifting = false;
      car.driftCharge = 0;
      car.slipRatio = 0;
      if (car.destroyedTimer <= 0) {
        const proj = projectToCircuit(car.pos.x, car.pos.z, car.onShortcut, car.sampleHint);
        car.sampleHint = proj.sample.idx;
        car.pos.x = proj.sample.pos.x;
        car.pos.y = proj.sample.pos.y + 0.08;
        car.pos.z = proj.sample.pos.z;
        car.vx = 0;
        car.vz = 0;
        car.velY = 0;
        car.yawVel = 0;
        car.speed = 0;
        car.gear = 1;
        car.gearShiftTimer = 0;
        car.pitch = 0;
        car.roll = 0;
        car.suspPos = 0;
        car.suspVel = 0;
        car.grounded = true;
        car.yaw = Math.atan2(proj.sample.dir.x, proj.sample.dir.z);
        car.hp = 85;
        car.invulnTimer = 2.5;
        car.slowTimer = 0;
        this.setCarNotice(car, 'Auto riparata e rimessa in pista!', 2.2);
        this.pendingEvents.push({ type: 'car_respawn', playerId: car.playerId, pos: { ...car.pos } });
      }
      return;
    }

    const useItemNow = Boolean(car.input.useItem);
    if (useItemNow && !car.prevUseItem && car.heldItem && !car.finished) {
      this.activatePowerup(car, car.heldItem);
      car.heldItem = null;
    }
    car.prevUseItem = useItemNow;
    car.prevDrift = false;

    const res = stepCarPhysicsKinematics(car, car.input, dt, car.finished);
    const proj = res.proj;
    if (res.launchedFromRamp) {
      this.pendingEvents.push({ type: 'car_jump', playerId: car.playerId, pos: { ...car.pos } });
    }
    if (res.landedImpact > 3.5) {
      this.pendingEvents.push({ type: 'car_land', playerId: car.playerId, pos: { ...car.pos } });
    }
    if (res.hitBoostPad) {
      this.pendingEvents.push({ type: 'car_turbo', playerId: car.playerId, pos: { ...car.pos } });
    }

    // Check Item Boxes pickup
    if (!car.finished) {
      for (const box of this.itemBoxes) {
        if (!box.active) continue;
        const dx = car.pos.x - box.pos.x;
        const dz = car.pos.z - box.pos.z;
        if (dx * dx + dz * dz <= 2.35 * 2.35 && Math.abs(car.pos.y - box.pos.y) < 2.6) {
          box.active = false;
          box.respawnTimer = 6.0;
          if (!car.heldItem) {
            car.heldItem = this.pickPowerupForCar(car);
          }
          this.pendingEvents.push({ type: 'car_box', playerId: car.playerId, pos: { ...box.pos } });
          break;
        }
      }
    }

    // Lap crossing check
    if (!car.finished) {
      const curT = proj.lapProgressT;
      if (car.prevProgressT > 0.78 && curT < 0.22) {
        car.virtualLap += 1;
        if (car.virtualLap > this.totalLaps) {
          car.finished = true;
          car.finishTimeMs = Math.round(this.raceElapsedMs);
          if (!this.winnerPlayerId) {
            this.winnerPlayerId = car.playerId;
            this.finishCountdownMs = 30_000;
          }
          this.setCarNotice(car, 'Traguardo raggiunto!', 4.0);
          this.pendingEvents.push({ type: 'finish', playerId: car.playerId, pos: { ...car.pos } });
        } else if (car.virtualLap >= 2) {
          this.setCarNotice(car, `Giro ${car.virtualLap}/${this.totalLaps}!`, 2.2);
          this.pendingEvents.push({ type: 'car_lap', playerId: car.playerId, pos: { ...car.pos } });
        }
      } else if (car.prevProgressT < 0.22 && curT > 0.78) {
        car.virtualLap = Math.max(0, car.virtualLap - 1);
      }
      car.prevProgressT = curT;
      car.progress = car.virtualLap <= 0 ? curT - 1 : car.virtualLap - 1 + curT;
    } else {
      car.progress = this.totalLaps + (1_000_000 - (car.finishTimeMs || 999_999)) / 1_000_000;
    }
  }

  private resolveCarCollisions(): void {
    const minDist = 2.08;
    const minDistSq = minDist * minDist;
    for (let i = 0; i < this.cars.length; i++) {
      const a = this.cars[i];
      if (a.destroyedTimer > 0) continue;
      const specA = getCarPhysicsSpec(a.carConfig.modelId);
      for (let j = i + 1; j < this.cars.length; j++) {
        const b = this.cars[j];
        if (b.destroyedTimer > 0) continue;
        const dx = b.pos.x - a.pos.x;
        const dz = b.pos.z - a.pos.z;
        const dy = Math.abs(b.pos.y - a.pos.y);
        const d2 = dx * dx + dz * dz;
        if (d2 < minDistSq && dy < 1.8) {
          const specB = getCarPhysicsSpec(b.carConfig.modelId);
          const d = Math.max(0.05, Math.sqrt(d2));
          const nx = dx / d;
          const nz = dz / d;

          const invMassA = 1 / Math.max(0.4, specA.collisionMassFactor);
          const invMassB = 1 / Math.max(0.4, specB.collisionMassFactor);
          const invMassSum = invMassA + invMassB;

          // Positional overlap separation weighted by inverse vehicle mass
          const overlap = (minDist - d) * 1.02;
          a.pos.x -= nx * overlap * (invMassA / invMassSum);
          a.pos.z -= nz * overlap * (invMassA / invMassSum);
          b.pos.x += nx * overlap * (invMassB / invMassSum);
          b.pos.z += nz * overlap * (invMassB / invMassSum);

          // Relative velocity along collision normal
          const rvx = b.vx - a.vx;
          const rvz = b.vz - a.vz;
          const velAlongNormal = rvx * nx + rvz * nz;

          if (velAlongNormal < 0) {
            const restitution = 0.42;
            const jImp = (-(1 + restitution) * velAlongNormal) / invMassSum;

            a.vx -= jImp * invMassA * nx;
            a.vz -= jImp * invMassA * nz;
            b.vx += jImp * invMassB * nx;
            b.vz += jImp * invMassB * nz;

            // Scrape speed loss + realistic yaw kick on off-center impacts
            const impactMag = Math.abs(velAlongNormal);
            if (impactMag > 2.4) {
              a.vx *= 0.92;
              a.vz *= 0.92;
              b.vx *= 0.92;
              b.vz *= 0.92;
              a.speed = a.vx * Math.sin(a.yaw) + a.vz * Math.cos(a.yaw);
              b.speed = b.vx * Math.sin(b.yaw) + b.vz * Math.cos(b.yaw);

              const crossA = Math.sin(a.yaw) * nz - Math.cos(a.yaw) * nx;
              const crossB = Math.sin(b.yaw) * (-nz) - Math.cos(b.yaw) * (-nx);
              a.yawVel += crossA * Math.min(2.8, impactMag * 0.16) * (invMassA / invMassSum);
              b.yawVel += crossB * Math.min(2.8, impactMag * 0.16) * (invMassB / invMassSum);

              a.suspVel -= Math.min(1.6, impactMag * 0.12);
              b.suspVel -= Math.min(1.6, impactMag * 0.12);

              this.pendingEvents.push({
                type: 'car_collision',
                playerId: a.playerId,
                targetId: b.playerId,
                pos: { x: (a.pos.x + b.pos.x) * 0.5, y: a.pos.y + 0.7, z: (a.pos.z + b.pos.z) * 0.5 },
              });
            }
          }
        }
      }
    }
  }

  private activatePowerup(car: InternalCar, kind: CarPowerupKind): void {
    const fwdX = Math.sin(car.yaw);
    const fwdZ = Math.cos(car.yaw);

    if (kind === 'turbo') {
      car.turboTimer = 3.2;
      car.speed = Math.max(car.speed, 29);
      this.setCarNotice(car, 'TURBO ATTIVO!', 1.8);
      this.pendingEvents.push({ type: 'car_turbo', playerId: car.playerId, pos: { ...car.pos } });
      return;
    }

    if (kind === 'wrench') {
      car.hp = Math.min(car.maxHp, car.hp + 40);
      car.slowTimer = 0;
      car.repairTimer = 1.5;
      this.setCarNotice(car, '+40 Energia Riparata!', 1.8);
      this.pendingEvents.push({ type: 'car_repair', playerId: car.playerId, pos: { ...car.pos } });
      return;
    }

    if (kind === 'shield') {
      car.shieldTimer = 6.0;
      this.setCarNotice(car, 'Scudo Protettivo Attivo!', 2.0);
      this.pendingEvents.push({ type: 'car_shield', playerId: car.playerId, pos: { ...car.pos } });
      return;
    }

    if (kind === 'shockwave') {
      this.shockwaves.push({
        id: `sw_${this.seq++}`,
        ownerId: car.playerId,
        pos: { x: car.pos.x, y: car.pos.y + 0.5, z: car.pos.z },
        radius: 1.5,
        maxRadius: 11.5,
        life: 0.62,
        maxLife: 0.62,
        hitPlayers: new Set([car.playerId]),
      });
      this.setCarNotice(car, 'Onda Elettrica!', 1.6);
      this.pendingEvents.push({ type: 'car_shockwave', playerId: car.playerId, pos: { ...car.pos } });
      return;
    }

    if (kind === 'light_missile') {
      this.projectiles.push({
        id: `pm_${this.seq++}`,
        kind: 'light_missile',
        ownerId: car.playerId,
        targetId: null,
        pos: { x: car.pos.x + fwdX * 2.2, y: car.pos.y + 0.65, z: car.pos.z + fwdZ * 2.2 },
        yaw: car.yaw,
        speed: Math.max(36, car.speed + 14),
        life: 3.0,
        hitCooldown: 0.1,
      });
      this.pendingEvents.push({ type: 'car_missile', playerId: car.playerId, pos: { ...car.pos } });
      return;
    }

    if (kind === 'homing_missile') {
      const rivals = this.cars
        .filter((r) => r.playerId !== car.playerId && r.destroyedTimer <= 0 && !r.finished)
        .sort((a, b) => {
          const da = Math.hypot(a.pos.x - car.pos.x, a.pos.z - car.pos.z);
          const db = Math.hypot(b.pos.x - car.pos.x, b.pos.z - car.pos.z);
          return da - db;
        });
      const ahead = rivals.find((r) => r.progress > car.progress) || rivals[0] || null;
      this.projectiles.push({
        id: `hm_${this.seq++}`,
        kind: 'homing_missile',
        ownerId: car.playerId,
        targetId: ahead ? ahead.playerId : null,
        pos: { x: car.pos.x + fwdX * 2.2, y: car.pos.y + 0.7, z: car.pos.z + fwdZ * 2.2 },
        yaw: car.yaw,
        speed: Math.max(32, car.speed + 11),
        life: 5.5,
        hitCooldown: 0.15,
      });
      this.setCarNotice(
        car,
        ahead ? `Missile su ${ahead.username}!` : 'Missile lanciato!',
        2.0,
      );
      this.pendingEvents.push({ type: 'car_missile', playerId: car.playerId, pos: { ...car.pos } });
      return;
    }

    if (kind === 'lightning') {
      const ranked = [...this.cars]
        .filter((r) => r.playerId !== car.playerId && !r.finished && r.destroyedTimer <= 0)
        .sort((a, b) => a.rank - b.rank);
      const leader = ranked[0] || car;
      const proj = projectToCircuit(leader.pos.x, leader.pos.z, leader.onShortcut);
      const baseSampleIdx = proj.sample.idx;
      for (let k = 0; k < 4; k++) {
        const targetSample =
          CIRCUIT_SAMPLES[(baseSampleIdx + 2 + k * 2) % CIRCUIT_SAMPLES.length];
        const latOff = (k % 2 === 0 ? -1 : 1) * 2.1;
        const px = targetSample.pos.x + targetSample.right.x * latOff;
        const pz = targetSample.pos.z + targetSample.right.z * latOff;
        this.lightningStrikes.push({
          id: `lt_${this.seq++}`,
          ownerId: car.playerId,
          pos: { x: px, y: targetSample.pos.y + 0.1, z: pz },
          radius: 3.6,
          warnTimer: 0.95 + k * 0.22,
          activeTimer: 0.55,
          triggered: false,
          hitPlayers: new Set(),
        });
      }
      this.setCarNotice(car, `Tempesta di Fulmini su ${leader.username}!`, 2.2);
      this.pendingEvents.push({
        type: 'car_lightning_warn',
        playerId: car.playerId,
        targetId: leader.playerId,
        pos: { ...leader.pos },
      });
    }
  }

  private applyDamage(
    target: InternalCar,
    damage: number,
    hitNotice: string,
    canBeShielded = true,
  ): void {
    if (target.destroyedTimer > 0 || target.invulnTimer > 0) return;

    if (canBeShielded && target.shieldTimer > 0) {
      target.shieldTimer = 0;
      this.setCarNotice(target, 'Attacco assorbito dallo Scudo!', 2.0);
      this.pendingEvents.push({
        type: 'car_shield_block',
        playerId: target.playerId,
        pos: { ...target.pos },
      });
      return;
    }

    target.hp = Math.max(0, target.hp - damage);
    target.hitTimer = 0.65;
    target.slowTimer = Math.max(target.slowTimer, 1.35);
    target.vx *= 0.62;
    target.vz *= 0.62;
    target.speed *= 0.62;
    this.setCarNotice(target, hitNotice, 1.8);
    this.pendingEvents.push({ type: 'car_hit', playerId: target.playerId, pos: { ...target.pos } });

    if (target.hp <= 0) {
      target.destroyedTimer = 3.0;
      target.heldItem = null;
      target.turboTimer = 0;
      target.vx = 0;
      target.vz = 0;
      target.speed = 0;
      this.setCarNotice(target, 'Auto distrutta! Ripristino...', 3.0);
      this.pendingEvents.push({ type: 'car_explode', playerId: target.playerId, pos: { ...target.pos } });
    }
  }

  private stepProjectiles(dt: number): void {
    const survivors: SimProjectile[] = [];
    for (const p of this.projectiles) {
      p.life -= dt;
      p.hitCooldown = Math.max(0, p.hitCooldown - dt);
      if (p.life <= 0) continue;

      if (p.kind === 'homing_missile' && p.targetId) {
        const tgt = this.cars.find((c) => c.playerId === p.targetId && c.destroyedTimer <= 0);
        if (tgt) {
          const desiredYaw = Math.atan2(tgt.pos.x - p.pos.x, tgt.pos.z - p.pos.z);
          const diff = wrapAngle(desiredYaw - p.yaw);
          const maxTurn = 2.65 * dt;
          p.yaw = wrapAngle(p.yaw + Math.max(-maxTurn, Math.min(maxTurn, diff)));
        }
      }

      p.pos.x += Math.sin(p.yaw) * p.speed * dt;
      p.pos.z += Math.cos(p.yaw) * p.speed * dt;
      const proj = projectToCircuit(p.pos.x, p.pos.z, false);
      p.pos.y = proj.groundY + 0.7;

      // Guardrail wall detonation if way off-track
      if (proj.absLateral > proj.halfWidth + 1.8) {
        continue;
      }

      let hitCar: InternalCar | null = null;
      if (p.hitCooldown <= 0) {
        for (const c of this.cars) {
          if (c.playerId === p.ownerId || c.destroyedTimer > 0) continue;
          const dx = c.pos.x - p.pos.x;
          const dz = c.pos.z - p.pos.z;
          if (dx * dx + dz * dz <= 2.3 * 2.3 && Math.abs(c.pos.y - p.pos.y) < 2.2) {
            hitCar = c;
            break;
          }
        }
      }

      if (hitCar) {
        const dmg = p.kind === 'homing_missile' ? 35 : 24;
        const msg = p.kind === 'homing_missile' ? 'Colpito da Missile!' : 'Colpito da Razzo!';
        this.applyDamage(hitCar, dmg, msg, true);
        continue;
      }

      survivors.push(p);
    }
    this.projectiles = survivors;
  }

  private stepShockwaves(dt: number): void {
    const active: SimShockwave[] = [];
    for (const sw of this.shockwaves) {
      sw.life -= dt;
      if (sw.life <= 0) continue;
      const frac = 1 - sw.life / sw.maxLife;
      sw.radius = 1.5 + (sw.maxRadius - 1.5) * frac;

      for (const c of this.cars) {
        if (sw.hitPlayers.has(c.playerId) || c.destroyedTimer > 0) continue;
        const dx = c.pos.x - sw.pos.x;
        const dz = c.pos.z - sw.pos.z;
        const d2 = dx * dx + dz * dz;
        if (d2 <= sw.radius * sw.radius && Math.abs(c.pos.y - sw.pos.y) < 3.0) {
          sw.hitPlayers.add(c.playerId);
          const d = Math.max(0.2, Math.sqrt(d2));
          c.pos.x += (dx / d) * 1.4;
          c.pos.z += (dz / d) * 1.4;
          c.slowTimer = Math.max(c.slowTimer, 2.0);
          this.applyDamage(c, 18, 'Sbalzato dall’Onda Elettrica!', true);
        }
      }
      active.push(sw);
    }
    this.shockwaves = active;
  }

  private stepLightningStrikes(dt: number): void {
    const active: SimLightning[] = [];
    for (const lt of this.lightningStrikes) {
      if (!lt.triggered) {
        lt.warnTimer -= dt;
        if (lt.warnTimer <= 0) {
          lt.triggered = true;
          this.pendingEvents.push({ type: 'car_lightning_hit', pos: { ...lt.pos } });
        }
        active.push(lt);
        continue;
      }

      lt.activeTimer -= dt;
      if (lt.activeTimer <= 0) continue;

      for (const c of this.cars) {
        if (lt.hitPlayers.has(c.playerId) || c.destroyedTimer > 0) continue;
        const dx = c.pos.x - lt.pos.x;
        const dz = c.pos.z - lt.pos.z;
        if (dx * dx + dz * dz <= lt.radius * lt.radius) {
          lt.hitPlayers.add(c.playerId);
          c.slowTimer = Math.max(c.slowTimer, 2.4);
          this.applyDamage(c, 28, 'Colpito dal Fulmine!', true);
        }
      }
      active.push(lt);
    }
    this.lightningStrikes = active;
  }

  private updateStandings(): void {
    const sorted = [...this.cars].sort((a, b) => {
      if (a.finished && b.finished) {
        return (a.finishTimeMs || 0) - (b.finishTimeMs || 0);
      }
      if (a.finished) return -1;
      if (b.finished) return 1;
      return b.progress - a.progress;
    });
    sorted.forEach((c, idx) => {
      c.rank = idx + 1;
    });
  }

  public getStandings(): CarStandingEntry[] {
    return [...this.cars]
      .sort((a, b) => a.rank - b.rank)
      .map((c) => ({
        playerId: c.playerId,
        username: c.username,
        rank: c.rank,
        lap: Math.min(this.totalLaps, Math.max(1, c.virtualLap)),
        finished: c.finished,
        finishTimeMs: c.finishTimeMs,
        carHp: Math.round(c.hp),
        destroyed: c.destroyedTimer > 0,
        carModelId: c.carConfig.modelId,
        bodyColor: c.carConfig.bodyColor,
        carConfig: c.carConfig,
        skin: c.skin,
      }));
  }

  public getSnapshot(viewerPlayerId?: string): MatchSnapshot {
    const lastProcessedSeq: Record<string, number> = {};
    const players: PlayerSimState[] = this.cars.map((c) => {
      lastProcessedSeq[c.playerId] = c.lastInputSeq;
      return {
        playerId: c.playerId,
        username: c.username,
        teamId: c.slotIndex,
        slotIndex: c.slotIndex,
        skin: c.skin,
        pos: { ...c.pos },
        vel: {
          x: c.vx,
          y: c.velY,
          z: c.vz,
        },
        yaw: c.yaw,
        grounded: c.grounded,
        onIce: false,
        isKO: c.destroyedTimer > 0,
        koTimer: c.destroyedTimer,
        animState: 'idle',
        rollCooldown: 0,
        grabbing: false,
        checkpointIndex: Math.min(this.totalLaps, Math.max(1, c.virtualLap)),
        finished: c.finished,
        finishTimeMs: c.finishTimeMs,
        connected: c.connected,
        coyoteTimer: 0,
        jumpBuffer: 0,
        stumbleTimer: c.hitTimer,
        carConfig: c.carConfig,
        carHp: Math.round(c.hp),
        carMaxHp: c.maxHp,
        carSpeed: Number(c.speed.toFixed(2)),
        carGear: c.gear,
        carSteer: Number(c.steerAngle.toFixed(3)),
        carDrifting: c.drifting,
        carTurboTimer: Number(c.turboTimer.toFixed(2)),
        carShieldTimer: Number(c.shieldTimer.toFixed(2)),
        carSlowTimer: Number(c.slowTimer.toFixed(2)),
        carHitTimer: Number(c.hitTimer.toFixed(2)),
        carRepairTimer: Number(c.repairTimer.toFixed(2)),
        carDestroyedTimer: Number(c.destroyedTimer.toFixed(2)),
        carInvulnTimer: Number(c.invulnTimer.toFixed(2)),
        carHeldItem: c.heldItem,
        carLap: Math.min(this.totalLaps, Math.max(1, c.virtualLap)),
        carRank: c.rank,
        carProgress: Number(c.progress.toFixed(3)),
        carFinished: c.finished,
        carFinishTimeMs: c.finishTimeMs,
        carPitch: Number(c.pitch.toFixed(3)),
        carRoll: Number(c.roll.toFixed(3)),
        carSuspOffset: Number(c.suspPos.toFixed(3)),
        carSlipRatio: Number(c.slipRatio.toFixed(2)),
        lastInputSeq: c.lastInputSeq,
      };
    });

    const viewer = viewerPlayerId
      ? this.cars.find((c) => c.playerId === viewerPlayerId)
      : this.cars[0];

    const carChaos: CarChaosMatchState = {
      totalLaps: this.totalLaps,
      timeRemainingMs: Math.round(this.timeRemainingMs),
      finishCountdownMs: this.finishCountdownMs !== null ? Math.round(this.finishCountdownMs) : null,
      winnerPlayerId: this.winnerPlayerId,
      itemBoxes: this.itemBoxes.map((b) => ({
        id: b.id,
        pos: { ...b.pos },
        active: b.active,
        respawnTimer: Number(b.respawnTimer.toFixed(1)),
      })),
      projectiles: this.projectiles.map((p) => ({
        id: p.id,
        kind: p.kind,
        ownerId: p.ownerId,
        targetId: p.targetId,
        pos: { ...p.pos },
        yaw: p.yaw,
        speed: p.speed,
        life: p.life,
      })),
      lightningStrikes: this.lightningStrikes.map((lt) => ({
        id: lt.id,
        ownerId: lt.ownerId,
        pos: { ...lt.pos },
        radius: lt.radius,
        warnTimer: Number(lt.warnTimer.toFixed(2)),
        activeTimer: Number(lt.activeTimer.toFixed(2)),
        triggered: lt.triggered,
      })),
      shockwaves: this.shockwaves.map((sw) => ({
        id: sw.id,
        ownerId: sw.ownerId,
        pos: { ...sw.pos },
        radius: Number(sw.radius.toFixed(2)),
        maxRadius: sw.maxRadius,
        life: Number(sw.life.toFixed(2)),
        maxLife: sw.maxLife,
      })),
      standings: this.getStandings(),
      personalNotice: viewer?.notice || undefined,
      lastProcessedSeq,
    };

    return {
      tick: this.tick,
      elapsedMs: Math.round(this.raceElapsedMs),
      worldId: 'circuit',
      mode: 'carchaos',
      status: this.status,
      countdownSec: Math.max(0, Math.ceil(this.countdownTimer)),
      players,
      teams: [],
      dynamicObstacles: [],
      events: this.pendingEvents,
      winnerTeamId: null,
      carChaos,
    };
  }
}

// Helper for Solo mode AI CPU cars
export function driveCarChaosBots(
  world: CarChaosWorld,
  botIds: string[],
  snap: MatchSnapshot,
): void {
  if (snap.status !== 'playing') return;
  for (let i = 0; i < botIds.length; i++) {
    const id = botIds[i];
    const p = snap.players.find((pl) => pl.playerId === id);
    if (!p || p.finished || (p.carDestroyedTimer || 0) > 0) continue;

    const proj = projectToCircuit(p.pos.x, p.pos.z, false);
    const lookAheadIdx = (proj.sample.idx + 5 + (i % 3)) % CIRCUIT_SAMPLES.length;
    const targetSample = CIRCUIT_SAMPLES[lookAheadIdx];
    const laneOffset = ((i % 3) - 1) * 2.2;
    const tx = targetSample.pos.x + targetSample.right.x * laneOffset;
    const tz = targetSample.pos.z + targetSample.right.z * laneOffset;

    const desiredYaw = Math.atan2(tx - p.pos.x, tz - p.pos.z);
    const diff = wrapAngle(desiredYaw - p.yaw);
    const steer = Math.max(-1, Math.min(1, -diff * 2.0));
    const speedLimitFactor = Math.abs(diff) > 0.6 ? -0.74 : -0.97 - (i % 2) * 0.02;

    // Occasionally use held item cleanly
    let useItem = false;
    if (p.carHeldItem) {
      if (p.carHeldItem === 'wrench' && (p.carHp ?? 100) < 72) useItem = true;
      else if (p.carHeldItem === 'shield' && (p.carHp ?? 100) < 80) useItem = true;
      else if (p.carHeldItem === 'turbo' || p.carHeldItem === 'lightning') useItem = Math.random() < 0.08;
      else if (Math.random() < 0.04) useItem = true;
    }

    world.setInput(id, {
      moveX: steer,
      moveZ: speedLimitFactor,
      cameraYaw: 0,
      jump: false,
      roll: false,
      grab: false,
      drift: false,
      useItem,
    });
  }
}

export function getFinishSampleIdx(): number {
  return CIRCUIT_FINISH_SAMPLE_IDX;
}

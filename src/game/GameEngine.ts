import {
  Color3,
  Color4,
  DirectionalLight,
  DynamicTexture,
  Engine,
  FreeCamera,
  HemisphericLight,
  Mesh,
  MeshBuilder,
  Scene,
  ShadowGenerator,
  StandardMaterial,
  Vector3,
} from '@babylonjs/core';
import {
  CarChaosWorld,
  CarKinematicsState,
  driveCarChaosBots,
  stepCarPhysicsKinematics,
} from '../shared/carChaosSim.ts';
import {
  COMPLEX_BOT_WAYPOINTS,
  COMPLEX_HIDING_SPOTS,
  hasComplexLineOfSight,
} from '../shared/complexMap.ts';
import { HideSeekWorld } from '../shared/hideSeekSim.ts';
import { InfectionWorld } from '../shared/infectionSim.ts';
import { LAB_BOT_WAYPOINTS, LAB_DEVICES } from '../shared/labMap.ts';
import { resolveWorldDef } from '../shared/levels.ts';
import { PhysicsWorld, PlayerInitConfig } from '../shared/physics.ts';
import {
  ANIMAL_CHARACTERS,
  CarConfig,
  CharacterSkin,
  DEFAULT_CAR_CONFIG,
  DEFAULT_CARCHAOS_SETTINGS,
  DEFAULT_HIDESEEK_SETTINGS,
  DEFAULT_INFECTION_SETTINGS,
  GameMode,
  GraphicsQuality,
  MatchSnapshot,
  PlayerInput,
  PlayerSimState,
  TEAM_META,
  WorldId,
  normalizeCarConfig,
} from '../shared/types.ts';
import { soundEngine } from './audio.ts';
import {
  BabylonAnimalRig,
  buildBabylonAnimalRig,
  updateBabylonAnimalPose,
} from './babylonAnimalCharacter.ts';
import { BabylonCarRig, buildBabylonCarRig } from './babylonCarRig.ts';
import { BabylonCircuitWorldBuilder } from './babylonCircuitWorld.ts';
import { BabylonComplexWorldBuilder } from './babylonComplexWorld.ts';
import { BabylonLabWorldBuilder } from './babylonLabWorld.ts';
import { BabylonWorldBuilder } from './babylonWorlds.ts';
import {
  detectSoftwareGlCached,
  getMaxDprForQuality,
  isMobileDevice,
} from './qualityDetect.ts';

export interface EngineCallbacks {
  onHudUpdate?: (snapshot: MatchSnapshot, localPlayerId: string) => void;
  onLocalFinish?: (snapshot: MatchSnapshot) => void;
}

function damp(current: number, target: number, lambda: number, dt: number): number {
  return current + (target - current) * (1 - Math.exp(-lambda * dt));
}

function makeContactShadowTexture(scene: Scene): DynamicTexture {
  const tex = new DynamicTexture('contact_shadow_tex', { width: 128, height: 128 }, scene, false);
  const ctx = tex.getContext() as CanvasRenderingContext2D;
  const grad = ctx.createRadialGradient(64, 64, 8, 64, 64, 60);
  grad.addColorStop(0, 'rgba(5, 8, 16, 0.72)');
  grad.addColorStop(0.65, 'rgba(5, 8, 16, 0.28)');
  grad.addColorStop(1, 'rgba(5, 8, 16, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 128, 128);
  tex.hasAlpha = true;
  tex.update();
  return tex;
}

interface PooledParticle {
  mesh: Mesh;
  vel: Vector3;
  life: number;
  maxLife: number;
  active: boolean;
}

interface BotNavState {
  targetWpIdx: number;
  stuckTimer: number;
  lastX: number;
  lastZ: number;
  wanderTimer: number;
  targetSpotId?: string;
}

export class GameEngine {
  private container: HTMLElement;
  private canvas: HTMLCanvasElement;
  private engine: Engine;
  private scene: Scene;
  private camera: FreeCamera;
  private hemiLight: HemisphericLight;
  private keyLight: DirectionalLight;
  private rimLight: DirectionalLight;
  private shadowGen: ShadowGenerator | null = null;
  private isSoftwareGl: boolean;
  private worldBuilder: BabylonWorldBuilder;
  private labBuilder: BabylonLabWorldBuilder;
  private complexBuilder: BabylonComplexWorldBuilder;
  private circuitBuilder: BabylonCircuitWorldBuilder;
  private characterRigs: Map<string, { rig: BabylonAnimalRig; shadow: Mesh }> = new Map();
  private carRigs: Map<string, { rig: BabylonCarRig; shadow: Mesh; configKey: string }> = new Map();
  private contactShadowMat: StandardMaterial;
  private particlePool: PooledParticle[] = [];
  private particleCursor = 0;
  private particleMats: Map<string, StandardMaterial> = new Map();

  private disposed = false;
  private lastTime = performance.now();
  private lastRenderTime = performance.now();
  private elapsed = 0;
  private stepSoundAcc = 0;
  private softTimerId = 0;

  // Adaptive FPS & resolution governor
  private avgFrameMs = 16.6;
  private adaptiveCooldown = 0;
  private adaptive30FpsCap = false;
  private adaptiveScalePenalty = 0;

  private localSim: PhysicsWorld | null = null;
  private infectionSim: InfectionWorld | null = null;
  private hideSeekSim: HideSeekWorld | null = null;
  private carChaosSim: CarChaosWorld | null = null;
  private carBotIds: string[] = [];
  private botNav: Map<string, BotNavState> = new Map();
  private activeWorldId: WorldId = 'complex';
  private soloWithCPU = false;
  private latestServerSnap: MatchSnapshot | null = null;
  private localPlayerId = '';
  private spectateIndex = 0;
  private quality: GraphicsQuality = 'medium';
  private callbacks: EngineCallbacks = {};

  // Multiplayer CarChaos client-side prediction & reconciliation
  private inputSeqCounter = 0;
  private pendingCarInputs: { seq: number; input: PlayerInput; dt: number }[] = [];
  private localCarPred: CarKinematicsState | null = null;
  private predErrX = 0;
  private predErrY = 0;
  private predErrZ = 0;
  private predErrYaw = 0;
  private prevSentUseItem = false;

  public input: PlayerInput = {
    seq: 0,
    moveX: 0,
    moveZ: 0,
    cameraYaw: 0,
    jump: false,
    roll: false,
    grab: false,
    infect: false,
    knife: false,
    interact: false,
    capture: false,
    hide: false,
    exitHide: false,
    drift: false,
    useItem: false,
  };
  public cameraPitch = 0.96;
  public carCamUserYaw = 0;
  public carCamUserPitch = 0;
  public carCamOrbitKeyDir = 0;
  private carCamYawSmooth = Math.PI;
  private carCamUserYawSmooth = 0;
  private carCamUserPitchSmooth = 0;
  private cameraPosSmooth = new Vector3(0, 12, 10);
  private cameraLookSmooth = new Vector3(0, 1.0, 0);
  private hudThrottle = 0;
  private onSendInput?: (inp: PlayerInput) => void;
  private inputSendAcc = 0;
  private finishedEmitted = false;

  constructor(
    container: HTMLElement,
    quality: GraphicsQuality,
    callbacks: EngineCallbacks,
  ) {
    this.container = container;
    this.quality = quality;
    this.callbacks = callbacks;
    this.isSoftwareGl = detectSoftwareGlCached();

    this.canvas = document.createElement('canvas');
    this.canvas.style.width = '100%';
    this.canvas.style.height = '100%';
    this.canvas.style.display = 'block';
    this.canvas.style.outline = 'none';
    this.container.appendChild(this.canvas);

    this.engine = new Engine(this.canvas, !this.isSoftwareGl && quality !== 'low', {
      preserveDrawingBuffer: false,
      stencil: false,
      powerPreference: 'high-performance',
    });

    this.scene = new Scene(this.engine);
    this.scene.useRightHandedSystem = true;
    this.scene.clearColor = new Color4(0.04, 0.06, 0.11, 1);

    this.camera = new FreeCamera('race_cam', new Vector3(0, 12, 10), this.scene);
    this.updateCameraProjection();
    this.camera.minZ = 0.15;
    this.camera.maxZ = 750;
    this.camera.setTarget(new Vector3(0, 1.0, 0));

    this.hemiLight = new HemisphericLight('sky_hemi', new Vector3(0, 1, 0), this.scene);
    this.hemiLight.intensity = 0.9;
    this.hemiLight.diffuse = Color3.FromHexString('#F0F9FF');
    this.hemiLight.groundColor = Color3.FromHexString('#334155');

    this.keyLight = new DirectionalLight('sun_key', new Vector3(-0.35, -0.88, -0.32), this.scene);
    this.keyLight.position = new Vector3(16, 28, 18);
    this.keyLight.intensity = 1.65;
    this.keyLight.diffuse = Color3.FromHexString('#FFFBEB');
    this.keyLight.shadowMinZ = 1;
    this.keyLight.shadowMaxZ = 110;
    this.keyLight.shadowOrthoScale = 0.25;

    this.rimLight = new DirectionalLight('sky_rim', new Vector3(0.5, -0.4, 0.7), this.scene);
    this.rimLight.intensity = 0.55;
    this.rimLight.diffuse = Color3.FromHexString('#7DD3FC');

    const shadowTex = makeContactShadowTexture(this.scene);
    this.contactShadowMat = new StandardMaterial('contact_shadow_mat', this.scene);
    this.contactShadowMat.diffuseTexture = shadowTex;
    this.contactShadowMat.opacityTexture = shadowTex;
    this.contactShadowMat.disableLighting = true;
    this.contactShadowMat.useAlphaFromDiffuseTexture = true;

    this.worldBuilder = new BabylonWorldBuilder();
    this.labBuilder = new BabylonLabWorldBuilder();
    this.complexBuilder = new BabylonComplexWorldBuilder();
    this.circuitBuilder = new BabylonCircuitWorldBuilder();
    this.initParticlePool();
    this.applyQualitySettings(quality);

    this.canvas.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
    });
    window.addEventListener('resize', this.handleResize);
    this.startLoop();
  }

  public isInfectionActive(): boolean {
    return this.activeWorldId === 'lab' || Boolean(this.infectionSim) || Boolean(this.latestServerSnap?.infection);
  }

  public isHideSeekActive(): boolean {
    return (
      this.activeWorldId === 'complex' ||
      Boolean(this.hideSeekSim) ||
      Boolean(this.latestServerSnap?.hideSeek)
    );
  }

  public isCarChaosActive(): boolean {
    return (
      this.activeWorldId === 'circuit' ||
      Boolean(this.carChaosSim) ||
      Boolean(this.latestServerSnap?.carChaos)
    );
  }

  public cycleSpectateTarget(): void {
    this.spectateIndex++;
  }

  public resetCarCamera(): void {
    this.carCamUserYaw = 0;
    this.carCamUserPitch = 0;
  }

  public isCarCameraOrbited(): boolean {
    return (
      Math.abs(Math.sin(this.carCamUserYaw * 0.5)) > 0.03 ||
      Math.abs(this.carCamUserPitch) > 0.04
    );
  }

  public applyQualitySettings(q: GraphicsQuality): void {
    this.quality = q;
    this.adaptive30FpsCap = false;
    this.adaptiveScalePenalty = 0;
    if (this.isSoftwareGl) {
      this.engine.setHardwareScalingLevel(1.25);
      if (this.shadowGen) {
        this.shadowGen.dispose();
        this.shadowGen = null;
      }
      return;
    }
    const maxDpr = getMaxDprForQuality(q);
    const dpr = Math.min(window.devicePixelRatio || 1, maxDpr);
    this.engine.setHardwareScalingLevel(1 / Math.max(0.75, dpr));

    if (this.activeWorldId === 'complex') {
      if (this.shadowGen) {
        this.shadowGen.dispose();
        this.shadowGen = null;
      }
      return;
    }

    if (q === 'low') {
      if (this.shadowGen) {
        this.shadowGen.dispose();
        this.shadowGen = null;
      }
    } else if (!this.shadowGen) {
      const size = q === 'high' ? (isMobileDevice() ? 1024 : 2048) : 1024;
      this.shadowGen = new ShadowGenerator(size, this.keyLight);
      this.shadowGen.usePercentageCloserFiltering = q === 'high' && !isMobileDevice();
      this.shadowGen.bias = 0.0008;
    }
  }

  public startLocalTraining(
    worldId: WorldId,
    mode: GameMode,
    playerId: string,
    username: string,
    skin: CharacterSkin,
    carConfig?: CarConfig,
  ): void {
    this.clearMatch();
    this.activeWorldId = worldId;
    this.localPlayerId = playerId;
    this.finishedEmitted = false;
    this.onSendInput = undefined;
    this.spectateIndex = 0;

    if (worldId === 'circuit' || mode === 'carchaos') {
      this.activeWorldId = 'circuit';
      this.cameraPitch = 0.28;
      this.input.cameraYaw = 0;
      this.carCamYawSmooth = Math.PI;
      this.carCamUserYaw = 0;
      this.carCamUserPitch = 0;
      this.carCamUserYawSmooth = 0;
      this.carCamUserPitchSmooth = 0;
      this.carCamOrbitKeyDir = 0;
      this.camera.upVector = new Vector3(0, 1, 0);
      this.applyQualitySettings(this.quality);
      this.updateCameraProjection();

      const botPool = ANIMAL_CHARACTERS.filter((a) => a.id !== skin.characterId);
      const botCars = [
        { name: 'Blitz', car: { modelId: 'race_future' as const, bodyColor: '#06B6D4', wheelId: 'racing' as const, rimColor: '#FFFFFF', spoilerId: 'gt_wing' as const, decalId: 'bolt' as const, trailId: 'electric' as const } },
        { name: 'TurboMax', car: { modelId: 'sedan_sports' as const, bodyColor: '#F59E0B', wheelId: 'default' as const, rimColor: '#0F172A', spoilerId: 'street' as const, decalId: 'stripes' as const, trailId: 'fire' as const } },
        { name: 'BajaRex', car: { modelId: 'truck' as const, bodyColor: '#22C55E', wheelId: 'truck' as const, rimColor: '#FACC15', spoilerId: 'none' as const, decalId: 'flames' as const, trailId: 'smoke' as const } },
        { name: 'PinkKart', car: { modelId: 'kart' as const, bodyColor: '#EC4899', wheelId: 'racing' as const, rimColor: '#FFFFFF', spoilerId: 'turbo_blade' as const, decalId: 'star' as const, trailId: 'rainbow' as const } },
        { name: 'SirenX', car: { modelId: 'police' as const, bodyColor: '#6366F1', wheelId: 'dark' as const, rimColor: '#38BDF8', spoilerId: 'street' as const, decalId: 'checkers' as const, trailId: 'nitro_blue' as const } },
      ];
      const racers = [
        { playerId, username, skin, carConfig: normalizeCarConfig(carConfig || DEFAULT_CAR_CONFIG) },
        ...botCars.map((b, idx) => {
          const animalDef = botPool[idx % Math.max(1, botPool.length)] || ANIMAL_CHARACTERS[idx % ANIMAL_CHARACTERS.length];
          return {
            playerId: `carbot_${idx}`,
            username: b.name,
            skin: { characterId: animalDef.id, bodyColor: animalDef.accentColor },
            carConfig: normalizeCarConfig(b.car),
          };
        }),
      ];
      this.carBotIds = botCars.map((_, idx) => `carbot_${idx}`);
      this.carChaosSim = new CarChaosWorld(racers, DEFAULT_CARCHAOS_SETTINGS);
      this.buildWorldScene('circuit');
      soundEngine.startWorldMusic('circuit');
      return;
    }

    if (worldId === 'complex' || mode === 'hideseek') {
      this.activeWorldId = 'complex';
      this.cameraPitch = Math.PI / 2;
      this.input.cameraYaw = 0;
      this.camera.upVector = new Vector3(0, 0, -1);
      this.applyQualitySettings(this.quality);
      this.updateCameraProjection();

      const botPool = ANIMAL_CHARACTERS.filter((a) => a.id !== skin.characterId).slice(0, 5);
      const players = [
        { playerId, username, skin },
        ...botPool.map((a, idx) => ({
          playerId: `bot_${idx}`,
          username: a.name.split(' ')[0],
          skin: { characterId: a.id, bodyColor: a.accentColor },
        })),
      ];

      this.hideSeekSim = new HideSeekWorld(players, DEFAULT_HIDESEEK_SETTINGS);
      for (const p of players) {
        this.botNav.set(p.playerId, {
          targetWpIdx: Math.floor(Math.random() * COMPLEX_BOT_WAYPOINTS.length),
          stuckTimer: 0,
          lastX: 0,
          lastZ: 0,
          wanderTimer: 0,
        });
      }
      this.buildWorldScene('complex');
      soundEngine.startWorldMusic('complex');
      return;
    }

    if (worldId === 'lab' || mode === 'infection') {
      this.activeWorldId = 'lab';
      this.cameraPitch = 0.94;
      this.input.cameraYaw = 0;
      this.camera.upVector = new Vector3(0, 1, 0);
      this.applyQualitySettings(this.quality);
      this.updateCameraProjection();

      const botPool = ANIMAL_CHARACTERS.filter((a) => a.id !== skin.characterId).slice(0, 5);
      const players = [
        { playerId, username, skin },
        ...botPool.map((a, idx) => ({
          playerId: `bot_${idx}`,
          username: a.name.split(' ')[0],
          skin: { characterId: a.id, bodyColor: a.accentColor },
        })),
      ];

      this.infectionSim = new InfectionWorld(players, DEFAULT_INFECTION_SETTINGS);
      for (const p of players) {
        this.botNav.set(p.playerId, {
          targetWpIdx: Math.floor(Math.random() * LAB_BOT_WAYPOINTS.length),
          stuckTimer: 0,
          lastX: 0,
          lastZ: 0,
          wanderTimer: 0,
        });
      }
      this.buildWorldScene('lab');
      soundEngine.startWorldMusic('lab');
      return;
    }

    this.camera.upVector = new Vector3(0, 1, 0);
    this.applyQualitySettings(this.quality);
    this.updateCameraProjection();
    this.cameraPitch = 0.42;
    this.soloWithCPU = mode === 'solo_race';

    const players: PlayerInitConfig[] = [
      { playerId, username, teamId: 0, slotIndex: 0, skin },
    ];

    if (mode !== 'training') {
      const partnerSkin: CharacterSkin = {
        characterId: skin.characterId === 'panda' ? 'fox' : 'panda',
        bodyColor: '#06B6D4',
      };
      players.push({
        playerId: `${playerId}_partner`,
        username: 'Compagno CPU',
        teamId: 0,
        slotIndex: 1,
        skin: partnerSkin,
      });
    }

    if (mode === 'solo_race') {
      players.push(
        {
          playerId: 'cpu_b1',
          username: 'Coniglio CPU',
          teamId: 1,
          slotIndex: 0,
          skin: { characterId: 'bunny', bodyColor: '#EC4899' },
        },
        {
          playerId: 'cpu_b2',
          username: 'Gatto CPU',
          teamId: 1,
          slotIndex: 1,
          skin: { characterId: 'cat', bodyColor: '#F59E0B' },
        },
        {
          playerId: 'cpu_c1',
          username: 'Leone CPU',
          teamId: 2,
          slotIndex: 0,
          skin: { characterId: 'lion', bodyColor: '#EAB308' },
        },
        {
          playerId: 'cpu_c2',
          username: 'Pinguino CPU',
          teamId: 2,
          slotIndex: 1,
          skin: { characterId: 'penguin', bodyColor: '#06B6D4' },
        },
      );
    }

    this.localSim = new PhysicsWorld(worldId, mode, players);
    this.buildWorldScene(worldId);
    soundEngine.startWorldMusic(worldId);
  }

  public startMultiplayerMatch(
    initialSnapshot: MatchSnapshot,
    localPlayerId: string,
    sendInput: (inp: PlayerInput) => void,
  ): void {
    this.clearMatch();
    this.activeWorldId = initialSnapshot.worldId;
    this.localSim = null;
    this.infectionSim = null;
    this.hideSeekSim = null;
    this.carChaosSim = null;
    this.carBotIds = [];
    this.soloWithCPU = false;
    this.localPlayerId = localPlayerId;
    this.latestServerSnap = initialSnapshot;
    this.onSendInput = sendInput;
    this.finishedEmitted = false;
    this.spectateIndex = 0;

    if (initialSnapshot.worldId === 'circuit' || initialSnapshot.mode === 'carchaos') {
      this.cameraPitch = 0.28;
      this.input.cameraYaw = 0;
      this.carCamYawSmooth = Math.PI;
      this.carCamUserYaw = 0;
      this.carCamUserPitch = 0;
      this.carCamUserYawSmooth = 0;
      this.carCamUserPitchSmooth = 0;
      this.carCamOrbitKeyDir = 0;
      this.camera.upVector = new Vector3(0, 1, 0);
    } else if (initialSnapshot.worldId === 'complex' || initialSnapshot.mode === 'hideseek') {
      this.cameraPitch = Math.PI / 2;
      this.input.cameraYaw = 0;
      this.camera.upVector = new Vector3(0, 0, -1);
    } else if (initialSnapshot.worldId === 'lab' || initialSnapshot.mode === 'infection') {
      this.cameraPitch = 0.94;
      this.input.cameraYaw = 0;
      this.camera.upVector = new Vector3(0, 1, 0);
    } else {
      this.cameraPitch = 0.42;
      this.camera.upVector = new Vector3(0, 1, 0);
    }

    this.applyQualitySettings(this.quality);
    this.updateCameraProjection();
    this.buildWorldScene(initialSnapshot.worldId);
    soundEngine.startWorldMusic(initialSnapshot.worldId);
  }

  public pushServerSnapshot(snap: MatchSnapshot): void {
    this.latestServerSnap = snap;
    if (snap.carChaos && !this.carChaosSim) {
      this.reconcileLocalCarPrediction(snap);
    }
    this.handleEvents(snap);
  }

  private reconcileLocalCarPrediction(snap: MatchSnapshot): void {
    const serverP = snap.players.find((p) => p.playerId === this.localPlayerId);
    if (!serverP) return;

    const ackSeq = snap.carChaos?.lastProcessedSeq?.[this.localPlayerId] ?? serverP.lastInputSeq ?? 0;
    this.pendingCarInputs = this.pendingCarInputs.filter((entry) => entry.seq > ackSeq);

    if (
      snap.status !== 'playing' ||
      (serverP.carDestroyedTimer ?? 0) > 0 ||
      !this.localCarPred
    ) {
      this.localCarPred = {
        carConfig: normalizeCarConfig(serverP.carConfig || DEFAULT_CAR_CONFIG),
        pos: { ...serverP.pos },
        vx: serverP.vel.x,
        vz: serverP.vel.z,
        velY: serverP.vel.y,
        yaw: serverP.yaw,
        yawVel: 0,
        speed: serverP.carSpeed ?? 0,
        gear: serverP.carGear ?? 1,
        gearShiftTimer: 0,
        steerAngle: serverP.carSteer ?? 0,
        grounded: serverP.grounded,
        onShortcut: false,
        sampleHint: 0,
        pitch: serverP.carPitch ?? 0,
        roll: serverP.carRoll ?? 0,
        suspPos: serverP.carSuspOffset ?? 0,
        suspVel: 0,
        slipRatio: serverP.carSlipRatio ?? 0,
        drifting: Boolean(serverP.carDrifting),
        driftCharge: 0,
        turboTimer: serverP.carTurboTimer ?? 0,
        slowTimer: serverP.carSlowTimer ?? 0,
      };
      this.predErrX = 0;
      this.predErrY = 0;
      this.predErrZ = 0;
      this.predErrYaw = 0;
      return;
    }

    const prevDisplayX = this.localCarPred.pos.x + this.predErrX;
    const prevDisplayY = this.localCarPred.pos.y + this.predErrY;
    const prevDisplayZ = this.localCarPred.pos.z + this.predErrZ;
    const prevDisplayYaw = this.localCarPred.yaw + this.predErrYaw;

    // Reset shadow state to authoritative server state, then replay unacknowledged inputs
    const reconciled: CarKinematicsState = {
      carConfig: normalizeCarConfig(serverP.carConfig || DEFAULT_CAR_CONFIG),
      pos: { ...serverP.pos },
      vx: serverP.vel.x,
      vz: serverP.vel.z,
      velY: serverP.vel.y,
      yaw: serverP.yaw,
      yawVel: this.localCarPred.yawVel,
      speed: serverP.carSpeed ?? Math.hypot(serverP.vel.x, serverP.vel.z),
      gear: serverP.carGear ?? this.localCarPred.gear ?? 1,
      gearShiftTimer: this.localCarPred.gearShiftTimer ?? 0,
      steerAngle: serverP.carSteer ?? this.localCarPred.steerAngle,
      grounded: serverP.grounded,
      onShortcut: this.localCarPred.onShortcut,
      sampleHint: this.localCarPred.sampleHint,
      pitch: serverP.carPitch ?? this.localCarPred.pitch,
      roll: serverP.carRoll ?? this.localCarPred.roll,
      suspPos: serverP.carSuspOffset ?? this.localCarPred.suspPos,
      suspVel: this.localCarPred.suspVel,
      slipRatio: serverP.carSlipRatio ?? this.localCarPred.slipRatio,
      drifting: Boolean(serverP.carDrifting),
      driftCharge: 0,
      turboTimer: serverP.carTurboTimer ?? 0,
      slowTimer: serverP.carSlowTimer ?? 0,
    };

    for (const item of this.pendingCarInputs) {
      stepCarPhysicsKinematics(reconciled, item.input, item.dt, Boolean(serverP.finished));
    }

    this.localCarPred = reconciled;

    const driftDist = Math.hypot(reconciled.pos.x - prevDisplayX, reconciled.pos.z - prevDisplayZ);
    if (driftDist > 4.2) {
      this.predErrX = 0;
      this.predErrY = 0;
      this.predErrZ = 0;
      this.predErrYaw = 0;
    } else {
      this.predErrX = prevDisplayX - reconciled.pos.x;
      this.predErrY = prevDisplayY - reconciled.pos.y;
      this.predErrZ = prevDisplayZ - reconciled.pos.z;
      let dyaw = prevDisplayYaw - reconciled.yaw;
      while (dyaw > Math.PI) dyaw -= Math.PI * 2;
      while (dyaw < -Math.PI) dyaw += Math.PI * 2;
      this.predErrYaw = dyaw;
    }
  }

  private initParticlePool(): void {
    if (this.particlePool.length > 0) return;
    const poolSize = 56;
    for (let i = 0; i < poolSize; i++) {
      const mesh = MeshBuilder.CreateBox(`ppool_${i}`, { size: 0.22 }, this.scene);
      mesh.isVisible = false;
      this.particlePool.push({
        mesh,
        vel: new Vector3(),
        life: 0,
        maxLife: 0.6,
        active: false,
      });
    }
  }

  private getParticleMaterial(hex: string): StandardMaterial {
    let mat = this.particleMats.get(hex);
    if (!mat) {
      mat = new StandardMaterial(`pmat_${hex}`, this.scene);
      const col = Color3.FromHexString(hex);
      mat.diffuseColor = col;
      mat.emissiveColor = col.scale(0.85);
      mat.disableLighting = true;
      mat.freeze();
      this.particleMats.set(hex, mat);
    }
    return mat;
  }

  private spawnBurst(pos: { x: number; y: number; z: number }, hex: string, count = 8): void {
    if (this.quality === 'low' || this.particlePool.length === 0) return;
    const actualCount = this.quality === 'medium' ? Math.min(count, 6) : Math.min(count, 10);
    const mat = this.getParticleMaterial(hex);
    for (let i = 0; i < actualCount; i++) {
      const p = this.particlePool[this.particleCursor % this.particlePool.length];
      this.particleCursor = (this.particleCursor + 1) % this.particlePool.length;
      p.mesh.position.set(pos.x, pos.y + 0.45, pos.z);
      p.mesh.scaling.setAll(1);
      p.mesh.material = mat;
      p.mesh.isVisible = true;
      const ang = (i / actualCount) * Math.PI * 2 + Math.random() * 0.4;
      p.vel.set(Math.cos(ang) * 3.8, 3.2 + Math.random() * 2.5, Math.sin(ang) * 3.8);
      p.life = 0;
      p.maxLife = 0.5 + Math.random() * 0.22;
      p.active = true;
    }
  }

  private updateParticles(dt: number): void {
    for (let i = 0; i < this.particlePool.length; i++) {
      const p = this.particlePool[i];
      if (!p.active) continue;
      p.life += dt;
      if (p.life >= p.maxLife) {
        p.active = false;
        p.mesh.isVisible = false;
        continue;
      }
      p.vel.y -= 12 * dt;
      p.mesh.position.x += p.vel.x * dt;
      p.mesh.position.y += p.vel.y * dt;
      p.mesh.position.z += p.vel.z * dt;
      const s = Math.max(0.01, 1 - p.life / p.maxLife);
      p.mesh.scaling.setAll(s);
    }
  }

  private driveHideSeekBots(dt: number): void {
    if (!this.hideSeekSim || this.hideSeekSim.phase === 'finished') return;

    for (const p of this.hideSeekSim.players) {
      if (p.playerId === this.localPlayerId) continue;
      if (!p.alive) {
        this.hideSeekSim.setInput(p.playerId, {
          moveX: 0,
          moveZ: 0,
          cameraYaw: 0,
          jump: false,
          roll: false,
          grab: false,
        });
        continue;
      }

      const nav = this.botNav.get(p.playerId) || {
        targetWpIdx: 0,
        stuckTimer: 0,
        lastX: p.pos.x,
        lastZ: p.pos.z,
        wanderTimer: 0,
      };
      this.botNav.set(p.playerId, nav);

      const moved = Math.hypot(p.pos.x - nav.lastX, p.pos.z - nav.lastZ);
      nav.lastX = p.pos.x;
      nav.lastZ = p.pos.z;
      if (moved < 0.03 && !p.hiddenSpotId) {
        nav.stuckTimer += dt;
      } else {
        nav.stuckTimer = 0;
      }

      let goalX = p.pos.x;
      let goalZ = p.pos.z;
      let wantCapture = false;
      let wantHide = false;
      let wantExit = false;

      if (p.trueRole === 'seeker') {
        if (this.hideSeekSim.phase === 'hiding') {
          this.hideSeekSim.setInput(p.playerId, {
            moveX: 0,
            moveZ: 0,
            cameraYaw: 0,
            jump: false,
            roll: false,
            grab: false,
          });
          continue;
        }

        // Look for any visible unhidden hider within flashlight + LOS
        let bestTarget: typeof p | null = null;
        let bestDist = Infinity;
        for (const h of this.hideSeekSim.players) {
          if (!h.alive || h.trueRole !== 'hider' || h.hiddenSpotId) continue;
          const d = Math.hypot(h.pos.x - p.pos.x, h.pos.z - p.pos.z);
          if (
            d <= p.flashlightRadius &&
            d < bestDist &&
            hasComplexLineOfSight(p.pos.x, p.pos.z, h.pos.x, h.pos.z, this.hideSeekSim.doors)
          ) {
            bestDist = d;
            bestTarget = h;
          }
        }

        if (bestTarget) {
          goalX = bestTarget.pos.x;
          goalZ = bestTarget.pos.z;
          if (bestDist <= 2.45 && p.captureCooldown <= 0) {
            wantCapture = true;
          }
        } else {
          const wp = COMPLEX_BOT_WAYPOINTS[nav.targetWpIdx % COMPLEX_BOT_WAYPOINTS.length];
          goalX = wp.x;
          goalZ = wp.z;
          if (Math.hypot(goalX - p.pos.x, goalZ - p.pos.z) < 2.4) {
            nav.targetWpIdx = (nav.targetWpIdx + 1 + Math.floor(Math.random() * 2)) % COMPLEX_BOT_WAYPOINTS.length;
          }
        }
      } else {
        // Hider Bot: enter hiding spot, leave before breath expires and relocate!
        if (p.hiddenSpotId) {
          if (p.hideRemainingSec < 3.5) {
            wantExit = true;
            nav.targetSpotId = undefined;
          }
          this.hideSeekSim.setInput(p.playerId, {
            moveX: 0,
            moveZ: 0,
            cameraYaw: 0,
            jump: false,
            roll: false,
            grab: false,
            exitHide: wantExit,
          });
          continue;
        }

        if (!nav.targetSpotId) {
          const freeSpots = this.hideSeekSim.hidingSpots.filter(
            (s) => !s.occupied && s.cooldownTimer <= 0,
          );
          if (freeSpots.length > 0) {
            const pick = freeSpots[(p.slotIndex * 3 + Math.floor(Math.random() * freeSpots.length)) % freeSpots.length];
            nav.targetSpotId = pick.id;
          }
        }

        const spotDef = COMPLEX_HIDING_SPOTS.find((s) => s.id === nav.targetSpotId);
        if (spotDef) {
          goalX = spotDef.pos.x;
          goalZ = spotDef.pos.z;
          const distToSpot = Math.hypot(goalX - p.pos.x, goalZ - p.pos.z);
          if (distToSpot <= 2.15) {
            wantHide = true;
          }
        } else {
          const wp = COMPLEX_BOT_WAYPOINTS[nav.targetWpIdx % COMPLEX_BOT_WAYPOINTS.length];
          goalX = wp.x;
          goalZ = wp.z;
        }
      }

      if (nav.stuckTimer > 0.8) {
        nav.targetWpIdx = Math.floor(Math.random() * COMPLEX_BOT_WAYPOINTS.length);
        nav.stuckTimer = 0;
        nav.wanderTimer = 1.3;
      }
      if (nav.wanderTimer > 0) {
        nav.wanderTimer -= dt;
        const wp = COMPLEX_BOT_WAYPOINTS[nav.targetWpIdx % COMPLEX_BOT_WAYPOINTS.length];
        goalX = wp.x;
        goalZ = wp.z;
      }

      const dx = goalX - p.pos.x;
      const dz = goalZ - p.pos.z;
      const dist = Math.hypot(dx, dz);

      this.hideSeekSim.setInput(p.playerId, {
        moveX: dist > 0.5 ? (dx / dist) * 0.9 : 0,
        moveZ: dist > 0.5 ? (dz / dist) * 0.9 : 0,
        cameraYaw: 0,
        jump: false,
        roll: false,
        grab: false,
        capture: wantCapture,
        hide: wantHide,
        exitHide: wantExit,
      });
    }
  }

  private driveInfectionBots(dt: number): void {
    if (!this.infectionSim || this.infectionSim.status !== 'playing') return;

    const activeObjs = this.infectionSim.objectives.filter((o) => o.active && !o.completed);
    const exitDev = LAB_DEVICES.find((d) => d.kind === 'exit');

    for (const p of this.infectionSim.players) {
      if (p.playerId === this.localPlayerId) continue;
      if (!p.alive) {
        this.infectionSim.setInput(p.playerId, {
          moveX: 0,
          moveZ: 0,
          cameraYaw: 0,
          jump: false,
          roll: false,
          grab: false,
        });
        continue;
      }

      const nav = this.botNav.get(p.playerId) || {
        targetWpIdx: 0,
        stuckTimer: 0,
        lastX: p.pos.x,
        lastZ: p.pos.z,
        wanderTimer: 0,
      };
      this.botNav.set(p.playerId, nav);

      const moved = Math.hypot(p.pos.x - nav.lastX, p.pos.z - nav.lastZ);
      nav.lastX = p.pos.x;
      nav.lastZ = p.pos.z;
      if (moved < 0.03) {
        nav.stuckTimer += dt;
      } else {
        nav.stuckTimer = 0;
      }

      let goalX = 0;
      let goalZ = 0;
      let wantInfect = false;
      let wantInteract = false;

      if (p.trueRole === 'infected') {
        let bestTarget: typeof p | null = null;
        let bestDist = Infinity;
        for (const other of this.infectionSim.players) {
          if (!other.alive || other.trueRole !== 'survivor') continue;
          const d = Math.hypot(other.pos.x - p.pos.x, other.pos.z - p.pos.z);
          if (d < bestDist) {
            bestDist = d;
            bestTarget = other;
          }
        }
        if (bestTarget && (bestDist < 18 || nav.stuckTimer < 0.6)) {
          goalX = bestTarget.pos.x;
          goalZ = bestTarget.pos.z;
          if (bestDist <= 2.35 && p.infectCooldown <= 0) {
            wantInfect = true;
          }
        } else {
          const wp = LAB_BOT_WAYPOINTS[nav.targetWpIdx % LAB_BOT_WAYPOINTS.length];
          goalX = wp.x;
          goalZ = wp.z;
          if (Math.hypot(goalX - p.pos.x, goalZ - p.pos.z) < 2.2) {
            nav.targetWpIdx = (nav.targetWpIdx + 1) % LAB_BOT_WAYPOINTS.length;
          }
        }
      } else {
        const powerDev = this.infectionSim.blackoutActive
          ? LAB_DEVICES.find((d) => d.kind === 'generator')
          : null;
        if (this.infectionSim.exitUnlocked && exitDev) {
          goalX = exitDev.pos.x;
          goalZ = exitDev.pos.z;
          if (Math.hypot(goalX - p.pos.x, goalZ - p.pos.z) < 2.8) wantInteract = true;
        } else if (powerDev && Math.random() < 0.65) {
          goalX = powerDev.pos.x;
          goalZ = powerDev.pos.z;
          if (Math.hypot(goalX - p.pos.x, goalZ - p.pos.z) < 2.6) wantInteract = true;
        } else if (activeObjs.length > 0) {
          const obj = activeObjs[p.slotIndex % activeObjs.length];
          goalX = obj.pos.x;
          goalZ = obj.pos.z;
          if (Math.hypot(goalX - p.pos.x, goalZ - p.pos.z) < 2.6) wantInteract = true;
        } else {
          const wp = LAB_BOT_WAYPOINTS[nav.targetWpIdx % LAB_BOT_WAYPOINTS.length];
          goalX = wp.x;
          goalZ = wp.z;
        }
      }

      if (nav.stuckTimer > 0.75) {
        nav.targetWpIdx = Math.floor(Math.random() * LAB_BOT_WAYPOINTS.length);
        nav.stuckTimer = 0;
        nav.wanderTimer = 1.4;
      }
      if (nav.wanderTimer > 0) {
        nav.wanderTimer -= dt;
        const wp = LAB_BOT_WAYPOINTS[nav.targetWpIdx % LAB_BOT_WAYPOINTS.length];
        goalX = wp.x;
        goalZ = wp.z;
      }

      const dx = goalX - p.pos.x;
      const dz = goalZ - p.pos.z;
      const dist = Math.hypot(dx, dz);
      const speedMul = wantInteract ? 0.1 : 0.88;

      this.infectionSim.setInput(p.playerId, {
        moveX: dist > 0.6 ? (dx / dist) * speedMul : 0,
        moveZ: dist > 0.6 ? (dz / dist) * speedMul : 0,
        cameraYaw: 0,
        jump: false,
        roll: false,
        grab: false,
        infect: wantInfect,
        interact: wantInteract,
      });
    }
  }

  private driveSoloCPUInputs(elapsed: number): void {
    if (!this.localSim) return;
    const localP = this.localSim.players.find((p) => p.playerId === this.localPlayerId);
    const worldDef = resolveWorldDef(this.activeWorldId);
    const wps = worldDef.waypoints;

    for (const p of this.localSim.players) {
      if (p.playerId === this.localPlayerId) continue;

      if (!this.soloWithCPU) {
        this.localSim.setInput(p.playerId, {
          moveX: 0,
          moveZ: 0,
          cameraYaw: 0,
          jump: false,
          roll: false,
          grab: false,
        });
        continue;
      }

      if (p.teamId === 0 && localP) {
        const dx = localP.pos.x - p.pos.x;
        const dz = localP.pos.z - p.pos.z;
        const dist = Math.hypot(dx, dz);
        const shouldMove = dist > 2.2;
        const jumpNeeded = (!localP.grounded || localP.pos.y - p.pos.y > 0.35) && p.grounded && dist > 1.6;
        this.localSim.setInput(p.playerId, {
          moveX: shouldMove ? dx / Math.max(1, dist) : 0,
          moveZ: shouldMove ? dz / Math.max(1, dist) : 0,
          cameraYaw: 0,
          jump: jumpNeeded,
          roll: false,
          grab: false,
        });
      } else {
        let targetWp = wps[wps.length - 1];
        for (const wp of wps) {
          if (wp.z < p.pos.z - 2.2) {
            targetWp = wp;
            break;
          }
        }
        const laneOffset = (p.slotIndex === 0 ? -1.0 : 1.0) + Math.sin(elapsed * 1.1 + p.teamId) * 0.9;
        const tx = targetWp.x + laneOffset;
        const tz = targetWp.z;
        const dx = tx - p.pos.x;
        const dz = tz - p.pos.z;
        const dist = Math.max(0.01, Math.hypot(dx, dz));
        const jumpNeeded =
          (targetWp.y - p.pos.y > 0.45 && p.grounded) ||
          Math.sin(elapsed * 2.9 + p.teamId * 1.7 + p.slotIndex) > 0.88;

        this.localSim.setInput(p.playerId, {
          moveX: (dx / dist) * 0.88,
          moveZ: (dz / dist) * 0.88,
          cameraYaw: 0,
          jump: jumpNeeded,
          roll: false,
          grab: false,
        });
      }
    }
  }

  private buildWorldScene(worldId: WorldId): void {
    this.worldBuilder.dispose(this.scene);
    this.labBuilder.dispose(this.scene);
    this.complexBuilder.dispose(this.scene);
    this.circuitBuilder.dispose(this.scene);
    if (worldId === 'circuit') {
      this.hemiLight.intensity = 1.38;
      this.hemiLight.diffuse = Color3.FromHexString('#F0F9FF');
      this.hemiLight.groundColor = Color3.FromHexString('#4D7C0F');
      this.keyLight.intensity = 2.45;
      this.keyLight.diffuse = Color3.FromHexString('#FEF3C7');
      this.rimLight.intensity = 0.72;
      this.circuitBuilder.buildCircuitWorld(this.scene, this.quality, this.isSoftwareGl, this.shadowGen);
    } else if (worldId === 'complex') {
      this.hemiLight.intensity = 0.02;
      this.keyLight.intensity = 0;
      this.rimLight.intensity = 0;
      this.complexBuilder.buildComplexWorld(this.scene, this.quality, this.isSoftwareGl);
    } else if (worldId === 'lab') {
      this.hemiLight.intensity = 1.05;
      this.keyLight.intensity = 1.85;
      this.rimLight.intensity = 0.55;
      this.labBuilder.buildLabWorld(this.scene, this.quality, this.isSoftwareGl, this.shadowGen);
    } else {
      this.hemiLight.intensity = 1.15;
      this.keyLight.intensity = 2.2;
      this.rimLight.intensity = 0.55;
      const worldDef = resolveWorldDef(worldId);
      this.worldBuilder.buildWorld(this.scene, worldDef, this.quality, this.isSoftwareGl, this.shadowGen);
    }
  }

  private clearMatch(): void {
    soundEngine.stopCarEngine();
    for (const entry of this.characterRigs.values()) {
      entry.rig.dispose();
      entry.shadow.dispose();
    }
    this.characterRigs.clear();
    for (const entry of this.carRigs.values()) {
      entry.rig.dispose();
      entry.shadow.dispose();
    }
    this.carRigs.clear();
    this.botNav.clear();
    for (const p of this.particlePool) {
      p.active = false;
      p.mesh.isVisible = false;
    }
    this.latestServerSnap = null;
    this.localCarPred = null;
    this.pendingCarInputs = [];
    this.inputSeqCounter = 0;
    this.predErrX = 0;
    this.predErrY = 0;
    this.predErrZ = 0;
    this.predErrYaw = 0;
    this.localSim = null;
    this.infectionSim = null;
    this.hideSeekSim = null;
    this.carChaosSim = null;
    this.carBotIds = [];
    this.carCamUserYaw = 0;
    this.carCamUserPitch = 0;
    this.carCamUserYawSmooth = 0;
    this.carCamUserPitchSmooth = 0;
    this.carCamOrbitKeyDir = 0;
  }

  private handleEvents(snap: MatchSnapshot): void {
    for (const ev of snap.events) {
      if (ev.type === 'jump') {
        if (ev.playerId === this.localPlayerId) soundEngine.playJump();
        if (ev.pos) this.spawnBurst(ev.pos, '#FFFFFF', 5);
      } else if (ev.type === 'bounce') {
        soundEngine.playBounce();
        if (ev.pos) this.spawnBurst(ev.pos, '#FACC15', 10);
      } else if (ev.type === 'ko') {
        soundEngine.playKO();
        if (ev.pos) this.spawnBurst(ev.pos, '#EF4444', 10);
      } else if (ev.type === 'revive') {
        soundEngine.playRevive();
        if (ev.pos) this.spawnBurst(ev.pos, '#10B981', 12);
      } else if (ev.type === 'checkpoint') {
        soundEngine.playCheckpoint();
        if (ev.pos) this.spawnBurst(ev.pos, '#22C55E', 14);
      } else if (ev.type === 'hit') {
        soundEngine.playHit();
      } else if (ev.type === 'infect') {
        soundEngine.playInfect();
        if (ev.pos) this.spawnBurst(ev.pos, '#DC2626', 10);
      } else if (ev.type === 'knife') {
        soundEngine.playKnife();
        if (ev.pos) this.spawnBurst(ev.pos, '#EF4444', 14);
      } else if (ev.type === 'capture') {
        soundEngine.playCapture();
        if (ev.pos) this.spawnBurst(ev.pos, '#EF4444', 14);
      } else if (ev.type === 'hide_enter') {
        soundEngine.playHideEnter();
        if (ev.pos) this.spawnBurst(ev.pos, '#38BDF8', 8);
      } else if (ev.type === 'hide_exit') {
        soundEngine.playHideExit();
        if (ev.pos) this.spawnBurst(ev.pos, '#FACC15', 8);
      } else if (ev.type === 'hunt_start') {
        soundEngine.playHuntStart();
      } else if (ev.type === 'objective') {
        soundEngine.playObjective();
        if (ev.pos) this.spawnBurst(ev.pos, '#10B981', 14);
      } else if (ev.type === 'blackout') {
        soundEngine.playBlackout();
      } else if (ev.type === 'power_restored') {
        soundEngine.playPowerRestored();
        if (ev.pos) this.spawnBurst(ev.pos, '#FACC15', 12);
      } else if (ev.type === 'radar') {
        soundEngine.playRadar();
        if (ev.pos) this.spawnBurst(ev.pos, '#6366F1', 10);
      } else if (ev.type === 'door_lock') {
        soundEngine.playDoorLock();
        if (ev.pos) this.spawnBurst(ev.pos, '#F97316', 10);
      } else if (ev.type === 'escape') {
        soundEngine.playVictory();
        if (ev.pos) this.spawnBurst(ev.pos, '#10B981', 18);
      } else if (ev.type === 'car_box') {
        if (ev.playerId === this.localPlayerId) soundEngine.playCarBox();
        if (ev.pos) this.spawnBurst(ev.pos, '#FACC15', 10);
      } else if (ev.type === 'car_missile') {
        soundEngine.playCarMissile();
        if (ev.pos) this.spawnBurst(ev.pos, '#F97316', 8);
      } else if (ev.type === 'car_lightning_warn') {
        soundEngine.playCarLightning();
      } else if (ev.type === 'car_lightning_hit') {
        soundEngine.playCarLightning();
        if (ev.pos) this.spawnBurst(ev.pos, '#FACC15', 16);
      } else if (ev.type === 'car_turbo') {
        if (ev.playerId === this.localPlayerId) soundEngine.playCarTurbo();
        if (ev.pos) this.spawnBurst(ev.pos, '#38BDF8', 10);
      } else if (ev.type === 'car_shockwave') {
        soundEngine.playCarShockwave();
        if (ev.pos) this.spawnBurst(ev.pos, '#8B5CF6', 14);
      } else if (ev.type === 'car_repair') {
        if (ev.playerId === this.localPlayerId) soundEngine.playCarRepair();
        if (ev.pos) this.spawnBurst(ev.pos, '#22C55E', 12);
      } else if (ev.type === 'car_shield') {
        if (ev.playerId === this.localPlayerId) soundEngine.playCarShield();
        if (ev.pos) this.spawnBurst(ev.pos, '#06B6D4', 10);
      } else if (ev.type === 'car_shield_block') {
        soundEngine.playCarShieldBlock();
        if (ev.pos) this.spawnBurst(ev.pos, '#38BDF8', 14);
      } else if (ev.type === 'car_hit') {
        soundEngine.playHit();
        if (ev.pos) this.spawnBurst(ev.pos, '#EF4444', 10);
      } else if (ev.type === 'car_explode') {
        soundEngine.playCarExplode();
        if (ev.pos) {
          this.spawnBurst(ev.pos, '#EF4444', 18);
          this.spawnBurst(ev.pos, '#FACC15', 14);
        }
      } else if (ev.type === 'car_respawn') {
        if (ev.playerId === this.localPlayerId) soundEngine.playRevive();
        if (ev.pos) this.spawnBurst(ev.pos, '#38BDF8', 10);
      } else if (ev.type === 'car_jump') {
        if (ev.playerId === this.localPlayerId) soundEngine.playCarJump();
        if (ev.pos) this.spawnBurst(ev.pos, '#38BDF8', 8);
      } else if (ev.type === 'car_land') {
        if (ev.playerId === this.localPlayerId) soundEngine.playCarLand();
        if (ev.pos) this.spawnBurst(ev.pos, '#CBD5E1', 6);
      } else if (ev.type === 'car_collision') {
        if (ev.playerId === this.localPlayerId) soundEngine.playCarCollision();
        if (ev.pos) this.spawnBurst(ev.pos, '#FACC15', 7);
      } else if (ev.type === 'car_lap') {
        if (ev.playerId === this.localPlayerId) soundEngine.playCarLap();
      } else if (ev.type === 'finish') {
        const localPl = snap.players.find((p) => p.playerId === this.localPlayerId);
        if (snap.carChaos) {
          if (ev.playerId === this.localPlayerId) {
            if (localPl?.carRank === 1) soundEngine.playVictory();
            else soundEngine.playCheckpoint();
          }
        } else {
          if (localPl && ev.teamId === localPl.teamId) soundEngine.playVictory();
          else soundEngine.playDefeat();
        }
        if (ev.pos) {
          this.spawnBurst(ev.pos, '#FACC15', 16);
          this.spawnBurst(ev.pos, '#06B6D4', 12);
        }
      }
    }
  }

  private updateCameraProjection(): void {
    const w = Math.max(1, this.canvas.clientWidth || window.innerWidth);
    const h = Math.max(1, this.canvas.clientHeight || window.innerHeight);
    const aspect = w / h;
    if (this.isHideSeekActive()) {
      this.camera.fov = aspect < 0.85 ? 0.88 : aspect < 1.2 ? 0.78 : 0.72;
    } else {
      this.camera.fov = aspect < 0.85 ? 1.08 : aspect < 1.2 ? 0.96 : 0.86;
    }
  }

  private handleResize = (): void => {
    if (this.disposed) return;
    this.engine.resize();
    this.updateCameraProjection();
  };

  private startLoop(): void {
    const stepFrame = () => {
      if (this.disposed) return;
      const now = performance.now();
      const rawDtMs = now - this.lastTime;

      // Adaptive 30 FPS fallback cap for slower Android hardware GPUs
      if (!this.isSoftwareGl && this.adaptive30FpsCap && now - this.lastRenderTime < 31.5) {
        return;
      }

      const dt = Math.min(Math.max(rawDtMs / 1000, 0.005), 0.05);
      this.lastTime = now;
      this.lastRenderTime = now;
      this.elapsed += dt;

      if (!this.isSoftwareGl && rawDtMs > 0 && rawDtMs < 150) {
        this.avgFrameMs = this.avgFrameMs * 0.94 + rawDtMs * 0.06;
        this.adaptiveCooldown = Math.max(0, this.adaptiveCooldown - dt);
        if (this.adaptiveCooldown <= 0) {
          if (this.avgFrameMs > 26 && !this.adaptive30FpsCap) {
            if (this.adaptiveScalePenalty < 1) {
              this.adaptiveScalePenalty = 1;
              const baseDpr = Math.min(window.devicePixelRatio || 1, getMaxDprForQuality(this.quality));
              this.engine.setHardwareScalingLevel(1 / Math.max(0.75, baseDpr * 0.78));
            } else {
              this.adaptive30FpsCap = true;
            }
            this.adaptiveCooldown = 3.0;
          } else if (this.avgFrameMs < 18 && this.adaptive30FpsCap) {
            this.adaptive30FpsCap = false;
            this.adaptiveCooldown = 3.0;
          }
        }
      }

      if (this.carCamOrbitKeyDir !== 0 && this.isCarChaosActive()) {
        this.carCamUserYaw += this.carCamOrbitKeyDir * 1.95 * dt;
      }

      this.updateParticles(dt);

      let snap: MatchSnapshot | null = null;
      if (this.carChaosSim) {
        this.carChaosSim.setInput(this.localPlayerId, this.input);
        const preSnap = this.carChaosSim.getSnapshot(this.localPlayerId);
        driveCarChaosBots(this.carChaosSim, this.carBotIds, preSnap);
        snap = this.carChaosSim.step(dt);
        this.handleEvents(snap);
        if (snap.status === 'finished' && !this.finishedEmitted) {
          this.finishedEmitted = true;
          const localPl = snap.players.find((p) => p.playerId === this.localPlayerId);
          soundEngine[(localPl?.carRank ?? 9) === 1 ? 'playVictory' : 'playDefeat']();
          this.callbacks.onLocalFinish?.(snap);
        }
      } else if (this.hideSeekSim) {
        this.hideSeekSim.setInput(this.localPlayerId, this.input);
        this.driveHideSeekBots(dt);
        this.hideSeekSim.step(dt);
        snap = this.hideSeekSim.getSnapshotForPlayer(this.localPlayerId);
        this.handleEvents(snap);
        if (snap.status === 'finished' && !this.finishedEmitted) {
          this.finishedEmitted = true;
          const localPl = snap.players.find((p) => p.playerId === this.localPlayerId);
          const won =
            (snap.hideSeek?.winnerFaction === 'seeker' && localPl?.hsRole === 'seeker') ||
            (snap.hideSeek?.winnerFaction === 'hiders' && localPl?.hsRole === 'hider');
          soundEngine[won ? 'playVictory' : 'playDefeat']();
          this.callbacks.onLocalFinish?.(snap);
        }
      } else if (this.infectionSim) {
        this.infectionSim.setInput(this.localPlayerId, this.input);
        this.driveInfectionBots(dt);
        this.infectionSim.step(dt);
        snap = this.infectionSim.getSnapshotForPlayer(this.localPlayerId);
        this.handleEvents(snap);
        if (snap.status === 'finished' && !this.finishedEmitted) {
          this.finishedEmitted = true;
          const localPl = snap.players.find((p) => p.playerId === this.localPlayerId);
          const won =
            (snap.infection?.winnerFaction === 'survivors' && localPl?.role === 'survivor') ||
            (snap.infection?.winnerFaction === 'infected' && localPl?.role === 'infected');
          soundEngine[won ? 'playVictory' : 'playDefeat']();
          this.callbacks.onLocalFinish?.(snap);
        }
      } else if (this.localSim) {
        this.localSim.setInput(this.localPlayerId, this.input);
        this.driveSoloCPUInputs(this.elapsed);
        snap = this.localSim.step(dt);
        this.handleEvents(snap);
        if (snap.status === 'finished' && !this.finishedEmitted) {
          this.finishedEmitted = true;
          this.callbacks.onLocalFinish?.(snap);
        }
      } else if (this.latestServerSnap) {
        snap = this.latestServerSnap;
        const useItemEdge = Boolean(this.input.useItem) && !this.prevSentUseItem;
        this.prevSentUseItem = Boolean(this.input.useItem);
        this.inputSendAcc += dt;

        // Client-side CarChaos physics prediction for responsive zero-lag steering/gas
        if (snap.carChaos && snap.status === 'playing' && this.localCarPred) {
          const localP = snap.players.find((p) => p.playerId === this.localPlayerId);
          if (localP && (localP.carDestroyedTimer ?? 0) <= 0) {
            const predSeq = this.inputSeqCounter + 1;
            const inputSnap: PlayerInput = { ...this.input, seq: predSeq };
            stepCarPhysicsKinematics(this.localCarPred, inputSnap, dt, Boolean(localP.finished));
            this.pendingCarInputs.push({ seq: predSeq, input: inputSnap, dt });
            if (this.pendingCarInputs.length > 45) {
              this.pendingCarInputs.shift();
            }
            const errBlend = Math.exp(-12 * dt);
            this.predErrX *= errBlend;
            this.predErrY *= errBlend;
            this.predErrZ *= errBlend;
            this.predErrYaw *= errBlend;
          }
        }

        if (this.onSendInput && (this.inputSendAcc >= 1 / 30 || useItemEdge)) {
          this.inputSendAcc = 0;
          this.inputSeqCounter += 1;
          this.onSendInput({ ...this.input, seq: this.inputSeqCounter });
        }
      }

      if (snap) {
        this.syncSceneToSnapshot(snap, this.elapsed, dt);
        this.hudThrottle += dt;
        if (this.hudThrottle >= 0.08) {
          this.hudThrottle = 0;
          if (!this.carChaosSim && snap.carChaos && this.localCarPred && snap.status === 'playing') {
            const pred = this.localCarPred;
            const hudSnap: MatchSnapshot = {
              ...snap,
              players: snap.players.map((pl) =>
                pl.playerId === this.localPlayerId
                  ? {
                      ...pl,
                      pos: {
                        x: pred.pos.x + this.predErrX,
                        y: pred.pos.y + this.predErrY,
                        z: pred.pos.z + this.predErrZ,
                      },
                      yaw: pred.yaw + this.predErrYaw,
                      carSpeed: Number(pred.speed.toFixed(2)),
                      carGear: pred.gear ?? 1,
                      carSteer: Number(pred.steerAngle.toFixed(3)),
                      carDrifting: pred.drifting,
                    }
                  : pl,
              ),
            };
            this.callbacks.onHudUpdate?.(hudSnap, this.localPlayerId);
          } else {
            this.callbacks.onHudUpdate?.(snap, this.localPlayerId);
          }
        }
      }

      this.scene.render();
    };

    if (this.isSoftwareGl) {
      const tickSoft = () => {
        if (this.disposed) return;
        stepFrame();
        this.softTimerId = window.setTimeout(tickSoft, 48);
      };
      this.softTimerId = window.setTimeout(tickSoft, 16);
    } else {
      this.engine.runRenderLoop(stepFrame);
    }
  }

  private syncSceneToSnapshot(snap: MatchSnapshot, elapsed: number, dt: number): void {
    const isCarChaos = Boolean(snap.carChaos) || snap.worldId === 'circuit';
    const isHideSeek = !isCarChaos && (Boolean(snap.hideSeek) || snap.worldId === 'complex');
    const isInfection = !isCarChaos && (Boolean(snap.infection) || snap.worldId === 'lab');
    const isTopDownMode = isHideSeek || isInfection;

    const localPlayer: PlayerSimState | undefined =
      snap.players.find((p) => p.playerId === this.localPlayerId) || snap.players[0];

    if (isCarChaos) {
      this.circuitBuilder.updateDynamicCircuitState(snap.carChaos, elapsed, snap.countdownSec);

      const visibleIds = new Set(snap.players.map((p) => p.playerId));
      for (const [id, entry] of this.carRigs.entries()) {
        if (!visibleIds.has(id)) {
          entry.rig.root.setEnabled(false);
          entry.shadow.isVisible = false;
        }
      }

      for (const p of snap.players) {
        const cfg = normalizeCarConfig(p.carConfig || DEFAULT_CAR_CONFIG);
        const cfgKey = `${cfg.modelId}_${cfg.bodyColor}_${cfg.paintFinish}_${cfg.wheelId}_${cfg.rimColor}_${cfg.spoilerId}_${cfg.decalId}_${cfg.trailId}_${p.skin?.characterId || 'fox'}_${p.skin?.bodyColor || ''}`;
        let entry = this.carRigs.get(p.playerId);
        if (entry && entry.configKey !== cfgKey) {
          entry.rig.dispose();
          entry.shadow.dispose();
          this.carRigs.delete(p.playerId);
          entry = undefined;
        }
        if (!entry) {
          const rig = buildBabylonCarRig(this.scene, cfg, p.skin, this.shadowGen, p.playerId, {
            disableOutlines: this.quality !== 'high',
            lowDetail: this.quality === 'low',
          });
          rig.root.position.set(p.pos.x, p.pos.y, p.pos.z);
          rig.root.rotation.y = p.yaw;
          const shadow = MeshBuilder.CreateDisc(
            `carshadow_${p.playerId}`,
            { radius: 1.5, tessellation: 12 },
            this.scene,
          );
          shadow.scaling.z = 1.45;
          shadow.rotation.x = Math.PI / 2;
          shadow.material = this.contactShadowMat;
          entry = { rig, shadow, configKey: cfgKey };
          this.carRigs.set(p.playerId, entry);
        }

        const usePred =
          !this.carChaosSim &&
          p.playerId === this.localPlayerId &&
          snap.status === 'playing' &&
          (p.carDestroyedTimer ?? 0) <= 0 &&
          this.localCarPred !== null;

        const targetX = usePred ? this.localCarPred!.pos.x + this.predErrX : p.pos.x;
        const targetY = usePred ? this.localCarPred!.pos.y + this.predErrY : p.pos.y;
        const targetZ = usePred ? this.localCarPred!.pos.z + this.predErrZ : p.pos.z;
        const targetYaw = usePred ? this.localCarPred!.yaw + this.predErrYaw : p.yaw;

        entry.rig.root.setEnabled(true);
        const alpha = this.carChaosSim || usePred ? 1 : Math.min(1, dt * 18);
        entry.rig.root.position.x += (targetX - entry.rig.root.position.x) * alpha;
        entry.rig.root.position.y += (targetY - entry.rig.root.position.y) * alpha;
        entry.rig.root.position.z += (targetZ - entry.rig.root.position.z) * alpha;

        let dyaw = targetYaw - entry.rig.root.rotation.y;
        while (dyaw > Math.PI) dyaw -= Math.PI * 2;
        while (dyaw < -Math.PI) dyaw += Math.PI * 2;
        entry.rig.root.rotation.y += dyaw * (this.carChaosSim || usePred ? 1 : Math.min(1, dt * 16));

        const isGrounded = usePred ? this.localCarPred!.grounded : p.grounded;
        const wasAirborne = !entry.shadow.isVisible;
        if (wasAirborne && isGrounded) {
          entry.rig.suspDip = -0.065;
        }

        entry.shadow.position.set(
          entry.rig.root.position.x,
          entry.rig.root.position.y + 0.06,
          entry.rig.root.position.z,
        );
        entry.shadow.rotation.y = entry.rig.root.rotation.y;
        entry.shadow.isVisible = isGrounded;

        entry.rig.updateState({
          speed: usePred ? this.localCarPred!.speed : p.carSpeed ?? 0,
          steer: usePred ? this.localCarPred!.steerAngle : p.carSteer ?? 0,
          drifting: usePred ? this.localCarPred!.drifting : Boolean(p.carDrifting),
          turboTimer: p.carTurboTimer ?? 0,
          shieldTimer: p.carShieldTimer ?? 0,
          hitTimer: p.carHitTimer ?? 0,
          repairTimer: p.carRepairTimer ?? 0,
          destroyedTimer: p.carDestroyedTimer ?? 0,
          invulnTimer: p.carInvulnTimer ?? 0,
          time: elapsed,
          dt,
          pitch: usePred ? this.localCarPred!.pitch : p.carPitch,
          roll: usePred ? this.localCarPred!.roll : p.carRoll,
          suspOffset: usePred ? this.localCarPred!.suspPos : p.carSuspOffset,
          slipRatio: usePred ? this.localCarPred!.slipRatio : p.carSlipRatio,
        });
      }

      if (localPlayer) {
        const focusEntry = this.carRigs.get(localPlayer.playerId);
        const lpPos = focusEntry ? focusEntry.rig.root.position : localPlayer.pos;
        const targetCarYaw = focusEntry ? focusEntry.rig.root.rotation.y : localPlayer.yaw;

        let cyDiff = targetCarYaw - this.carCamYawSmooth;
        while (cyDiff > Math.PI) cyDiff -= Math.PI * 2;
        while (cyDiff < -Math.PI) cyDiff += Math.PI * 2;
        this.carCamYawSmooth += cyDiff * Math.min(1, dt * 7.5);

        let uyDiff = this.carCamUserYaw - this.carCamUserYawSmooth;
        while (uyDiff > Math.PI) uyDiff -= Math.PI * 2;
        while (uyDiff < -Math.PI) uyDiff += Math.PI * 2;
        this.carCamUserYawSmooth += uyDiff * Math.min(1, dt * 16);
        this.carCamUserPitchSmooth = damp(
          this.carCamUserPitchSmooth,
          Math.max(-0.22, Math.min(0.45, this.carCamUserPitch)),
          14,
          dt,
        );

        const aspect =
          Math.max(1, this.canvas.clientWidth || window.innerWidth) /
          Math.max(1, this.canvas.clientHeight || window.innerHeight);
        const baseFov = aspect < 0.85 ? 1.12 : aspect < 1.2 ? 0.98 : 0.88;
        const targetFov = (localPlayer.carTurboTimer ?? 0) > 0 ? baseFov + 0.14 : baseFov;
        this.camera.fov = damp(this.camera.fov, targetFov, 7, dt);

        const camYaw = this.carCamYawSmooth + this.carCamUserYawSmooth;
        const baseDist = aspect < 0.85 ? 9.4 : 8.2;
        const baseHeight = aspect < 0.85 ? 4.3 : 3.6;
        const camDist = baseDist * Math.cos(this.carCamUserPitchSmooth * 0.65);
        const camHeight = baseHeight + Math.sin(this.carCamUserPitchSmooth) * 3.8;
        const camFwdX = Math.sin(camYaw);
        const camFwdZ = Math.cos(camYaw);
        const carFwdX = Math.sin(this.carCamYawSmooth);
        const carFwdZ = Math.cos(this.carCamYawSmooth);
        const shake = (localPlayer.carHitTimer ?? 0) > 0 ? Math.sin(elapsed * 55) * 0.28 : 0;

        const desiredX = lpPos.x - camFwdX * camDist + shake;
        const desiredY = lpPos.y + camHeight + shake * 0.5;
        const desiredZ = lpPos.z - camFwdZ * camDist;

        this.cameraPosSmooth.x = damp(this.cameraPosSmooth.x, desiredX, 12, dt);
        this.cameraPosSmooth.y = damp(this.cameraPosSmooth.y, desiredY, 10, dt);
        this.cameraPosSmooth.z = damp(this.cameraPosSmooth.z, desiredZ, 12, dt);

        const orbitFocusBlend = Math.min(
          1,
          Math.abs(Math.sin(this.carCamUserYawSmooth * 0.5)) * 1.45,
        );
        const lookAhead = 3.8 * (1 - orbitFocusBlend);
        const lookX = lpPos.x + carFwdX * lookAhead;
        const lookY = lpPos.y + 1.2 - orbitFocusBlend * 0.2;
        const lookZ = lpPos.z + carFwdZ * lookAhead;

        this.cameraLookSmooth.x = damp(this.cameraLookSmooth.x, lookX, 14, dt);
        this.cameraLookSmooth.y = damp(this.cameraLookSmooth.y, lookY, 14, dt);
        this.cameraLookSmooth.z = damp(this.cameraLookSmooth.z, lookZ, 14, dt);

        this.camera.position.copyFrom(this.cameraPosSmooth);
        this.camera.upVector.set(0, 1, 0);
        this.camera.setTarget(this.cameraLookSmooth);
        this.keyLight.position.set(lpPos.x + 22, lpPos.y + 38, lpPos.z + 22);

        if (snap.status === 'finished') {
          soundEngine.stopCarEngine();
          soundEngine.startPodiumMusic();
        } else if (snap.status === 'playing') {
          const usePred =
            !this.carChaosSim &&
            (localPlayer.carDestroyedTimer ?? 0) <= 0 &&
            this.localCarPred !== null;
          const speed = usePred ? this.localCarPred!.speed : localPlayer.carSpeed ?? 0;
          const isDrifting = usePred ? this.localCarPred!.drifting : Boolean(localPlayer.carDrifting);
          const braking =
            (speed > 4 && this.input.moveZ > 0.15) ||
            (speed < -4 && this.input.moveZ < -0.15) ||
            isDrifting;
          const gear = usePred ? (this.localCarPred!.gear ?? 1) : (localPlayer.carGear ?? 1);
          soundEngine.updateCarEngine(
            speed,
            -this.input.moveZ,
            (localPlayer.carTurboTimer ?? 0) > 0,
            braking,
            (localPlayer.carDestroyedTimer ?? 0) > 0,
            isDrifting,
            gear,
          );
        } else {
          soundEngine.updateCarEngine(
            0,
            this.input.moveZ < -0.15 ? 0.35 : 0,
            false,
            false,
            false,
          );
        }
      }
      return;
    }

    let focusPlayer: PlayerSimState | undefined = localPlayer;
    if (localPlayer && isHideSeek && localPlayer.alive === false) {
      const aliveCandidates = snap.players.filter((pl) => pl.alive !== false);
      if (aliveCandidates.length > 0) {
        focusPlayer = aliveCandidates[this.spectateIndex % aliveCandidates.length];
      }
    } else if (localPlayer && isInfection && localPlayer.alive === false) {
      focusPlayer = snap.players.find((pl) => pl.alive !== false) || localPlayer;
    }

    if (isHideSeek) {
      const focusRig = focusPlayer ? this.characterRigs.get(focusPlayer.playerId) : undefined;
      this.complexBuilder.updateComplexDynamicState(
        snap.hideSeek,
        localPlayer,
        focusPlayer,
        focusRig?.rig.root.position,
        dt,
        this.hemiLight,
        this.keyLight,
        this.rimLight,
        this.scene,
      );
    } else if (isInfection) {
      this.labBuilder.updateLabDynamicState(
        snap.infection,
        elapsed,
        dt,
        this.hemiLight,
        this.keyLight,
        this.scene,
      );
    } else {
      this.worldBuilder.updateDynamicObstacles(
        snap.dynamicObstacles,
        elapsed,
        dt,
        localPlayer?.teamId ?? 0,
      );
      this.worldBuilder.updateRopes(this.scene, snap.teams);
    }

    const visibleIds = new Set(snap.players.map((p) => p.playerId));
    for (const [id, entry] of this.characterRigs.entries()) {
      if (!visibleIds.has(id)) {
        entry.rig.setHidden?.(true);
        entry.shadow.isVisible = false;
      }
    }

    for (const p of snap.players) {
      let entry = this.characterRigs.get(p.playerId);
      const teamMeta = TEAM_META[p.teamId % TEAM_META.length];
      if (!entry) {
        const rig = buildBabylonAnimalRig(
          this.scene,
          p.skin,
          teamMeta.color,
          this.shadowGen,
          p.playerId,
          !isTopDownMode,
          isHideSeek,
        );
        const shadow = MeshBuilder.CreateDisc(
          `cshadow_${p.playerId}`,
          { radius: 0.62, tessellation: 14 },
          this.scene,
        );
        shadow.rotation.x = Math.PI / 2;
        shadow.material = this.contactShadowMat;
        entry = { rig, shadow };
        this.characterRigs.set(p.playerId, entry);
      }

      const isConcealed = Boolean(p.hiddenSpotId);
      entry.rig.setHidden?.(isConcealed);

      const alpha = this.localSim || this.infectionSim || this.hideSeekSim ? 1 : Math.min(1, dt * 16);
      entry.rig.root.position.x += (p.pos.x - entry.rig.root.position.x) * alpha;
      entry.rig.root.position.y += (p.pos.y - entry.rig.root.position.y) * alpha;
      entry.rig.root.position.z += (p.pos.z - entry.rig.root.position.z) * alpha;

      let dyaw = p.yaw - entry.rig.root.rotation.y;
      while (dyaw > Math.PI) dyaw -= Math.PI * 2;
      while (dyaw < -Math.PI) dyaw += Math.PI * 2;
      entry.rig.root.rotation.y += dyaw * Math.min(1, dt * 14);

      if (isHideSeek) {
        const isSeeker = p.hsRole === 'seeker';
        entry.rig.teamRing.isVisible = isSeeker && p.alive !== false;
        entry.rig.infectedMarker.isVisible = isSeeker && p.alive !== false;
      } else {
        entry.rig.teamRing.isVisible = !isInfection;
        entry.rig.infectedMarker.isVisible =
          isInfection && p.role === 'infected' && p.alive !== false && p.playerId !== this.localPlayerId;
      }

      entry.shadow.position.set(
        entry.rig.root.position.x,
        entry.rig.root.position.y + 0.03,
        entry.rig.root.position.z,
      );
      entry.shadow.isVisible = p.grounded && !isConcealed;

      const team = snap.teams.find((t) => t.teamId === p.teamId);
      updateBabylonAnimalPose(entry.rig, p.animState, elapsed, dt, team?.ropeTension ?? 0);
    }

    if (localPlayer && focusPlayer) {
      if (
        localPlayer.alive !== false &&
        !localPlayer.hiddenSpotId &&
        localPlayer.grounded &&
        (localPlayer.animState === 'run' ||
          localPlayer.animState === 'walk' ||
          localPlayer.animState === 'drag')
      ) {
        this.stepSoundAcc += dt;
        if (this.stepSoundAcc > (localPlayer.animState === 'run' ? 0.24 : 0.36)) {
          this.stepSoundAcc = 0;
          soundEngine.playStep(localPlayer.onIce);
        }
      }

      const focusEntry = this.characterRigs.get(focusPlayer.playerId);
      const lpPos = focusEntry ? focusEntry.rig.root.position : focusPlayer.pos;

      const aspect =
        Math.max(1, this.canvas.clientWidth || window.innerWidth) /
        Math.max(1, this.canvas.clientHeight || window.innerHeight);

      if (isHideSeek) {
        // Strict fixed 90-degree vertical Top-Down camera (no tilt, no perspective skew, North = -Z)
        const camHeight = aspect < 0.85 ? 18.5 : 15.8;
        this.cameraLookSmooth.x = damp(this.cameraLookSmooth.x, lpPos.x, 12, dt);
        this.cameraLookSmooth.y = 0.5;
        this.cameraLookSmooth.z = damp(this.cameraLookSmooth.z, lpPos.z, 12, dt);

        this.cameraPosSmooth.set(this.cameraLookSmooth.x, camHeight, this.cameraLookSmooth.z);
        this.camera.position.copyFrom(this.cameraPosSmooth);
        this.camera.upVector.set(0, 0, -1);
        this.camera.setTarget(this.cameraLookSmooth);
        return;
      }

      let targetX = lpPos.x;
      const targetY = lpPos.y + (isTopDownMode ? 1.05 : 1.3);
      let targetZ = lpPos.z;

      if (!isTopDownMode) {
        const partner = snap.players.find(
          (p) => p.teamId === localPlayer.teamId && p.playerId !== localPlayer.playerId,
        );
        if (partner) {
          const partnerEntry = this.characterRigs.get(partner.playerId);
          const pPos = partnerEntry ? partnerEntry.rig.root.position : partner.pos;
          const dist = Math.hypot(pPos.x - lpPos.x, pPos.z - lpPos.z);
          if (dist < 14) {
            targetX = lpPos.x * 0.72 + pPos.x * 0.28;
            targetZ = lpPos.z * 0.72 + pPos.z * 0.28;
          }
        }
      }

      const pitch = isTopDownMode
        ? Math.max(0.75, Math.min(1.24, this.cameraPitch))
        : Math.max(0.14, Math.min(0.95, this.cameraPitch));
      const camDist = isTopDownMode
        ? aspect < 0.9
          ? 16.5
          : 14.2
        : aspect < 0.9
          ? 10.6
          : 9.2;

      const horiz = Math.cos(pitch) * camDist;
      const vert = Math.sin(pitch) * camDist;
      const desiredX = targetX + Math.sin(this.input.cameraYaw) * horiz;
      const desiredY = targetY + vert + (isTopDownMode ? 1.8 : 1.15);
      const desiredZ = targetZ + Math.cos(this.input.cameraYaw) * horiz;

      this.cameraPosSmooth.x = damp(this.cameraPosSmooth.x, desiredX, 9, dt);
      this.cameraPosSmooth.y = damp(this.cameraPosSmooth.y, desiredY, 9, dt);
      this.cameraPosSmooth.z = damp(this.cameraPosSmooth.z, desiredZ, 9, dt);

      this.cameraLookSmooth.x = damp(this.cameraLookSmooth.x, targetX, 12, dt);
      this.cameraLookSmooth.y = damp(this.cameraLookSmooth.y, targetY, 12, dt);
      this.cameraLookSmooth.z = damp(this.cameraLookSmooth.z, targetZ, 12, dt);

      this.camera.position.copyFrom(this.cameraPosSmooth);
      this.camera.upVector.set(0, 1, 0);
      this.camera.setTarget(this.cameraLookSmooth);

      this.keyLight.position.set(lpPos.x + 14, lpPos.y + 28, lpPos.z + 14);
    }
  }

  public dispose(): void {
    this.disposed = true;
    clearTimeout(this.softTimerId);
    this.engine.stopRenderLoop();
    window.removeEventListener('resize', this.handleResize);
    soundEngine.stopCarEngine();
    this.clearMatch();
    for (const p of this.particlePool) {
      if (!p.mesh.isDisposed()) p.mesh.dispose();
    }
    this.particlePool = [];
    for (const m of this.particleMats.values()) m.dispose();
    this.particleMats.clear();
    this.worldBuilder.dispose(this.scene);
    this.labBuilder.dispose(this.scene);
    this.complexBuilder.dispose(this.scene);
    this.circuitBuilder.dispose(this.scene);
    this.contactShadowMat.dispose();
    this.shadowGen?.dispose();
    this.scene.dispose();
    this.engine.dispose();
    if (this.canvas.parentElement === this.container) {
      this.container.removeChild(this.canvas);
    }
  }
}

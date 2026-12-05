import {
  Color3,
  DynamicTexture,
  Mesh,
  MeshBuilder,
  PBRMaterial,
  Scene,
  ShadowGenerator,
  StandardMaterial,
  TransformNode,
  Vector3,
} from '@babylonjs/core';
import {
  CAR_TRAILS,
  CarConfig,
  CarDecalId,
  CarModelId,
  CarPaintFinish,
  CarSpoilerId,
  CarWheelId,
  CharacterSkin,
  DEFAULT_CAR_CONFIG,
  DEFAULT_SKIN,
  normalizeCarConfig,
} from '../shared/types.ts';
import {
  BabylonAnimalRig,
  buildBabylonAnimalRig,
  updateBabylonAnimalPose,
} from './babylonAnimalCharacter.ts';

export interface BuildCarRigOptions {
  disableOutlines?: boolean;
  lowDetail?: boolean;
}

export interface BabylonCarRig {
  root: TransformNode;
  bodyPivot: TransformNode;
  modelHolder: TransformNode;
  extrasHolder: TransformNode;
  wheelHolder: TransformNode;
  driverRig: BabylonAnimalRig | null;
  steeringWheel: TransformNode | null;
  policeLights: { red: Mesh; blue: Mesh } | null;
  wheelSpins: { node: TransformNode; isFront: boolean; radius: number }[];
  wheelSteers: TransformNode[];
  shieldBubble: Mesh;
  repairGroup: TransformNode;
  boostFlames: Mesh[];
  trailOrbs: { mesh: Mesh; phase: number }[];
  paintEffectOrbs: { mesh: Mesh; basePos: Vector3; phase: number }[];
  meshes: Mesh[];
  mats: (PBRMaterial | StandardMaterial)[];
  textures: DynamicTexture[];
  config: CarConfig;
  driverSkin: CharacterSkin;
  trailColor: string;
  wheelPhase: number;
  prevSpeed: number;
  suspDip: number;
  disposed: boolean;
  updateState: (params: {
    speed: number;
    steer: number;
    drifting: boolean;
    turboTimer: number;
    shieldTimer: number;
    hitTimer: number;
    repairTimer: number;
    destroyedTimer: number;
    invulnTimer: number;
    time: number;
    dt: number;
    pitch?: number;
    roll?: number;
    suspOffset?: number;
    slipRatio?: number;
  }) => void;
  dispose: () => void;
}

interface ModelMetrics {
  bodyWidth: number;
  bodyLength: number;
  wheelBaseFrontZ: number;
  wheelBaseRearZ: number;
  trackHalfX: number;
  wheelRadius: number;
  wheelWidth: number;
  hoodY: number;
  hoodZ: number;
  hoodPitch: number;
  hoodSize: number;
  rearDecalY: number;
  rearDecalZ: number;
  rearDecalSize: number;
  doorX: number;
  doorY: number;
  doorZ: number;
  seatY: number;
  seatZ: number;
  driverScale: number;
  wheelCenterY: number;
  wheelCenterZ: number;
  spoilerY: number;
  spoilerZ: number;
  exhaustY: number;
  exhaustZ: number;
  exhaustSpreadX: number;
}

const MODEL_METRICS: Record<CarModelId, ModelMetrics> = {
  race: {
    bodyWidth: 1.08,
    bodyLength: 3.16,
    wheelBaseFrontZ: 1.06,
    wheelBaseRearZ: -1.04,
    trackHalfX: 0.85,
    wheelRadius: 0.34,
    wheelWidth: 0.3,
    hoodY: 0.44,
    hoodZ: 0.86,
    hoodPitch: 0.08,
    hoodSize: 0.44,
    rearDecalY: 0.68,
    rearDecalZ: -0.9,
    rearDecalSize: 0.42,
    doorX: 0.56,
    doorY: 0.37,
    doorZ: -0.18,
    seatY: 0.3,
    seatZ: -0.18,
    driverScale: 0.48,
    wheelCenterY: 0.6,
    wheelCenterZ: 0.28,
    spoilerY: 0.64,
    spoilerZ: -1.34,
    exhaustY: 0.28,
    exhaustZ: -1.55,
    exhaustSpreadX: 0.18,
  },
  race_future: {
    bodyWidth: 1.4,
    bodyLength: 3.1,
    wheelBaseFrontZ: 0.98,
    wheelBaseRearZ: -0.98,
    trackHalfX: 0.79,
    wheelRadius: 0.33,
    wheelWidth: 0.28,
    hoodY: 0.5,
    hoodZ: 0.78,
    hoodPitch: 0.12,
    hoodSize: 0.66,
    rearDecalY: 0.63,
    rearDecalZ: -0.96,
    rearDecalSize: 0.56,
    doorX: 0.72,
    doorY: 0.41,
    doorZ: -0.05,
    seatY: 0.3,
    seatZ: -0.14,
    driverScale: 0.49,
    wheelCenterY: 0.6,
    wheelCenterZ: 0.34,
    spoilerY: 0.66,
    spoilerZ: -1.28,
    exhaustY: 0.31,
    exhaustZ: -1.54,
    exhaustSpreadX: 0.28,
  },
  sedan_sports: {
    bodyWidth: 1.46,
    bodyLength: 2.98,
    wheelBaseFrontZ: 0.94,
    wheelBaseRearZ: -0.94,
    trackHalfX: 0.79,
    wheelRadius: 0.33,
    wheelWidth: 0.26,
    hoodY: 0.63,
    hoodZ: 0.78,
    hoodPitch: 0.07,
    hoodSize: 0.74,
    rearDecalY: 0.68,
    rearDecalZ: -0.98,
    rearDecalSize: 0.58,
    doorX: 0.74,
    doorY: 0.45,
    doorZ: -0.04,
    seatY: 0.32,
    seatZ: -0.14,
    driverScale: 0.5,
    wheelCenterY: 0.64,
    wheelCenterZ: 0.34,
    spoilerY: 0.69,
    spoilerZ: -1.27,
    exhaustY: 0.25,
    exhaustZ: -1.49,
    exhaustSpreadX: 0.36,
  },
  hatchback_sports: {
    bodyWidth: 1.44,
    bodyLength: 2.68,
    wheelBaseFrontZ: 0.84,
    wheelBaseRearZ: -0.84,
    trackHalfX: 0.78,
    wheelRadius: 0.32,
    wheelWidth: 0.25,
    hoodY: 0.64,
    hoodZ: 0.72,
    hoodPitch: 0.08,
    hoodSize: 0.68,
    rearDecalY: 0.69,
    rearDecalZ: -0.88,
    rearDecalSize: 0.52,
    doorX: 0.73,
    doorY: 0.45,
    doorZ: -0.04,
    seatY: 0.33,
    seatZ: -0.12,
    driverScale: 0.5,
    wheelCenterY: 0.66,
    wheelCenterZ: 0.32,
    spoilerY: 0.78,
    spoilerZ: -1.14,
    exhaustY: 0.25,
    exhaustZ: -1.35,
    exhaustSpreadX: 0.32,
  },
  kart: {
    bodyWidth: 1.2,
    bodyLength: 2.28,
    wheelBaseFrontZ: 0.68,
    wheelBaseRearZ: -0.68,
    trackHalfX: 0.73,
    wheelRadius: 0.27,
    wheelWidth: 0.24,
    hoodY: 0.44,
    hoodZ: 0.68,
    hoodPitch: 0.14,
    hoodSize: 0.46,
    rearDecalY: 0.52,
    rearDecalZ: -0.78,
    rearDecalSize: 0.34,
    doorX: 0.62,
    doorY: 0.29,
    doorZ: -0.02,
    seatY: 0.26,
    seatZ: -0.12,
    driverScale: 0.49,
    wheelCenterY: 0.56,
    wheelCenterZ: 0.32,
    spoilerY: 0.55,
    spoilerZ: -0.94,
    exhaustY: 0.34,
    exhaustZ: -1.13,
    exhaustSpreadX: 0.24,
  },
  suv: {
    bodyWidth: 1.54,
    bodyLength: 2.92,
    wheelBaseFrontZ: 0.9,
    wheelBaseRearZ: -0.88,
    trackHalfX: 0.85,
    wheelRadius: 0.4,
    wheelWidth: 0.3,
    hoodY: 0.8,
    hoodZ: 0.84,
    hoodPitch: 0.04,
    hoodSize: 0.76,
    rearDecalY: 0.84,
    rearDecalZ: -0.98,
    rearDecalSize: 0.56,
    doorX: 0.78,
    doorY: 0.57,
    doorZ: -0.04,
    seatY: 0.42,
    seatZ: -0.08,
    driverScale: 0.51,
    wheelCenterY: 0.76,
    wheelCenterZ: 0.38,
    spoilerY: 0.96,
    spoilerZ: -1.22,
    exhaustY: 0.34,
    exhaustZ: -1.47,
    exhaustSpreadX: 0.38,
  },
  truck: {
    bodyWidth: 1.58,
    bodyLength: 3.16,
    wheelBaseFrontZ: 0.98,
    wheelBaseRearZ: -0.96,
    trackHalfX: 0.87,
    wheelRadius: 0.43,
    wheelWidth: 0.33,
    hoodY: 0.86,
    hoodZ: 0.94,
    hoodPitch: 0.03,
    hoodSize: 0.78,
    rearDecalY: 0.84,
    rearDecalZ: -0.98,
    rearDecalSize: 0.58,
    doorX: 0.8,
    doorY: 0.61,
    doorZ: 0.06,
    seatY: 0.45,
    seatZ: -0.02,
    driverScale: 0.51,
    wheelCenterY: 0.8,
    wheelCenterZ: 0.46,
    spoilerY: 0.9,
    spoilerZ: -1.38,
    exhaustY: 0.36,
    exhaustZ: -1.6,
    exhaustSpreadX: 0.4,
  },
  police: {
    bodyWidth: 1.48,
    bodyLength: 3.0,
    wheelBaseFrontZ: 0.94,
    wheelBaseRearZ: -0.94,
    trackHalfX: 0.8,
    wheelRadius: 0.34,
    wheelWidth: 0.27,
    hoodY: 0.64,
    hoodZ: 0.8,
    hoodPitch: 0.06,
    hoodSize: 0.74,
    rearDecalY: 0.69,
    rearDecalZ: -0.98,
    rearDecalSize: 0.58,
    doorX: 0.75,
    doorY: 0.46,
    doorZ: -0.04,
    seatY: 0.33,
    seatZ: -0.12,
    driverScale: 0.5,
    wheelCenterY: 0.65,
    wheelCenterZ: 0.34,
    spoilerY: 0.7,
    spoilerZ: -1.29,
    exhaustY: 0.26,
    exhaustZ: -1.5,
    exhaustSpreadX: 0.36,
  },
};

function outline(mesh: Mesh, width = 0.018, enabled = true): void {
  if (!enabled || mesh.getTotalVertices() <= 0) return;
  mesh.renderOutline = true;
  mesh.outlineWidth = width;
  mesh.outlineColor = Color3.FromHexString('#0F172A');
}

function hexToRgb(hex: string): { r: number; g: number; b: number } {
  const clean = hex.replace('#', '');
  const full = clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean;
  const n = parseInt(full || 'EF4444', 16);
  return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
}

function makeFinishTexture(
  scene: Scene,
  hex: string,
  finish: CarPaintFinish,
): DynamicTexture | null {
  if (finish === 'gloss' || finish === 'matte' || finish === 'metallic') {
    return null;
  }

  const tex = new DynamicTexture(`paint_${finish}_${Math.random()}`, { width: 256, height: 256 }, scene, false);
  const ctx = tex.getContext() as CanvasRenderingContext2D;
  const { r, g, b } = hexToRgb(hex);

  if (finish === 'chrome') {
    const grad = ctx.createLinearGradient(0, 0, 256, 256);
    grad.addColorStop(0, `rgb(${Math.min(255, r + 95)}, ${Math.min(255, g + 95)}, ${Math.min(255, b + 95)})`);
    grad.addColorStop(0.42, `rgb(${r}, ${g}, ${b})`);
    grad.addColorStop(0.55, '#FFFFFF');
    grad.addColorStop(0.75, `rgb(${Math.max(20, r - 45)}, ${Math.max(20, g - 45)}, ${Math.max(20, b - 45)})`);
    grad.addColorStop(1, '#E2E8F0');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 256, 256);
  } else if (finish === 'pearlescent') {
    const grad = ctx.createLinearGradient(0, 0, 256, 256);
    grad.addColorStop(0, `rgb(${r}, ${g}, ${b})`);
    grad.addColorStop(0.38, '#38BDF8');
    grad.addColorStop(0.68, '#F472B6');
    grad.addColorStop(1, '#FACC15');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 256, 256);
  } else if (finish === 'neon_carbon') {
    ctx.fillStyle = '#0F172A';
    ctx.fillRect(0, 0, 256, 256);
    for (let y = 0; y < 256; y += 16) {
      for (let x = 0; x < 256; x += 16) {
        const alt = ((x + y) / 16) % 2 === 0;
        ctx.fillStyle = alt ? '#1E293B' : '#090D16';
        ctx.fillRect(x, y, 14, 14);
        ctx.fillStyle = `rgba(${r}, ${g}, ${b}, ${alt ? 0.35 : 0.14})`;
        ctx.fillRect(x + 1, y + 1, 12, 4);
      }
    }
    ctx.strokeStyle = `rgb(${r}, ${g}, ${b})`;
    ctx.lineWidth = 4;
    ctx.strokeRect(4, 4, 248, 248);
  } else if (finish === 'galaxy') {
    const grad = ctx.createRadialGradient(90, 90, 12, 128, 128, 180);
    grad.addColorStop(0, `rgba(${Math.min(255, r + 50)}, ${Math.min(255, g + 50)}, 255, 1)`);
    grad.addColorStop(0.45, '#4C1D95');
    grad.addColorStop(0.8, '#0F172A');
    grad.addColorStop(1, '#020617');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 65; i++) {
      const sx = (i * 73) % 256;
      const sy = (i * 137) % 256;
      const rad = i % 5 === 0 ? 3.2 : 1.5;
      ctx.fillStyle = i % 4 === 0 ? '#38BDF8' : i % 3 === 0 ? '#FDE047' : '#FFFFFF';
      ctx.beginPath();
      ctx.arc(sx, sy, rad, 0, Math.PI * 2);
      ctx.fill();
    }
  } else if (finish === 'camo') {
    ctx.fillStyle = `rgb(${r}, ${g}, ${b})`;
    ctx.fillRect(0, 0, 256, 256);
    const polyColors = [
      '#0F172A',
      '#F8FAFC',
      `rgb(${Math.max(15, r - 60)}, ${Math.max(15, g - 60)}, ${Math.max(15, b - 60)})`,
    ];
    for (let i = 0; i < 18; i++) {
      ctx.fillStyle = polyColors[i % polyColors.length];
      const cx = (i * 53) % 256;
      const cy = (i * 97) % 256;
      ctx.beginPath();
      ctx.moveTo(cx - 28, cy - 12);
      ctx.lineTo(cx + 32, cy - 26);
      ctx.lineTo(cx + 46, cy + 20);
      ctx.lineTo(cx - 10, cy + 32);
      ctx.closePath();
      ctx.fill();
    }
  }

  tex.update();
  return tex;
}

function createPaintMat(
  scene: Scene,
  name: string,
  hex: string,
  finish: CarPaintFinish,
  textures: DynamicTexture[],
): PBRMaterial {
  const mat = new PBRMaterial(name, scene);
  const baseColor = Color3.FromHexString(hex);
  const finishTex = makeFinishTexture(scene, hex, finish);

  if (finishTex) {
    textures.push(finishTex);
    mat.albedoTexture = finishTex;
    mat.albedoColor = Color3.White();
  } else {
    mat.albedoColor = baseColor;
  }

  if (finish === 'matte') {
    mat.metallic = 0.08;
    mat.roughness = 0.78;
    mat.clearCoat.isEnabled = false;
  } else if (finish === 'metallic') {
    mat.metallic = 0.74;
    mat.roughness = 0.25;
    mat.clearCoat.isEnabled = true;
    mat.clearCoat.intensity = 0.78;
    mat.clearCoat.roughness = 0.14;
  } else if (finish === 'chrome') {
    mat.metallic = 0.96;
    mat.roughness = 0.08;
    mat.clearCoat.isEnabled = true;
    mat.clearCoat.intensity = 1.0;
    mat.clearCoat.roughness = 0.04;
    mat.emissiveColor = baseColor.scale(0.1);
  } else if (finish === 'pearlescent') {
    mat.metallic = 0.56;
    mat.roughness = 0.18;
    mat.clearCoat.isEnabled = true;
    mat.clearCoat.intensity = 0.95;
    mat.clearCoat.roughness = 0.08;
    mat.emissiveColor = baseColor.scale(0.14);
  } else if (finish === 'neon_carbon') {
    mat.metallic = 0.45;
    mat.roughness = 0.34;
    mat.clearCoat.isEnabled = true;
    mat.clearCoat.intensity = 0.55;
    mat.emissiveColor = baseColor.scale(0.18);
  } else if (finish === 'galaxy') {
    mat.metallic = 0.38;
    mat.roughness = 0.22;
    mat.clearCoat.isEnabled = true;
    mat.clearCoat.intensity = 0.9;
    mat.emissiveColor = baseColor.scale(0.16);
  } else if (finish === 'camo') {
    mat.metallic = 0.18;
    mat.roughness = 0.42;
    mat.clearCoat.isEnabled = true;
    mat.clearCoat.intensity = 0.35;
  } else {
    mat.metallic = 0.28;
    mat.roughness = 0.22;
    mat.clearCoat.isEnabled = true;
    mat.clearCoat.intensity = 0.75;
    mat.clearCoat.roughness = 0.14;
  }

  return mat;
}

function createTrimMat(
  scene: Scene,
  name: string,
  hex: string,
  metallic = 0.25,
  roughness = 0.55,
): PBRMaterial {
  const mat = new PBRMaterial(name, scene);
  mat.albedoColor = Color3.FromHexString(hex);
  mat.metallic = metallic;
  mat.roughness = roughness;
  return mat;
}

function makeDecalTexture(scene: Scene, decalId: CarDecalId, bodyColor: string): DynamicTexture {
  const tex = new DynamicTexture(`decal_${decalId}_${Math.random()}`, { width: 256, height: 256 }, scene, false);
  const ctx = tex.getContext() as CanvasRenderingContext2D;
  ctx.clearRect(0, 0, 256, 256);

  const upper = bodyColor.toUpperCase();
  const isLight = upper === '#F8FAFC' || upper === '#F59E0B' || upper === '#FBBF24';
  const primary = isLight ? '#0F172A' : '#FFFFFF';
  const accent = upper === '#EF4444' ? '#FACC15' : '#EF4444';

  if (decalId === 'stripes') {
    ctx.fillStyle = primary;
    ctx.fillRect(66, 6, 44, 244);
    ctx.fillRect(146, 6, 44, 244);
    ctx.fillStyle = accent;
    ctx.fillRect(116, 6, 24, 244);
  } else if (decalId === 'flames') {
    ctx.fillStyle = '#F97316';
    for (const cx of [64, 128, 192]) {
      ctx.beginPath();
      ctx.moveTo(cx - 28, 248);
      ctx.quadraticCurveTo(cx - 16, 118, cx, 24);
      ctx.quadraticCurveTo(cx + 18, 120, cx + 28, 248);
      ctx.closePath();
      ctx.fill();
    }
    ctx.fillStyle = '#FEF08A';
    for (const cx of [64, 128, 192]) {
      ctx.beginPath();
      ctx.moveTo(cx - 14, 248);
      ctx.quadraticCurveTo(cx - 4, 152, cx, 84);
      ctx.quadraticCurveTo(cx + 8, 154, cx + 14, 248);
      ctx.closePath();
      ctx.fill();
    }
  } else if (decalId === 'bolt') {
    ctx.fillStyle = '#FACC15';
    ctx.strokeStyle = '#0F172A';
    ctx.lineWidth = 10;
    ctx.beginPath();
    ctx.moveTo(156, 18);
    ctx.lineTo(72, 134);
    ctx.lineTo(128, 134);
    ctx.lineTo(100, 238);
    ctx.lineTo(188, 112);
    ctx.lineTo(132, 112);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  } else if (decalId === 'checkers') {
    const cell = 32;
    for (let r = 0; r < 8; r++) {
      for (let c = 1; c < 7; c++) {
        ctx.fillStyle = (r + c) % 2 === 0 ? '#FFFFFF' : '#0F172A';
        ctx.fillRect(c * cell, r * cell, cell, cell);
      }
    }
  } else if (decalId === 'star') {
    ctx.fillStyle = '#FACC15';
    ctx.strokeStyle = '#0F172A';
    ctx.lineWidth = 10;
    ctx.beginPath();
    for (let i = 0; i < 10; i++) {
      const ang = -Math.PI / 2 + (i * Math.PI) / 5;
      const rad = i % 2 === 0 ? 88 : 38;
      const px = 128 + Math.cos(ang) * rad;
      const py = 128 + Math.sin(ang) * rad;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  }

  tex.hasAlpha = true;
  tex.update();
  return tex;
}

function buildDetailedWheel(
  scene: Scene,
  spinParent: TransformNode,
  steerParent: TransformNode,
  wheelId: CarWheelId,
  radius: number,
  width: number,
  isLeft: boolean,
  rubberMat: PBRMaterial,
  rimMat: PBRMaterial,
  darkRimMat: PBRMaterial,
  chromeMat: PBRMaterial,
  caliperMat: PBRMaterial,
  futureGlowMat: StandardMaterial,
  uid: string,
  meshes: Mesh[],
  useOutlines = true,
  lowDetail = false,
): void {
  const tireScale =
    wheelId === 'truck' ? 1.14 : wheelId === 'racing' ? 1.02 : wheelId === 'future' ? 0.99 : 1.0;
  const r = radius * tireScale;
  const w = width * (wheelId === 'truck' ? 1.2 : wheelId === 'racing' ? 1.12 : 1.0);
  const outSign = isLeft ? 1 : -1;

  const tire = MeshBuilder.CreateCylinder(
    `${uid}_tire`,
    { height: w, diameter: r * 2, tessellation: lowDetail ? 16 : 24 },
    scene,
  );
  tire.rotation.z = Math.PI / 2;
  tire.material = rubberMat;
  tire.parent = spinParent;
  outline(tire, 0.015, useOutlines);
  meshes.push(tire);

  if (wheelId === 'truck' && !lowDetail) {
    for (let l = 0; l < 10; l++) {
      const ang = (l / 10) * Math.PI * 2;
      const lug = MeshBuilder.CreateBox(
        `${uid}_lug_${l}`,
        { width: w * 0.94, height: 0.06, depth: 0.1 },
        scene,
      );
      lug.position.set(0, Math.cos(ang) * r, Math.sin(ang) * r);
      lug.rotation.x = ang;
      lug.material = rubberMat;
      lug.parent = spinParent;
      meshes.push(lug);
    }
  }

  const drum = MeshBuilder.CreateCylinder(
    `${uid}_drum`,
    { height: w + 0.015, diameter: r * 1.32, tessellation: lowDetail ? 14 : 20 },
    scene,
  );
  drum.rotation.z = Math.PI / 2;
  drum.material = wheelId === 'dark' || wheelId === 'future' ? darkRimMat : chromeMat;
  drum.parent = spinParent;
  meshes.push(drum);

  const rimRing = MeshBuilder.CreateTorus(
    `${uid}_rimring`,
    {
      diameter: r * 1.32,
      thickness: wheelId === 'future' ? 0.05 : 0.04,
      tessellation: lowDetail ? 14 : 22,
    },
    scene,
  );
  rimRing.rotation.z = Math.PI / 2;
  rimRing.position.x = outSign * (w * 0.46);
  rimRing.material = wheelId === 'future' ? futureGlowMat : rimMat;
  rimRing.parent = spinParent;
  meshes.push(rimRing);

  if (!lowDetail) {
    const caliper = MeshBuilder.CreateBox(
      `${uid}_cal`,
      { width: w * 0.2, height: r * 0.38, depth: r * 0.24 },
      scene,
    );
    caliper.position.set(outSign * (w * 0.14), r * 0.28, -r * 0.24);
    caliper.rotation.x = 0.45;
    caliper.material = caliperMat;
    caliper.parent = steerParent;
    meshes.push(caliper);
  }

  const faceX = outSign * (w * 0.49);

  if (wheelId === 'future') {
    for (let s = 0; s < 6; s++) {
      const ang = (s / 6) * Math.PI * 2;
      const blade = MeshBuilder.CreateBox(
        `${uid}_tfin_${s}`,
        { width: 0.04, height: r * 0.56, depth: 0.06 },
        scene,
      );
      blade.position.set(faceX, Math.cos(ang) * r * 0.34, Math.sin(ang) * r * 0.34);
      blade.rotation.x = ang + 0.5;
      blade.material = rimMat;
      blade.parent = spinParent;
      meshes.push(blade);
    }
    const neonCore = MeshBuilder.CreateTorus(
      `${uid}_fut_core`,
      { diameter: r * 0.56, thickness: 0.035, tessellation: 18 },
      scene,
    );
    neonCore.rotation.z = Math.PI / 2;
    neonCore.position.x = outSign * (w * 0.51);
    neonCore.material = futureGlowMat;
    neonCore.parent = spinParent;
    meshes.push(neonCore);
  } else if (wheelId === 'racing') {
    for (let s = 0; s < 5; s++) {
      const baseAng = (s / 5) * Math.PI * 2;
      for (const delta of [-0.17, 0.17]) {
        const ang = baseAng + delta;
        const spoke = MeshBuilder.CreateBox(
          `${uid}_rsp_${s}_${delta > 0 ? 1 : 0}`,
          { width: 0.036, height: r * 0.56, depth: 0.036 },
          scene,
        );
        spoke.position.set(faceX, Math.cos(ang) * r * 0.34, Math.sin(ang) * r * 0.34);
        spoke.rotation.x = baseAng + delta * 0.35;
        spoke.material = rimMat;
        spoke.parent = spinParent;
        meshes.push(spoke);
      }
    }
  } else if (wheelId === 'default') {
    for (let s = 0; s < 6; s++) {
      const ang = (s / 6) * Math.PI * 2;
      const spoke = MeshBuilder.CreateBox(
        `${uid}_ssp_${s}`,
        { width: 0.04, height: r * 1.18, depth: 0.05 },
        scene,
      );
      spoke.position.x = faceX;
      spoke.rotation.x = ang;
      spoke.material = rimMat;
      spoke.parent = spinParent;
      meshes.push(spoke);
    }
  } else if (wheelId === 'truck') {
    for (let s = 0; s < 5; s++) {
      const ang = (s / 5) * Math.PI * 2;
      const spoke = MeshBuilder.CreateBox(
        `${uid}_tsp_${s}`,
        { width: 0.05, height: r * 1.12, depth: 0.09 },
        scene,
      );
      spoke.position.x = faceX;
      spoke.rotation.x = ang;
      spoke.material = rimMat;
      spoke.parent = spinParent;
      meshes.push(spoke);
    }
    for (let b = 0; b < 8; b++) {
      const ang = (b / 8) * Math.PI * 2;
      const bolt = MeshBuilder.CreateCylinder(
        `${uid}_tbolt_${b}`,
        { height: 0.04, diameter: 0.045, tessellation: 6 },
        scene,
      );
      bolt.rotation.z = Math.PI / 2;
      bolt.position.set(outSign * (w * 0.51), Math.cos(ang) * r * 0.65, Math.sin(ang) * r * 0.65);
      bolt.material = chromeMat;
      bolt.parent = spinParent;
      meshes.push(bolt);
    }
  } else {
    for (let s = 0; s < 9; s++) {
      const ang = (s / 9) * Math.PI * 2;
      const spoke = MeshBuilder.CreateBox(
        `${uid}_dsp_${s}`,
        { width: 0.03, height: r * 0.6, depth: 0.03 },
        scene,
      );
      spoke.position.set(faceX, Math.cos(ang) * r * 0.36, Math.sin(ang) * r * 0.36);
      spoke.rotation.x = ang;
      spoke.material = rimMat;
      spoke.parent = spinParent;
      meshes.push(spoke);
    }
  }

  const hub = MeshBuilder.CreateCylinder(
    `${uid}_hub`,
    { height: w + 0.05, diameter: r * 0.38, tessellation: 12 },
    scene,
  );
  hub.rotation.z = Math.PI / 2;
  hub.material = wheelId === 'racing' ? caliperMat : wheelId === 'dark' ? darkRimMat : rimMat;
  hub.parent = spinParent;
  meshes.push(hub);
}

function buildCustomSpoiler(
  scene: Scene,
  parent: TransformNode,
  spoilerId: CarSpoilerId,
  paintMat: PBRMaterial,
  darkMat: PBRMaterial,
  baseY: number,
  rearZ: number,
  uid: string,
  meshes: Mesh[],
  useOutlines = true,
): void {
  if (spoilerId === 'none') return;

  const pylonH = spoilerId === 'street' ? 0.16 : spoilerId === 'gt_wing' ? 0.34 : 0.42;
  const span = spoilerId === 'street' ? 1.26 : 1.58;

  for (const side of [-1, 1]) {
    const pylon = MeshBuilder.CreateBox(
      `${uid}_sp_pylon_${side}`,
      { width: 0.055, height: pylonH, depth: 0.19 },
      scene,
    );
    pylon.position.set(side * 0.38, baseY + pylonH * 0.5, rearZ);
    pylon.rotation.x = 0.22;
    pylon.material = darkMat;
    pylon.parent = parent;
    meshes.push(pylon);

    const endPlate = MeshBuilder.CreateBox(
      `${uid}_sp_end_${side}`,
      { width: 0.045, height: 0.25, depth: 0.4 },
      scene,
    );
    endPlate.position.set(side * (span * 0.5), baseY + pylonH + 0.03, rearZ - 0.05);
    endPlate.rotation.x = 0.08;
    endPlate.material = darkMat;
    endPlate.parent = parent;
    outline(endPlate, 0.014, useOutlines);
    meshes.push(endPlate);
  }

  const mainBlade = MeshBuilder.CreateBox(
    `${uid}_sp_blade`,
    { width: span, height: 0.055, depth: 0.31 },
    scene,
  );
  mainBlade.position.set(0, baseY + pylonH + 0.02, rearZ - 0.05);
  mainBlade.rotation.x = 0.14;
  mainBlade.material = paintMat;
  mainBlade.parent = parent;
  outline(mainBlade, 0.017, useOutlines);
  meshes.push(mainBlade);

  if (spoilerId === 'turbo_blade') {
    const topBlade = MeshBuilder.CreateBox(
      `${uid}_sp_blade2`,
      { width: span * 0.92, height: 0.048, depth: 0.22 },
      scene,
    );
    topBlade.position.set(0, baseY + pylonH + 0.19, rearZ - 0.1);
    topBlade.rotation.x = 0.18;
    topBlade.material = paintMat;
    topBlade.parent = parent;
    outline(topBlade, 0.015, useOutlines);
    meshes.push(topBlade);
  }
}

function buildDetailedChassis(
  scene: Scene,
  parent: TransformNode,
  modelId: CarModelId,
  m: ModelMetrics,
  paintMat: PBRMaterial,
  secondaryMat: PBRMaterial,
  darkMat: PBRMaterial,
  chromeMat: PBRMaterial,
  glassMat: PBRMaterial,
  seatMat: PBRMaterial,
  headlightMat: StandardMaterial,
  taillightMat: StandardMaterial,
  accentGlowMat: StandardMaterial,
  shadowGen: ShadowGenerator | null | undefined,
  uid: string,
  meshes: Mesh[],
  useOutlines = true,
): {
  steeringWheel: TransformNode;
  policeLights: { red: Mesh; blue: Mesh } | null;
} {
  const addPart = (mesh: Mesh, castShadow = true, useOutline = true) => {
    mesh.parent = parent;
    meshes.push(mesh);
    if (useOutline && useOutlines) outline(mesh, 0.017, true);
    if (castShadow && shadowGen) shadowGen.addShadowCaster(mesh, false);
    return mesh;
  };

  let policeLights: { red: Mesh; blue: Mesh } | null = null;

  // Underbody floor tray + cockpit floor
  const tray = addPart(
    MeshBuilder.CreateBox(
      `${uid}_tray`,
      { width: m.bodyWidth * 0.92, height: 0.1, depth: m.bodyLength * 0.9 },
      scene,
    ),
    true,
    false,
  );
  tray.position.set(0, Math.max(0.14, m.wheelRadius * 0.48), 0);
  tray.material = darkMat;

  const cockpitFloor = addPart(
    MeshBuilder.CreateBox(
      `${uid}_cp_floor`,
      { width: m.bodyWidth * 0.66, height: 0.07, depth: 0.9 },
      scene,
    ),
    false,
    false,
  );
  cockpitFloor.position.set(0, m.seatY - 0.04, m.seatZ + 0.12);
  cockpitFloor.material = seatMat;

  // Twin Chrome Exhaust Tips + Rear Diffuser
  for (const sx of [-1, 1]) {
    const pipe = addPart(
      MeshBuilder.CreateCylinder(
        `${uid}_exh_${sx}`,
        { height: 0.3, diameter: 0.125, tessellation: 12 },
        scene,
      ),
      false,
      false,
    );
    pipe.rotation.x = Math.PI / 2;
    pipe.position.set(sx * m.exhaustSpreadX, m.exhaustY, m.exhaustZ + 0.06);
    pipe.material = chromeMat;
  }

  const diffuser = addPart(
    MeshBuilder.CreateBox(
      `${uid}_diffuser`,
      { width: m.bodyWidth * 0.72, height: 0.1, depth: 0.24 },
      scene,
    ),
    false,
    false,
  );
  diffuser.position.set(0, m.exhaustY - 0.05, -m.bodyLength * 0.46);
  diffuser.material = darkMat;

  // Bucket Seat
  const seatBase = addPart(
    MeshBuilder.CreateBox(`${uid}_seat_b`, { width: 0.52, height: 0.14, depth: 0.46 }, scene),
    false,
    false,
  );
  seatBase.position.set(0, m.seatY + 0.02, m.seatZ + 0.08);
  seatBase.material = seatMat;

  const seatBack = addPart(
    MeshBuilder.CreateBox(`${uid}_seat_bk`, { width: 0.5, height: 0.58, depth: 0.14 }, scene),
    false,
    false,
  );
  seatBack.position.set(0, m.seatY + 0.32, m.seatZ - 0.15);
  seatBack.rotation.x = -0.18;
  seatBack.material = seatMat;

  // Dashboard + Animated Steering Wheel
  const dash = addPart(
    MeshBuilder.CreateBox(`${uid}_dash`, { width: m.bodyWidth * 0.62, height: 0.19, depth: 0.25 }, scene),
    false,
    false,
  );
  dash.position.set(0, m.wheelCenterY - 0.07, m.wheelCenterZ + 0.16);
  dash.material = darkMat;

  const steerPivot = new TransformNode(`${uid}_sw_piv`, scene);
  steerPivot.position.set(0, m.wheelCenterY + 0.04, m.wheelCenterZ);
  steerPivot.rotation.x = 0.45;
  steerPivot.parent = parent;

  const wheelRim = MeshBuilder.CreateTorus(
    `${uid}_sw_rim`,
    { diameter: 0.34, thickness: 0.055, tessellation: 18 },
    scene,
  );
  wheelRim.rotation.x = Math.PI / 2;
  wheelRim.material = darkMat;
  wheelRim.parent = steerPivot;
  meshes.push(wheelRim);

  const wheelHub = MeshBuilder.CreateBox(`${uid}_sw_hub`, { width: 0.26, height: 0.05, depth: 0.06 }, scene);
  wheelHub.material = paintMat;
  wheelHub.parent = steerPivot;
  meshes.push(wheelHub);

  // =========================================================================
  // CLASSIC ARCADE CAR BODIES PER MODEL
  // =========================================================================
  if (modelId === 'race') {
    const monocoque = addPart(
      MeshBuilder.CreateBox(`${uid}_f1_mono`, { width: 0.58, height: 0.34, depth: 1.56 }, scene),
    );
    monocoque.position.set(0, 0.36, -0.12);
    monocoque.material = paintMat;

    const nose = addPart(
      MeshBuilder.CreateBox(`${uid}_f1_nose`, { width: 0.4, height: 0.22, depth: 1.06 }, scene),
    );
    nose.position.set(0, 0.33, 1.02);
    nose.rotation.x = 0.08;
    nose.material = paintMat;

    const rearCover = addPart(
      MeshBuilder.CreateBox(`${uid}_f1_rcov`, { width: 0.54, height: 0.32, depth: 0.88 }, scene),
    );
    rearCover.position.set(0, 0.52, -1.0);
    rearCover.material = paintMat;

    for (const sx of [-1, 1]) {
      const sidepod = addPart(
        MeshBuilder.CreateBox(`${uid}_f1_pod_${sx}`, { width: 0.28, height: 0.28, depth: 1.18 }, scene),
      );
      sidepod.position.set(sx * 0.42, 0.35, -0.16);
      sidepod.material = paintMat;

      const intake = addPart(
        MeshBuilder.CreateBox(`${uid}_f1_int_${sx}`, { width: 0.24, height: 0.2, depth: 0.07 }, scene),
        false,
        false,
      );
      intake.position.set(sx * 0.42, 0.35, 0.44);
      intake.material = darkMat;

      const fEnd = addPart(
        MeshBuilder.CreateBox(`${uid}_f1_fend_${sx}`, { width: 0.05, height: 0.2, depth: 0.4 }, scene),
      );
      fEnd.position.set(sx * 0.84, 0.27, 1.48);
      fEnd.material = paintMat;
    }

    const fWingMain = addPart(
      MeshBuilder.CreateBox(`${uid}_f1_fw`, { width: 1.7, height: 0.06, depth: 0.34 }, scene),
    );
    fWingMain.position.set(0, 0.19, 1.49);
    fWingMain.material = secondaryMat;

    const haloStem = addPart(
      MeshBuilder.CreateCylinder(`${uid}_f1_halo_s`, { height: 0.24, diameter: 0.055, tessellation: 8 }, scene),
      false,
      false,
    );
    haloStem.position.set(0, 0.6, 0.42);
    haloStem.rotation.x = -0.35;
    haloStem.material = darkMat;

    const haloHoops = addPart(
      MeshBuilder.CreateTorus(`${uid}_f1_halo_r`, { diameter: 0.62, thickness: 0.055, tessellation: 18 }, scene),
      false,
      false,
    );
    haloHoops.position.set(0, 0.71, 0.14);
    haloHoops.scaling.set(0.95, 1, 1.25);
    haloHoops.material = darkMat;

    const sharkFin = addPart(
      MeshBuilder.CreateBox(`${uid}_f1_fin`, { width: 0.05, height: 0.26, depth: 0.7 }, scene),
    );
    sharkFin.position.set(0, 0.8, -0.94);
    sharkFin.material = secondaryMat;

    const airbox = addPart(
      MeshBuilder.CreateCylinder(`${uid}_f1_airbox`, { height: 0.34, diameter: 0.24, tessellation: 12 }, scene),
    );
    airbox.position.set(0, 0.79, -0.54);
    airbox.material = secondaryMat;
  } else if (modelId === 'race_future') {
    const mainBody = addPart(
      MeshBuilder.CreateBox(`${uid}_cf_body`, { width: 1.4, height: 0.32, depth: 2.86 }, scene),
    );
    mainBody.position.set(0, 0.36, -0.02);
    mainBody.material = paintMat;

    const frontHood = addPart(
      MeshBuilder.CreateBox(`${uid}_cf_hood`, { width: 1.24, height: 0.16, depth: 0.96 }, scene),
    );
    frontHood.position.set(0, 0.44, 0.92);
    frontHood.rotation.x = 0.12;
    frontHood.material = paintMat;

    const rearDeck = addPart(
      MeshBuilder.CreateBox(`${uid}_cf_rdeck`, { width: 1.26, height: 0.22, depth: 1.02 }, scene),
    );
    rearDeck.position.set(0, 0.52, -0.98);
    rearDeck.material = paintMat;

    const splitter = addPart(
      MeshBuilder.CreateBox(`${uid}_cf_split`, { width: 1.52, height: 0.065, depth: 0.34 }, scene),
    );
    splitter.position.set(0, 0.18, 1.44);
    splitter.material = darkMat;

    const cyberBar = addPart(
      MeshBuilder.CreateBox(`${uid}_cf_bar`, { width: 1.16, height: 0.055, depth: 0.07 }, scene),
      false,
      false,
    );
    cyberBar.position.set(0, 0.3, 1.48);
    cyberBar.material = accentGlowMat;

    const rearLightBar = addPart(
      MeshBuilder.CreateBox(`${uid}_cf_rlb`, { width: 1.18, height: 0.06, depth: 0.06 }, scene),
      false,
      false,
    );
    rearLightBar.position.set(0, 0.5, -1.5);
    rearLightBar.material = taillightMat;

    for (const sx of [-1, 1]) {
      for (const fz of [m.wheelBaseFrontZ, m.wheelBaseRearZ]) {
        const fender = addPart(
          MeshBuilder.CreateBox(`${uid}_cf_fend_${sx}_${fz}`, { width: 0.24, height: 0.2, depth: 0.72 }, scene),
        );
        fender.position.set(sx * 0.66, 0.44, fz);
        fender.material = paintMat;
      }

      const rearNacelle = addPart(
        MeshBuilder.CreateBox(`${uid}_cf_nac_${sx}`, { width: 0.26, height: 0.22, depth: 0.9 }, scene),
      );
      rearNacelle.position.set(sx * 0.44, 0.65, -0.84);
      rearNacelle.material = secondaryMat;

      const neonFin = addPart(
        MeshBuilder.CreateBox(`${uid}_cf_nf_${sx}`, { width: 0.055, height: 0.07, depth: 1.52 }, scene),
        false,
        false,
      );
      neonFin.position.set(sx * 0.73, 0.24, -0.06);
      neonFin.material = accentGlowMat;
    }

    const windshield = addPart(
      MeshBuilder.CreateBox(`${uid}_cf_ws`, { width: 0.96, height: 0.25, depth: 0.06 }, scene),
      false,
      false,
    );
    windshield.position.set(0, 0.62, 0.44);
    windshield.rotation.x = -0.62;
    windshield.material = glassMat;
  } else if (modelId === 'kart') {
    const centerFrame = addPart(
      MeshBuilder.CreateBox(`${uid}_k_frame`, { width: 0.76, height: 0.16, depth: 1.92 }, scene),
    );
    centerFrame.position.set(0, 0.24, 0.02);
    centerFrame.material = paintMat;

    const noseCone = addPart(
      MeshBuilder.CreateBox(`${uid}_k_nose`, { width: 0.68, height: 0.22, depth: 0.76 }, scene),
    );
    noseCone.position.set(0, 0.34, 0.76);
    noseCone.rotation.x = 0.14;
    noseCone.material = paintMat;

    const rearCowling = addPart(
      MeshBuilder.CreateBox(`${uid}_k_rcowl`, { width: 0.86, height: 0.24, depth: 0.56 }, scene),
    );
    rearCowling.position.set(0, 0.4, -0.78);
    rearCowling.material = paintMat;

    for (const sx of [-1, 1]) {
      const pod = addPart(
        MeshBuilder.CreateBox(`${uid}_k_pod_${sx}`, { width: 0.26, height: 0.2, depth: 0.92 }, scene),
      );
      pod.position.set(sx * 0.48, 0.27, -0.02);
      pod.material = paintMat;
    }

    const frontBumper = addPart(
      MeshBuilder.CreateTube(
        `${uid}_k_fbar`,
        {
          path: [
            new Vector3(-0.58, 0.22, 0.96),
            new Vector3(-0.5, 0.22, 1.14),
            new Vector3(0, 0.22, 1.18),
            new Vector3(0.5, 0.22, 1.14),
            new Vector3(0.58, 0.22, 0.96),
          ],
          radius: 0.055,
          tessellation: 10,
        },
        scene,
      ),
    );
    frontBumper.material = secondaryMat;

    const rearBumper = addPart(
      MeshBuilder.CreateTube(
        `${uid}_k_rbar`,
        {
          path: [
            new Vector3(-0.62, 0.24, -0.96),
            new Vector3(-0.54, 0.24, -1.12),
            new Vector3(0, 0.24, -1.15),
            new Vector3(0.54, 0.24, -1.12),
            new Vector3(0.62, 0.24, -0.96),
          ],
          radius: 0.055,
          tessellation: 10,
        },
        scene,
      ),
    );
    rearBumper.material = darkMat;

    const rearMotor = addPart(
      MeshBuilder.CreateBox(`${uid}_k_eng`, { width: 0.4, height: 0.3, depth: 0.42 }, scene),
    );
    rearMotor.position.set(0.24, 0.38, -0.7);
    rearMotor.material = chromeMat;
  } else if (modelId === 'suv' || modelId === 'truck') {
    const isTruck = modelId === 'truck';
    const hw = m.bodyWidth * 0.49;
    const frontL = m.bodyLength * 0.48;
    const rearL = -m.bodyLength * 0.48;

    const lowerTub = addPart(
      MeshBuilder.CreateBox(
        `${uid}_st_tub`,
        { width: m.bodyWidth, height: 0.44, depth: m.bodyLength * 0.96 },
        scene,
      ),
    );
    lowerTub.position.set(0, 0.56, 0);
    lowerTub.material = paintMat;

    const hood = addPart(
      MeshBuilder.CreateBox(
        `${uid}_st_hood`,
        { width: m.bodyWidth * 0.94, height: 0.2, depth: 0.96 },
        scene,
      ),
    );
    hood.position.set(0, m.hoodY - 0.1, 0.9);
    hood.material = paintMat;

    if (isTruck) {
      for (const sx of [-1, 1]) {
        const bedWall = addPart(
          MeshBuilder.CreateBox(`${uid}_tr_bw_${sx}`, { width: 0.16, height: 0.26, depth: 1.05 }, scene),
        );
        bedWall.position.set(sx * (hw - 0.06), 0.8, -0.96);
        bedWall.material = paintMat;
      }
      const tailgate = addPart(
        MeshBuilder.CreateBox(`${uid}_tr_tg`, { width: m.bodyWidth * 0.94, height: 0.26, depth: 0.14 }, scene),
      );
      tailgate.position.set(0, 0.8, rearL + 0.05);
      tailgate.material = secondaryMat;
    } else {
      const rearDeck = addPart(
        MeshBuilder.CreateBox(`${uid}_suv_rd`, { width: m.bodyWidth * 0.94, height: 0.22, depth: 0.98 }, scene),
      );
      rearDeck.position.set(0, m.rearDecalY - 0.1, -0.96);
      rearDeck.material = paintMat;
    }

    const frontBumper = addPart(
      MeshBuilder.CreateBox(`${uid}_st_fb`, { width: m.bodyWidth + 0.08, height: 0.18, depth: 0.18 }, scene),
    );
    frontBumper.position.set(0, 0.34, frontL + 0.04);
    frontBumper.material = darkMat;

    const rearBumper = addPart(
      MeshBuilder.CreateBox(`${uid}_st_rb`, { width: m.bodyWidth + 0.08, height: 0.18, depth: 0.18 }, scene),
    );
    rearBumper.position.set(0, 0.34, rearL - 0.04);
    rearBumper.material = darkMat;

    const grille = addPart(
      MeshBuilder.CreateBox(`${uid}_st_gr`, { width: m.bodyWidth * 0.66, height: 0.26, depth: 0.09 }, scene),
      false,
      false,
    );
    grille.position.set(0, m.hoodY - 0.24, frontL + 0.02);
    grille.material = isTruck ? chromeMat : darkMat;

    const bullBar = addPart(
      MeshBuilder.CreateTube(
        `${uid}_st_bb`,
        {
          path: [
            new Vector3(-hw * 0.86, 0.32, frontL - 0.02),
            new Vector3(-hw * 0.78, 0.44, frontL + 0.14),
            new Vector3(hw * 0.78, 0.44, frontL + 0.14),
            new Vector3(hw * 0.86, 0.32, frontL - 0.02),
          ],
          radius: 0.055,
          tessellation: 10,
        },
        scene,
      ),
    );
    bullBar.material = darkMat;

    for (const sx of [-1, 1]) {
      for (const fz of [m.wheelBaseFrontZ, m.wheelBaseRearZ]) {
        const flare = addPart(
          MeshBuilder.CreateBox(`${uid}_st_fl_${sx}_${fz}`, { width: 0.16, height: 0.12, depth: 0.82 }, scene),
        );
        flare.position.set(sx * (hw + 0.04), m.wheelRadius + 0.2, fz);
        flare.material = darkMat;
      }

      const rollCage = addPart(
        MeshBuilder.CreateTube(
          `${uid}_st_rc_${sx}`,
          {
            path: [
              new Vector3(sx * hw * 0.84, m.hoodY - 0.04, 0.56),
              new Vector3(sx * hw * 0.76, m.hoodY + 0.52, 0.22),
              new Vector3(sx * hw * 0.76, m.hoodY + 0.52, -0.58),
              new Vector3(sx * hw * 0.84, m.hoodY - 0.04, -1.04),
            ],
            radius: 0.046,
            tessellation: 10,
          },
          scene,
        ),
        false,
        false,
      );
      rollCage.material = darkMat;
    }

    const rollCross = addPart(
      MeshBuilder.CreateCylinder(
        `${uid}_st_rtop`,
        { height: m.bodyWidth * 0.84, diameter: 0.09, tessellation: 10 },
        scene,
      ),
    );
    rollCross.rotation.z = Math.PI / 2;
    rollCross.position.set(0, m.hoodY + 0.53, -0.56);
    rollCross.material = darkMat;

    for (const lx of [-0.34, 0, 0.34]) {
      const lamp = addPart(
        MeshBuilder.CreateCylinder(`${uid}_st_lamp_${lx}`, { height: 0.1, diameter: 0.16, tessellation: 10 }, scene),
        false,
        false,
      );
      lamp.rotation.x = Math.PI / 2;
      lamp.position.set(lx, m.hoodY + 0.62, -0.54);
      lamp.material = headlightMat;
    }

    const ws = addPart(
      MeshBuilder.CreateBox(`${uid}_st_ws`, { width: m.bodyWidth * 0.78, height: 0.38, depth: 0.05 }, scene),
      false,
      false,
    );
    ws.position.set(0, m.hoodY + 0.18, 0.42);
    ws.rotation.x = -0.38;
    ws.material = glassMat;

    if (!isTruck) {
      const spare = addPart(
        MeshBuilder.CreateCylinder(`${uid}_suv_sp`, { height: 0.22, diameter: 0.58, tessellation: 16 }, scene),
      );
      spare.rotation.x = Math.PI / 2;
      spare.position.set(0, m.hoodY - 0.14, rearL - 0.08);
      spare.material = darkMat;
    }
  } else {
    // Coupé GT (`sedan_sports`), Rally Sprint (`hatchback_sports`), Interceptor (`police`)
    const hw = m.bodyWidth * 0.5;
    const frontL = m.bodyLength * 0.48;
    const rearL = -m.bodyLength * 0.48;

    const mainTub = addPart(
      MeshBuilder.CreateBox(
        `${uid}_gt_tub`,
        { width: m.bodyWidth, height: 0.36, depth: m.bodyLength * 0.96 },
        scene,
      ),
    );
    mainTub.position.set(0, 0.42, 0);
    mainTub.material = paintMat;

    const hood = addPart(
      MeshBuilder.CreateBox(
        `${uid}_gt_hood`,
        { width: m.bodyWidth * 0.92, height: 0.14, depth: 0.96 },
        scene,
      ),
    );
    hood.position.set(0, m.hoodY - 0.07, m.hoodZ);
    hood.rotation.x = m.hoodPitch;
    hood.material = paintMat;

    const rearDeck = addPart(
      MeshBuilder.CreateBox(
        `${uid}_gt_rdeck`,
        { width: m.bodyWidth * 0.92, height: 0.18, depth: 0.94 },
        scene,
      ),
    );
    rearDeck.position.set(0, m.rearDecalY - 0.09, m.rearDecalZ);
    rearDeck.material = paintMat;

    if (modelId === 'police') {
      for (const sx of [-1, 1]) {
        const doorContrast = addPart(
          MeshBuilder.CreateBox(`${uid}_pol_door_${sx}`, { width: 0.05, height: 0.28, depth: 0.96 }, scene),
          false,
          false,
        );
        doorContrast.position.set(sx * (hw + 0.005), 0.44, -0.02);
        doorContrast.material = secondaryMat;
      }
    }

    const frontBumper = addPart(
      MeshBuilder.CreateBox(`${uid}_gt_fb`, { width: m.bodyWidth + 0.08, height: 0.17, depth: 0.2 }, scene),
    );
    frontBumper.position.set(0, 0.25, frontL + 0.02);
    frontBumper.material = darkMat;

    const rearBumper = addPart(
      MeshBuilder.CreateBox(`${uid}_gt_rb`, { width: m.bodyWidth + 0.08, height: 0.17, depth: 0.18 }, scene),
    );
    rearBumper.position.set(0, 0.25, rearL - 0.02);
    rearBumper.material = darkMat;

    const frontGrille = addPart(
      MeshBuilder.CreateBox(`${uid}_gt_gr`, { width: m.bodyWidth * 0.56, height: 0.16, depth: 0.07 }, scene),
      false,
      false,
    );
    frontGrille.position.set(0, 0.34, frontL + 0.02);
    frontGrille.material = darkMat;

    for (const sx of [-1, 1]) {
      for (const fz of [m.wheelBaseFrontZ, m.wheelBaseRearZ]) {
        const flare = addPart(
          MeshBuilder.CreateBox(`${uid}_gt_fl_${sx}_${fz}`, { width: 0.12, height: 0.1, depth: 0.68 }, scene),
        );
        flare.position.set(sx * (hw + 0.02), m.wheelRadius + 0.17, fz);
        flare.material = darkMat;
      }

      const skirt = addPart(
        MeshBuilder.CreateBox(`${uid}_gt_sk_${sx}`, { width: 0.1, height: 0.07, depth: m.bodyLength * 0.44 }, scene),
      );
      skirt.position.set(sx * (hw + 0.02), 0.18, 0);
      skirt.material = darkMat;

      const mirror = addPart(
        MeshBuilder.CreateBox(`${uid}_gt_mir_${sx}`, { width: 0.15, height: 0.08, depth: 0.11 }, scene),
        false,
        false,
      );
      mirror.position.set(sx * (hw + 0.09), m.hoodY + 0.06, 0.46);
      mirror.material = paintMat;

      const aPillar = addPart(
        MeshBuilder.CreateCylinder(`${uid}_gt_ap_${sx}`, { height: 0.46, diameter: 0.065, tessellation: 8 }, scene),
        false,
        false,
      );
      aPillar.position.set(sx * (hw * 0.78), m.hoodY + 0.16, 0.34);
      aPillar.rotation.x = -0.6;
      aPillar.material = darkMat;

      const hoop = addPart(
        MeshBuilder.CreateCylinder(`${uid}_gt_hoop_${sx}`, { height: 0.46, diameter: 0.085, tessellation: 10 }, scene),
        false,
        false,
      );
      hoop.position.set(sx * 0.39, m.hoodY + 0.18, -0.44);
      hoop.material = darkMat;
    }

    const ws = addPart(
      MeshBuilder.CreateBox(`${uid}_gt_ws`, { width: m.bodyWidth * 0.8, height: 0.34, depth: 0.05 }, scene),
      false,
      false,
    );
    ws.position.set(0, m.hoodY + 0.13, 0.4);
    ws.rotation.x = -0.58;
    ws.material = glassMat;

    if (modelId === 'police') {
      const pushBar = addPart(
        MeshBuilder.CreateBox(`${uid}_pol_pb`, { width: m.bodyWidth * 0.62, height: 0.24, depth: 0.14 }, scene),
      );
      pushBar.position.set(0, 0.28, frontL + 0.08);
      pushBar.material = darkMat;

      const archBar = addPart(
        MeshBuilder.CreateBox(`${uid}_pol_bar`, { width: m.bodyWidth * 0.82, height: 0.075, depth: 0.14 }, scene),
      );
      archBar.position.set(0, m.hoodY + 0.44, -0.44);
      archBar.material = darkMat;

      const redMat = new StandardMaterial(`${uid}_pol_red_m`, scene);
      redMat.diffuseColor = Color3.FromHexString('#EF4444');
      redMat.emissiveColor = Color3.FromHexString('#EF4444');
      redMat.disableLighting = true;

      const blueMat = new StandardMaterial(`${uid}_pol_blu_m`, scene);
      blueMat.diffuseColor = Color3.FromHexString('#3B82F6');
      blueMat.emissiveColor = Color3.FromHexString('#3B82F6');
      blueMat.disableLighting = true;

      const redBeacon = MeshBuilder.CreateBox(`${uid}_pol_r`, { width: 0.32, height: 0.11, depth: 0.15 }, scene);
      redBeacon.position.set(-0.24, m.hoodY + 0.52, -0.44);
      redBeacon.material = redMat;
      redBeacon.parent = parent;
      meshes.push(redBeacon);

      const blueBeacon = MeshBuilder.CreateBox(`${uid}_pol_b`, { width: 0.32, height: 0.11, depth: 0.15 }, scene);
      blueBeacon.position.set(0.24, m.hoodY + 0.52, -0.44);
      blueBeacon.material = blueMat;
      blueBeacon.parent = parent;
      meshes.push(blueBeacon);

      policeLights = { red: redBeacon, blue: blueBeacon };
    }
  }

  // Twin Glowing Headlights & Brake Taillights
  const hlSpread = modelId === 'race' ? 0.16 : modelId === 'kart' ? 0.22 : m.bodyWidth * 0.32;
  const tlSpread = modelId === 'race' ? 0.14 : m.bodyWidth * 0.32;
  const hlY = modelId === 'race' ? 0.28 : modelId === 'kart' ? 0.28 : m.hoodY - 0.22;
  const hlZ = m.bodyLength * 0.48;
  for (const sx of [-1, 1]) {
    const hl = addPart(
      MeshBuilder.CreateBox(`${uid}_hl_${sx}`, { width: 0.2, height: 0.085, depth: 0.07 }, scene),
      false,
      false,
    );
    hl.position.set(sx * hlSpread, hlY, hlZ);
    hl.material = headlightMat;

    const tl = addPart(
      MeshBuilder.CreateBox(`${uid}_tl_${sx}`, { width: 0.24, height: 0.09, depth: 0.06 }, scene),
      false,
      false,
    );
    tl.position.set(sx * tlSpread, m.hoodY - 0.16, -m.bodyLength * 0.49);
    tl.material = taillightMat;
  }

  return { steeringWheel: steerPivot, policeLights };
}

export function buildBabylonCarRig(
  scene: Scene,
  rawConfig: Partial<CarConfig> | undefined,
  driverSkin: CharacterSkin = DEFAULT_SKIN,
  shadowGen?: ShadowGenerator | null,
  uid = 'car',
  options?: BuildCarRigOptions,
): BabylonCarRig {
  const useOutlines = !options?.disableOutlines;
  const lowDetail = Boolean(options?.lowDetail);
  const config = normalizeCarConfig(rawConfig || DEFAULT_CAR_CONFIG);
  const trailMeta = CAR_TRAILS.find((t) => t.id === config.trailId) || CAR_TRAILS[1];
  const m = MODEL_METRICS[config.modelId];

  const root = new TransformNode(`${uid}_car_root`, scene);
  const bodyPivot = new TransformNode(`${uid}_car_pivot`, scene);
  bodyPivot.parent = root;

  const modelHolder = new TransformNode(`${uid}_car_holder`, scene);
  modelHolder.scaling.setAll(1.06);
  modelHolder.parent = bodyPivot;

  const extrasHolder = new TransformNode(`${uid}_car_extras`, scene);
  extrasHolder.parent = modelHolder;

  const wheelHolder = new TransformNode(`${uid}_car_wheels`, scene);
  wheelHolder.scaling.setAll(1.06);
  wheelHolder.parent = root;

  const meshes: Mesh[] = [];
  const mats: (PBRMaterial | StandardMaterial)[] = [];
  const textures: DynamicTexture[] = [];
  const wheelSpins: { node: TransformNode; isFront: boolean; radius: number }[] = [];
  const wheelSteers: TransformNode[] = [];
  const boostFlames: Mesh[] = [];
  const trailOrbs: { mesh: Mesh; phase: number }[] = [];
  const paintEffectOrbs: { mesh: Mesh; basePos: Vector3; phase: number }[] = [];

  const paintMat = createPaintMat(scene, `${uid}_paint_m`, config.bodyColor, config.paintFinish, textures);
  const secondaryHex =
    config.bodyColor.toUpperCase() === '#1E293B'
      ? '#475569'
      : config.bodyColor.toUpperCase() === '#F8FAFC'
        ? '#0F172A'
        : '#F8FAFC';
  const secondaryMat = createTrimMat(scene, `${uid}_sec_m`, secondaryHex, 0.24, 0.34);
  const darkMat = createTrimMat(scene, `${uid}_dark_m`, '#0F172A', 0.25, 0.65);
  const chromeMat = createTrimMat(scene, `${uid}_chrome_m`, '#E2E8F0', 0.9, 0.16);
  const seatMat = createTrimMat(scene, `${uid}_seat_m`, '#1E293B', 0.05, 0.82);
  const rubberMat = createTrimMat(scene, `${uid}_rubber_m`, '#111827', 0.02, 0.88);
  const rimMat = createPaintMat(scene, `${uid}_rim_m`, config.rimColor, 'metallic', textures);
  const darkRimMat = createTrimMat(scene, `${uid}_drim_m`, '#1E293B', 0.6, 0.32);
  const caliperMat = createTrimMat(scene, `${uid}_cal_m`, '#EF4444', 0.4, 0.32);

  const glassMat = new PBRMaterial(`${uid}_glass_m`, scene);
  glassMat.albedoColor = Color3.FromHexString('#7DD3FC');
  glassMat.metallic = 0.1;
  glassMat.roughness = 0.08;
  glassMat.alpha = 0.44;

  const headlightMat = new StandardMaterial(`${uid}_hl_m`, scene);
  headlightMat.diffuseColor = Color3.FromHexString('#FEF9C3');
  headlightMat.emissiveColor = Color3.FromHexString('#FEF08A');
  headlightMat.disableLighting = true;

  const taillightMat = new StandardMaterial(`${uid}_tl_m`, scene);
  taillightMat.diffuseColor = Color3.FromHexString('#EF4444');
  taillightMat.emissiveColor = Color3.FromHexString('#DC2626');
  taillightMat.disableLighting = true;

  const accentGlowMat = new StandardMaterial(`${uid}_ag_m`, scene);
  const accentCol =
    config.paintFinish === 'neon_carbon' ? config.bodyColor : '#06B6D4';
  accentGlowMat.diffuseColor = Color3.FromHexString(accentCol);
  accentGlowMat.emissiveColor = Color3.FromHexString(accentCol);
  accentGlowMat.disableLighting = true;

  const futureGlowMat = new StandardMaterial(`${uid}_futg_m`, scene);
  futureGlowMat.diffuseColor = Color3.FromHexString(config.rimColor);
  futureGlowMat.emissiveColor = Color3.FromHexString(config.rimColor);
  futureGlowMat.disableLighting = true;

  mats.push(
    paintMat,
    secondaryMat,
    darkMat,
    chromeMat,
    seatMat,
    rubberMat,
    rimMat,
    darkRimMat,
    caliperMat,
    glassMat,
    headlightMat,
    taillightMat,
    accentGlowMat,
    futureGlowMat,
  );

  // Build Detailed Chassis + Cockpit
  const { steeringWheel, policeLights } = buildDetailedChassis(
    scene,
    extrasHolder,
    config.modelId,
    m,
    paintMat,
    secondaryMat,
    darkMat,
    chromeMat,
    glassMat,
    seatMat,
    headlightMat,
    taillightMat,
    accentGlowMat,
    shadowGen,
    uid,
    meshes,
    useOutlines,
  );

  // Seat Player's Animal Character cleanly inside Cockpit
  const driverRig = buildBabylonAnimalRig(
    scene,
    driverSkin,
    driverSkin.bodyColor || '#F97316',
    null,
    `${uid}_driver`,
    false,
    false,
  );
  driverRig.root.parent = extrasHolder;
  driverRig.root.position.set(0, m.seatY, m.seatZ + 0.02);
  driverRig.root.scaling.setAll(m.driverScale);
  driverRig.teamRing.isVisible = false;

  // Custom Spoiler anchored cleanly on Rear Deck
  buildCustomSpoiler(
    scene,
    extrasHolder,
    config.spoilerId,
    paintMat,
    darkMat,
    m.spoilerY,
    m.spoilerZ,
    uid,
    meshes,
    useOutlines,
  );

  // Crisp Decals placed flush over Hood, Rear Deck & Both Side Doors (all 8 models)
  if (config.decalId !== 'none') {
    const decalTex = makeDecalTexture(scene, config.decalId, config.bodyColor);
    textures.push(decalTex);

    const decalMat = new StandardMaterial(`${uid}_decal_m`, scene);
    decalMat.diffuseTexture = decalTex;
    decalMat.opacityTexture = decalTex;
    decalMat.useAlphaFromDiffuseTexture = true;
    decalMat.specularColor = new Color3(0.15, 0.15, 0.15);
    decalMat.backFaceCulling = false;
    decalMat.zOffset = -6;
    mats.push(decalMat);

    const hoodDecal = MeshBuilder.CreatePlane(
      `${uid}_dec_hood`,
      { width: m.hoodSize, height: m.hoodSize * 1.15 },
      scene,
    );
    hoodDecal.rotation.x = Math.PI / 2 + m.hoodPitch;
    hoodDecal.position.set(0, m.hoodY + 0.03, m.hoodZ);
    hoodDecal.material = decalMat;
    hoodDecal.parent = extrasHolder;
    meshes.push(hoodDecal);

    const rearDecal = MeshBuilder.CreatePlane(
      `${uid}_dec_rear`,
      { width: m.rearDecalSize, height: m.rearDecalSize },
      scene,
    );
    rearDecal.rotation.x = Math.PI / 2;
    rearDecal.position.set(0, m.rearDecalY + 0.02, m.rearDecalZ);
    rearDecal.material = decalMat;
    rearDecal.parent = extrasHolder;
    meshes.push(rearDecal);

    for (const sx of [-1, 1]) {
      const doorDecal = MeshBuilder.CreatePlane(
        `${uid}_dec_door_${sx}`,
        { width: 0.56, height: 0.3 },
        scene,
      );
      doorDecal.position.set(sx * (m.doorX + 0.025), m.doorY + 0.01, m.doorZ);
      doorDecal.rotation.y = sx > 0 ? -Math.PI / 2 : Math.PI / 2;
      doorDecal.material = decalMat;
      doorDecal.parent = extrasHolder;
      meshes.push(doorDecal);
    }
  }

  // Instantiate 4 Detailed Custom 3D Wheels
  const wheelCoords: { x: number; y: number; z: number; isFront: boolean; isLeft: boolean }[] = [
    { x: m.trackHalfX, y: m.wheelRadius, z: m.wheelBaseFrontZ, isFront: true, isLeft: true },
    { x: -m.trackHalfX, y: m.wheelRadius, z: m.wheelBaseFrontZ, isFront: true, isLeft: false },
    { x: m.trackHalfX, y: m.wheelRadius, z: m.wheelBaseRearZ, isFront: false, isLeft: true },
    { x: -m.trackHalfX, y: m.wheelRadius, z: m.wheelBaseRearZ, isFront: false, isLeft: false },
  ];

  wheelCoords.forEach((wc, wi) => {
    const steerPivot = new TransformNode(`${uid}_wsteer_${wi}`, scene);
    steerPivot.position.set(wc.x, wc.y, wc.z);
    steerPivot.parent = wheelHolder;
    if (wc.isFront) wheelSteers.push(steerPivot);

    const spinPivot = new TransformNode(`${uid}_wspin_${wi}`, scene);
    spinPivot.parent = steerPivot;
    wheelSpins.push({ node: spinPivot, isFront: wc.isFront, radius: m.wheelRadius });

    buildDetailedWheel(
      scene,
      spinPivot,
      steerPivot,
      config.wheelId,
      m.wheelRadius,
      m.wheelWidth,
      wc.isLeft,
      rubberMat,
      rimMat,
      darkRimMat,
      chromeMat,
      caliperMat,
      futureGlowMat,
      `${uid}_w${wi}`,
      meshes,
      useOutlines,
      lowDetail,
    );
  });

  // Special Finish Visual Effect Orbs/Underglow
  if (
    !lowDetail &&
    (config.paintFinish === 'pearlescent' ||
      config.paintFinish === 'galaxy' ||
      config.paintFinish === 'neon_carbon' ||
      config.paintFinish === 'chrome')
  ) {
    const glowHex =
      config.paintFinish === 'galaxy'
        ? '#A855F7'
        : config.paintFinish === 'pearlescent'
          ? '#F472B6'
          : config.paintFinish === 'chrome'
            ? '#E2E8F0'
            : config.bodyColor;

    const fxMat = new StandardMaterial(`${uid}_pfx_m`, scene);
    fxMat.diffuseColor = Color3.FromHexString(glowHex);
    fxMat.emissiveColor = Color3.FromHexString(glowHex);
    fxMat.alpha = 0.85;
    fxMat.disableLighting = true;
    mats.push(fxMat);

    if (config.paintFinish === 'neon_carbon' || config.paintFinish === 'galaxy') {
      for (const sx of [-1, 1]) {
        const ug = MeshBuilder.CreateBox(
          `${uid}_ug_${sx}`,
          { width: 0.08, height: 0.04, depth: m.bodyLength * 0.68 },
          scene,
        );
        ug.position.set(sx * (m.bodyWidth * 0.44), 0.14, 0);
        ug.material = fxMat;
        ug.parent = extrasHolder;
        meshes.push(ug);
      }
    }

    for (let i = 0; i < 4; i++) {
      const sparkle = MeshBuilder.CreatePolyhedron(
        `${uid}_spk_${i}`,
        { type: 1, size: 0.065 },
        scene,
      );
      const basePos = new Vector3(
        (i % 2 === 0 ? 1 : -1) * (m.bodyWidth * 0.56),
        0.52 + (i % 2) * 0.25,
        i < 2 ? 0.65 : -0.65,
      );
      sparkle.position.copyFrom(basePos);
      sparkle.material = fxMat;
      sparkle.parent = extrasHolder;
      paintEffectOrbs.push({ mesh: sparkle, basePos, phase: i * 1.57 });
      meshes.push(sparkle);
    }
  }

  // Shield Bubble Mesh
  const shieldMat = new StandardMaterial(`${uid}_shield_m`, scene);
  shieldMat.diffuseColor = Color3.FromHexString('#06B6D4');
  shieldMat.emissiveColor = Color3.FromHexString('#38BDF8');
  shieldMat.alpha = 0.34;
  shieldMat.backFaceCulling = false;
  mats.push(shieldMat);

  const shieldBubble = MeshBuilder.CreateSphere(
    `${uid}_shield`,
    { diameterX: 2.35, diameterY: 1.75, diameterZ: 3.7, segments: 14 },
    scene,
  );
  shieldBubble.position.y = 0.72;
  shieldBubble.material = shieldMat;
  shieldBubble.parent = bodyPivot;
  shieldBubble.isVisible = false;
  meshes.push(shieldBubble);

  // Repair Rotating Gears Group
  const repairGroup = new TransformNode(`${uid}_repair_grp`, scene);
  repairGroup.position.y = 1.65;
  repairGroup.parent = bodyPivot;
  const gearMat = new StandardMaterial(`${uid}_gear_m`, scene);
  gearMat.diffuseColor = Color3.FromHexString('#22C55E');
  gearMat.emissiveColor = Color3.FromHexString('#4ADE80');
  mats.push(gearMat);
  for (let i = 0; i < 3; i++) {
    const ang = (i / 3) * Math.PI * 2;
    const gear = MeshBuilder.CreateTorus(
      `${uid}_gear_${i}`,
      { diameter: 0.42, thickness: 0.1, tessellation: 8 },
      scene,
    );
    gear.position.set(Math.cos(ang) * 0.75, 0, Math.sin(ang) * 0.75);
    gear.rotation.x = Math.PI / 2;
    gear.material = gearMat;
    gear.parent = repairGroup;
    meshes.push(gear);
  }
  repairGroup.setEnabled(false);

  // Exhaust Boost Flame Cones
  const flameMat = new StandardMaterial(`${uid}_flame_m`, scene);
  flameMat.diffuseColor = Color3.FromHexString(trailMeta.color);
  flameMat.emissiveColor = Color3.FromHexString(trailMeta.color);
  flameMat.disableLighting = true;
  mats.push(flameMat);
  for (const side of [-1, 1]) {
    const cone = MeshBuilder.CreateCylinder(
      `${uid}_flame_${side}`,
      { height: 0.85, diameterTop: 0.02, diameterBottom: 0.22, tessellation: 10 },
      scene,
    );
    cone.rotation.x = -Math.PI / 2;
    cone.position.set(side * m.exhaustSpreadX, m.exhaustY, m.exhaustZ - 0.36);
    cone.material = flameMat;
    cone.parent = extrasHolder;
    cone.isVisible = false;
    boostFlames.push(cone);
    meshes.push(cone);
  }

  // Customized Driving Trail Orbs
  const trailMat = new StandardMaterial(`${uid}_trail_m`, scene);
  trailMat.diffuseColor = Color3.FromHexString(trailMeta.color);
  trailMat.emissiveColor = Color3.FromHexString(trailMeta.color);
  trailMat.alpha = 0.78;
  trailMat.disableLighting = true;
  mats.push(trailMat);

  for (let i = 0; i < 6; i++) {
    const orb = MeshBuilder.CreateSphere(
      `${uid}_trail_${i}`,
      { diameter: 0.28 - i * 0.032, segments: 6 },
      scene,
    );
    orb.material = trailMat;
    orb.parent = bodyPivot;
    orb.isVisible = false;
    trailOrbs.push({ mesh: orb, phase: i * 0.17 });
    meshes.push(orb);
  }

  const rig: BabylonCarRig = {
    root,
    bodyPivot,
    modelHolder,
    extrasHolder,
    wheelHolder,
    driverRig,
    steeringWheel,
    policeLights,
    wheelSpins,
    wheelSteers,
    shieldBubble,
    repairGroup,
    boostFlames,
    trailOrbs,
    paintEffectOrbs,
    meshes,
    mats,
    textures,
    config,
    driverSkin,
    trailColor: trailMeta.color,
    wheelPhase: 0,
    prevSpeed: 0,
    suspDip: 0,
    disposed: false,
    updateState: ({
      speed,
      steer,
      drifting,
      turboTimer,
      shieldTimer,
      hitTimer,
      repairTimer,
      destroyedTimer,
      invulnTimer,
      time,
      dt,
      pitch,
      roll,
      suspOffset,
      slipRatio,
    }) => {
      if (rig.disposed) return;

      const safeDt = Math.max(0.001, Math.min(0.05, dt));

      rig.wheelPhase += (speed / Math.max(0.24, m.wheelRadius)) * safeDt;
      for (const ws of rig.wheelSpins) {
        ws.node.rotation.x = rig.wheelPhase;
      }
      for (const st of rig.wheelSteers) {
        st.rotation.y = steer * 0.85;
      }

      if (rig.steeringWheel) {
        rig.steeringWheel.rotation.z = -steer * 1.65;
      }

      if (rig.driverRig && !rig.driverRig.disposed) {
        updateBabylonAnimalPose(rig.driverRig, 'drive', time, safeDt, 0);
        rig.driverRig.root.rotation.z = -steer * 0.22;
      }

      for (const sp of rig.paintEffectOrbs) {
        sp.mesh.rotation.y += safeDt * 2.8;
        sp.mesh.position.y = sp.basePos.y + Math.sin(time * 3.4 + sp.phase) * 0.08;
        const scl = 0.75 + 0.35 * Math.sin(time * 4.5 + sp.phase);
        sp.mesh.scaling.setAll(scl);
      }

      if (rig.policeLights) {
        const alt = Math.floor(time * 9) % 2 === 0;
        rig.policeLights.red.scaling.setAll(alt ? 1.16 : 0.84);
        rig.policeLights.blue.scaling.setAll(alt ? 0.84 : 1.16);
      }

      if (shieldTimer > 0) {
        rig.shieldBubble.isVisible = true;
        const pulse = 1 + Math.sin(time * 8) * 0.04;
        rig.shieldBubble.scaling.setAll(pulse);
        rig.shieldBubble.rotation.y += safeDt * 1.4;
      } else {
        rig.shieldBubble.isVisible = false;
      }

      if (repairTimer > 0) {
        rig.repairGroup.setEnabled(true);
        rig.repairGroup.rotation.y += safeDt * 5.2;
      } else {
        rig.repairGroup.setEnabled(false);
      }

      const showTurbo = turboTimer > 0 && destroyedTimer <= 0;
      for (const fl of rig.boostFlames) {
        fl.isVisible = showTurbo;
        if (showTurbo) {
          fl.scaling.y = 0.85 + Math.sin(time * 36) * 0.3;
        }
      }

      const showTrail =
        (Math.abs(speed) > 7 || (slipRatio ?? 0) > 0.35 || drifting) && destroyedTimer <= 0;
      for (let i = 0; i < rig.trailOrbs.length; i++) {
        const orb = rig.trailOrbs[i];
        orb.mesh.isVisible = showTrail;
        if (showTrail) {
          const cycle = (time * 3.8 + orb.phase) % 1;
          const sideOff =
            (i % 2 === 0 ? -m.exhaustSpreadX : m.exhaustSpreadX) + Math.sin(time * 12 + i) * 0.05;
          orb.mesh.position.set(
            sideOff,
            m.exhaustY + cycle * 0.28,
            m.exhaustZ - cycle * (showTurbo ? 2.4 : 1.45),
          );
          const s = Math.max(0.15, (1 - cycle) * (showTurbo ? 1.45 : 0.95));
          orb.mesh.scaling.setAll(s);
          if (rig.config.trailId === 'rainbow' && orb.mesh.material instanceof StandardMaterial) {
            const hue = ((time * 2 + i * 0.2) % 1) * Math.PI * 2;
            orb.mesh.material.diffuseColor.set(
              0.5 + 0.5 * Math.sin(hue),
              0.5 + 0.5 * Math.sin(hue + 2.1),
              0.5 + 0.5 * Math.sin(hue + 4.2),
            );
            orb.mesh.material.emissiveColor.copyFrom(orb.mesh.material.diffuseColor);
          }
        }
      }

      const speedAccel = Math.max(-25, Math.min(25, (speed - rig.prevSpeed) / safeDt));
      rig.prevSpeed = speed;

      if (destroyedTimer > 0) {
        rig.bodyPivot.rotation.z = Math.sin(time * 14) * 0.35 + 0.38;
        rig.bodyPivot.rotation.x = Math.cos(time * 10) * 0.22;
        rig.bodyPivot.position.y += (0.14 - rig.bodyPivot.position.y) * Math.min(1, safeDt * 12);
      } else {
        const hasTelemetry = pitch !== undefined || roll !== undefined;
        const targetRoll = hasTelemetry
          ? (roll ?? 0) + (hitTimer > 0 ? Math.sin(time * 36) * 0.14 : 0)
          : steer * (drifting ? 0.11 : 0.06) + (hitTimer > 0 ? Math.sin(time * 36) * 0.14 : 0);
        const accelPitch = -speedAccel * 0.0022;
        const targetPitch =
          hitTimer > 0
            ? Math.cos(time * 34) * 0.09
            : hasTelemetry
              ? (pitch ?? 0)
              : showTurbo
                ? -0.04
                : Math.max(-0.04, Math.min(0.04, accelPitch));

        rig.bodyPivot.rotation.z += (targetRoll - rig.bodyPivot.rotation.z) * Math.min(1, safeDt * 14);
        rig.bodyPivot.rotation.x += (targetPitch - rig.bodyPivot.rotation.x) * Math.min(1, safeDt * 14);

        const targetSuspY = suspOffset !== undefined ? Math.max(-0.08, Math.min(0.12, suspOffset)) : rig.suspDip;
        rig.suspDip *= Math.pow(0.02, safeDt);
        rig.bodyPivot.position.y += (targetSuspY - rig.bodyPivot.position.y) * Math.min(1, safeDt * 16);
      }

      const blinkHide = invulnTimer > 0 && Math.floor(time * 14) % 2 === 0;
      rig.modelHolder.setEnabled(!blinkHide);
      rig.wheelHolder.setEnabled(!blinkHide);
    },
    dispose: () => {
      rig.disposed = true;
      driverRig.dispose();
      root.dispose(false, false);
      for (const msh of meshes) {
        if (!msh.isDisposed()) msh.dispose();
      }
      for (const mt of mats) mt.dispose();
      for (const t of textures) t.dispose();
    },
  };

  return rig;
}

import {
  Color3,
  Color4,
  DynamicTexture,
  Mesh,
  MeshBuilder,
  PBRMaterial,
  Quaternion,
  Scene,
  ShadowGenerator,
  StandardMaterial,
  TransformNode,
  Vector3,
  VertexData,
} from '@babylonjs/core';
import {
  CIRCUIT_BOOST_PADS,
  CIRCUIT_FINISH_SAMPLE_IDX,
  CIRCUIT_RAMPS,
  CIRCUIT_SAMPLES,
  TrackSample,
} from '../shared/circuitMap.ts';
import type { CarChaosMatchState, GraphicsQuality } from '../shared/types.ts';

function buildRibbonRoadMesh(
  name: string,
  samples: TrackSample[],
  closed: boolean,
  lateralPadding: number,
  yOffset: number,
  uvRepeatPerMeter: number,
  scene: Scene,
): Mesh {
  const count = closed ? samples.length + 1 : samples.length;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i < count; i++) {
    const s = samples[i % samples.length];
    const hw = s.halfWidth + lateralPadding;
    const lx = s.pos.x - s.right.x * hw;
    const lz = s.pos.z - s.right.z * hw;
    const rx = s.pos.x + s.right.x * hw;
    const rz = s.pos.z + s.right.z * hw;
    const y = s.pos.y + yOffset;
    const vCoord = (i === samples.length ? samples[samples.length - 1].s + 3 : s.s) * uvRepeatPerMeter;

    positions.push(lx, y, lz, rx, y, rz);
    uvs.push(0, vCoord, 1, vCoord);
  }

  for (let i = 0; i < count - 1; i++) {
    const b0 = i * 2;
    const b1 = b0 + 1;
    const t0 = b0 + 2;
    const t1 = b0 + 3;
    indices.push(b0, t0, b1, b1, t0, t1);
  }

  const normals: number[] = [];
  VertexData.ComputeNormals(positions, indices, normals);
  const vd = new VertexData();
  vd.positions = positions;
  vd.indices = indices;
  vd.normals = normals;
  vd.uvs = uvs;

  const mesh = new Mesh(name, scene);
  vd.applyToMesh(mesh);
  return mesh;
}

function buildDeckSkirtRibbon(
  name: string,
  samples: TrackSample[],
  sideSign: -1 | 1,
  lateralOffset: number,
  skirtDepth: number,
  scene: Scene,
): Mesh {
  const count = samples.length + 1;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i < count; i++) {
    const s = samples[i % samples.length];
    const hw = s.halfWidth + lateralOffset;
    const wx = s.pos.x + s.right.x * sideSign * hw;
    const wz = s.pos.z + s.right.z * sideSign * hw;
    const yTop = s.pos.y - 0.04;
    const yBot = Math.min(-2.2, s.pos.y - skirtDepth);
    const v = (i === samples.length ? samples[samples.length - 1].s + 3 : s.s) * 0.2;
    positions.push(wx, yBot, wz, wx, yTop, wz);
    uvs.push(0, v, 1, v);
  }

  for (let i = 0; i < count - 1; i++) {
    const b0 = i * 2;
    const t0 = b0 + 1;
    const b1 = b0 + 2;
    const t1 = b0 + 3;
    if (sideSign > 0) {
      indices.push(b0, t0, b1, b1, t0, t1);
    } else {
      indices.push(b0, b1, t0, b1, t1, t0);
    }
  }

  const normals: number[] = [];
  VertexData.ComputeNormals(positions, indices, normals);
  const vd = new VertexData();
  vd.positions = positions;
  vd.indices = indices;
  vd.normals = normals;
  vd.uvs = uvs;

  const mesh = new Mesh(name, scene);
  vd.applyToMesh(mesh);
  return mesh;
}

function buildGuardrailRibbon(
  name: string,
  samples: TrackSample[],
  closed: boolean,
  sideSign: -1 | 1,
  wallHeight: number,
  scene: Scene,
): Mesh {
  const count = closed ? samples.length + 1 : samples.length;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i < count; i++) {
    const s = samples[i % samples.length];
    const hw = s.halfWidth + 0.42;
    const wx = s.pos.x + s.right.x * sideSign * hw;
    const wz = s.pos.z + s.right.z * sideSign * hw;
    const yBot = s.pos.y + 0.14;
    const yTop = s.pos.y + wallHeight;
    const v = (i === samples.length ? samples[samples.length - 1].s + 3 : s.s) * 0.28;

    positions.push(wx, yBot, wz, wx, yTop, wz);
    uvs.push(0, v, 1, v);
  }

  for (let i = 0; i < count - 1; i++) {
    const b0 = i * 2;
    const t0 = b0 + 1;
    const b1 = b0 + 2;
    const t1 = b0 + 3;
    if (sideSign > 0) {
      indices.push(b0, t0, b1, b1, t0, t1);
    } else {
      indices.push(b0, b1, t0, b1, t1, t0);
    }
  }

  const normals: number[] = [];
  VertexData.ComputeNormals(positions, indices, normals);
  const vd = new VertexData();
  vd.positions = positions;
  vd.indices = indices;
  vd.normals = normals;
  vd.uvs = uvs;

  const mesh = new Mesh(name, scene);
  vd.applyToMesh(mesh);
  return mesh;
}

/**
 * Upright planar quad oriented explicitly in right-handed space:
 * facing = -1 -> faces -Z (oncoming drivers moving +Z)
 * facing = +1 -> faces +Z (reverse view)
 */
function createBannerSignQuad(
  name: string,
  width: number,
  height: number,
  facing: -1 | 1,
  scene: Scene,
): Mesh {
  const hw = width * 0.5;
  const hh = height * 0.5;
  // Viewer looking +Z at facing=-1: viewer's Left is +X, viewer's Right is -X
  // Viewer looking -Z at facing=+1: viewer's Left is -X, viewer's Right is +X
  const lx = facing < 0 ? hw : -hw;
  const rx = facing < 0 ? -hw : hw;
  const positions = [
    lx, -hh, 0, // BL
    rx, -hh, 0, // BR
    rx, hh, 0,  // TR
    lx, hh, 0,  // TL
  ];
  const uvs = [0, 0, 1, 0, 1, 1, 0, 1];
  const indices = [0, 1, 2, 0, 2, 3];
  const normals = [
    0, 0, facing,
    0, 0, facing,
    0, 0, facing,
    0, 0, facing,
  ];
  const vd = new VertexData();
  vd.positions = positions;
  vd.uvs = uvs;
  vd.indices = indices;
  vd.normals = normals;
  const mesh = new Mesh(name, scene);
  vd.applyToMesh(mesh);
  return mesh;
}

/**
 * Ground boost pad quad facing +Y, with v=1 at +Z (ahead in driving direction).
 */
function createGroundForwardQuad(
  name: string,
  width: number,
  depth: number,
  scene: Scene,
): Mesh {
  const hw = width * 0.5;
  const hd = depth * 0.5;
  // Driver faces +Z: Left is +X, Right is -X
  const positions = [
    hw, 0, -hd,  // near-left (u=0, v=0)
    -hw, 0, -hd, // near-right (u=1, v=0)
    -hw, 0, hd,  // far-right (u=1, v=1)
    hw, 0, hd,   // far-left (u=0, v=1)
  ];
  const uvs = [0, 0, 1, 0, 1, 1, 0, 1];
  const indices = [0, 1, 2, 0, 2, 3];
  const normals = [0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0];
  const vd = new VertexData();
  vd.positions = positions;
  vd.uvs = uvs;
  vd.indices = indices;
  vd.normals = normals;
  const mesh = new Mesh(name, scene);
  vd.applyToMesh(mesh);
  return mesh;
}

/**
 * Explicit wedge launch ramp rising from y=0 at z=-length/2 to y=height at z=+length/2 (+Z forward).
 */
function createRampWedgeMesh(
  name: string,
  width: number,
  length: number,
  height: number,
  scene: Scene,
): Mesh {
  const hw = width * 0.5;
  const hl = length * 0.5;

  // Non-indexed flat faces so slope UVs & crisp edges are distortion-free
  const positions = [
    // Sloped Top Deck (near-left, near-right, far-right, far-left)
    hw, 0.02, -hl,
    -hw, 0.02, -hl,
    -hw, height, hl,
    hw, height, hl,

    // Vertical Back Wall (at +hl facing +Z)
    -hw, 0, hl,
    hw, 0, hl,
    hw, height, hl,
    -hw, height, hl,

    // Left Side Triangle (+hw facing +X)
    hw, 0, -hl,
    hw, height, hl,
    hw, 0, hl,

    // Right Side Triangle (-hw facing -X)
    -hw, 0, -hl,
    -hw, 0, hl,
    -hw, height, hl,
  ];

  const uvs = [
    // Top Deck: chevron points toward +Z (v=1)
    0, 0, 1, 0, 1, 1, 0, 1,
    // Back wall (edge strip)
    0, 0, 1, 0, 1, 0.15, 0, 0.15,
    // Left side
    0, 0, 0.1, 1, 0.1, 0,
    // Right side
    0, 0, 0.1, 0, 0.1, 1,
  ];

  const indices = [
    0, 1, 2, 0, 2, 3,
    4, 5, 6, 4, 6, 7,
    8, 9, 10,
    11, 12, 13,
  ];

  const normals: number[] = [];
  VertexData.ComputeNormals(positions, indices, normals);
  const vd = new VertexData();
  vd.positions = positions;
  vd.uvs = uvs;
  vd.indices = indices;
  vd.normals = normals;
  const mesh = new Mesh(name, scene);
  vd.applyToMesh(mesh);
  return mesh;
}

function makeTerrainTexture(scene: Scene): DynamicTexture {
  const tex = new DynamicTexture('circuit_grass_tex', { width: 512, height: 512 }, scene, true);
  const ctx = tex.getContext() as CanvasRenderingContext2D;
  ctx.fillStyle = '#2E7D32';
  ctx.fillRect(0, 0, 512, 512);

  for (let y = 0; y < 512; y += 64) {
    ctx.fillStyle = (y / 64) % 2 === 0 ? 'rgba(74, 222, 128, 0.13)' : 'rgba(20, 83, 45, 0.14)';
    ctx.fillRect(0, y, 512, 64);
  }
  for (let i = 0; i < 1600; i++) {
    const x = (i * 89) % 512;
    const y = (i * 157) % 512;
    ctx.fillStyle =
      i % 3 === 0
        ? 'rgba(134, 239, 172, 0.18)'
        : i % 3 === 1
          ? 'rgba(22, 101, 52, 0.22)'
          : 'rgba(120, 53, 15, 0.08)';
    ctx.fillRect(x, y, 3, 4);
  }
  tex.wrapU = 1;
  tex.wrapV = 1;
  tex.uScale = 32;
  tex.vScale = 32;
  tex.update();
  return tex;
}

function makeGravelVergeTexture(scene: Scene): DynamicTexture {
  const tex = new DynamicTexture('circuit_gravel_tex', { width: 256, height: 256 }, scene, true);
  const ctx = tex.getContext() as CanvasRenderingContext2D;
  ctx.fillStyle = '#94A3B8';
  ctx.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 900; i++) {
    const x = (i * 53) % 256;
    const y = (i * 113) % 256;
    ctx.fillStyle = i % 2 === 0 ? 'rgba(226, 232, 240, 0.26)' : 'rgba(51, 65, 85, 0.25)';
    ctx.fillRect(x, y, 3, 3);
  }
  ctx.fillStyle = 'rgba(34, 197, 94, 0.22)';
  ctx.fillRect(0, 0, 18, 256);
  ctx.fillRect(238, 0, 18, 256);
  tex.wrapU = 1;
  tex.wrapV = 1;
  tex.update();
  return tex;
}

function makeAsphaltTexture(scene: Scene): DynamicTexture {
  const tex = new DynamicTexture('circuit_road_tex', { width: 512, height: 512 }, scene, true);
  const ctx = tex.getContext() as CanvasRenderingContext2D;
  ctx.fillStyle = '#27303F';
  ctx.fillRect(0, 0, 512, 512);

  for (let i = 0; i < 1800; i++) {
    ctx.fillStyle =
      i % 2 === 0 ? 'rgba(255,255,255,0.055)' : 'rgba(10,15,28,0.12)';
    ctx.fillRect((i * 73) % 512, (i * 139) % 512, 2, 3);
  }

  const gLeft = ctx.createLinearGradient(110, 0, 210, 0);
  gLeft.addColorStop(0, 'rgba(15,23,42,0)');
  gLeft.addColorStop(0.5, 'rgba(15,23,42,0.28)');
  gLeft.addColorStop(1, 'rgba(15,23,42,0)');
  ctx.fillStyle = gLeft;
  ctx.fillRect(110, 0, 100, 512);

  const gRight = ctx.createLinearGradient(300, 0, 400, 0);
  gRight.addColorStop(0, 'rgba(15,23,42,0)');
  gRight.addColorStop(0.5, 'rgba(15,23,42,0.28)');
  gRight.addColorStop(1, 'rgba(15,23,42,0)');
  ctx.fillStyle = gRight;
  ctx.fillRect(300, 0, 100, 512);

  for (let y = 0; y < 512; y += 64) {
    const col = (y / 64) % 2 === 0 ? '#DC2626' : '#F8FAFC';
    ctx.fillStyle = col;
    ctx.fillRect(0, y, 26, 64);
    ctx.fillRect(486, y, 26, 64);
  }

  ctx.fillStyle = '#F8FAFC';
  ctx.fillRect(28, 0, 8, 512);
  ctx.fillRect(476, 0, 8, 512);

  ctx.fillStyle = 'rgba(241, 245, 249, 0.72)';
  for (let y = 18; y < 512; y += 128) {
    ctx.fillRect(251, y, 10, 68);
  }

  tex.wrapU = 1;
  tex.wrapV = 1;
  tex.update();
  return tex;
}

function makeGuardrailTexture(scene: Scene): DynamicTexture {
  const tex = new DynamicTexture('circuit_rail_tex', { width: 128, height: 256 }, scene, true);
  const ctx = tex.getContext() as CanvasRenderingContext2D;
  ctx.fillStyle = '#CBD5E1';
  ctx.fillRect(0, 0, 128, 256);

  ctx.fillStyle = '#94A3B8';
  ctx.fillRect(22, 0, 16, 256);
  ctx.fillRect(62, 0, 16, 256);

  for (let y = 0; y < 256; y += 64) {
    ctx.fillStyle = (y / 64) % 2 === 0 ? '#EF4444' : '#F8FAFC';
    ctx.fillRect(92, y, 36, 64);
  }

  tex.wrapU = 1;
  tex.wrapV = 1;
  tex.update();
  return tex;
}

function makeCheckeredFinishTexture(scene: Scene): DynamicTexture {
  const tex = new DynamicTexture('circuit_finish_tex', { width: 512, height: 192 }, scene, false);
  const ctx = tex.getContext() as CanvasRenderingContext2D;
  const cell = 32;
  for (let r = 0; r < 6; r++) {
    for (let c = 0; c < 16; c++) {
      ctx.fillStyle = (r + c) % 2 === 0 ? '#FFFFFF' : '#0F172A';
      ctx.fillRect(c * cell, r * cell, cell, cell);
    }
  }
  tex.update();
  return tex;
}

function makeBannerSignTexture(scene: Scene, title: string, accentHex: string): DynamicTexture {
  const tex = new DynamicTexture(`banner_${title}_${Math.random()}`, { width: 512, height: 128 }, scene, false);
  const ctx = tex.getContext() as CanvasRenderingContext2D;
  ctx.fillStyle = '#0F172A';
  ctx.fillRect(0, 0, 512, 128);
  ctx.fillStyle = accentHex;
  ctx.fillRect(0, 0, 512, 16);
  ctx.fillRect(0, 112, 512, 16);

  ctx.fillStyle = '#FFFFFF';
  ctx.font = '900 52px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(title, 256, 66);
  tex.update();
  return tex;
}

function makeBoostPadTexture(scene: Scene): DynamicTexture {
  const tex = new DynamicTexture('circuit_boost_tex', { width: 256, height: 256 }, scene, false);
  const ctx = tex.getContext() as CanvasRenderingContext2D;
  ctx.fillStyle = '#0284C7';
  ctx.fillRect(0, 0, 256, 256);

  // Subtle vertical speed lanes
  ctx.fillStyle = '#0369A1';
  ctx.fillRect(28, 0, 200, 256);

  // Bright cyan borders
  ctx.fillStyle = '#67E8F9';
  ctx.fillRect(0, 0, 18, 256);
  ctx.fillRect(238, 0, 18, 256);

  // Three sharp forward chevrons pointing UP (v=1 = +Z forward)
  const drawChevron = (tipY: number, color: string) => {
    ctx.strokeStyle = color;
    ctx.lineWidth = 22;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(48, tipY + 56);
    ctx.lineTo(128, tipY);
    ctx.lineTo(208, tipY + 56);
    ctx.stroke();
  };
  drawChevron(24, '#FACC15');
  drawChevron(104, '#67E8F9');
  drawChevron(184, '#FACC15');
  tex.wrapU = 1;
  tex.wrapV = 1;
  tex.update();
  return tex;
}

function makeRampTexture(scene: Scene): DynamicTexture {
  const tex = new DynamicTexture('circuit_ramp_tex', { width: 256, height: 256 }, scene, false);
  const ctx = tex.getContext() as CanvasRenderingContext2D;
  ctx.fillStyle = '#F59E0B';
  ctx.fillRect(0, 0, 256, 256);

  ctx.fillStyle = '#0F172A';
  for (let y = 0; y < 256; y += 32) {
    if ((y / 32) % 2 === 0) {
      ctx.fillRect(0, y, 26, 32);
      ctx.fillRect(230, y, 26, 32);
    }
  }
  ctx.strokeStyle = '#FEF08A';
  ctx.lineWidth = 20;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (const ty of [38, 128]) {
    ctx.beginPath();
    ctx.moveTo(64, ty + 78);
    ctx.lineTo(128, ty);
    ctx.lineTo(192, ty + 78);
    ctx.stroke();
  }
  tex.update();
  return tex;
}

function makeQuestionTexture(scene: Scene): DynamicTexture {
  const tex = new DynamicTexture('circuit_qbox_tex', { width: 128, height: 128 }, scene, false);
  const ctx = tex.getContext() as CanvasRenderingContext2D;
  const g = ctx.createLinearGradient(0, 0, 128, 128);
  g.addColorStop(0, '#FACC15');
  g.addColorStop(1, '#EA580C');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  ctx.strokeStyle = '#1C0D06';
  ctx.lineWidth = 10;
  ctx.strokeRect(5, 5, 118, 118);
  ctx.fillStyle = '#FFFFFF';
  ctx.font = 'bold 84px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('?', 64, 68);
  tex.update();
  return tex;
}

function isClearOfTrack(x: number, z: number, extraMargin = 10): boolean {
  for (let i = 0; i < CIRCUIT_SAMPLES.length; i++) {
    const sp = CIRCUIT_SAMPLES[i];
    const minDist = sp.halfWidth + extraMargin;
    const dx = x - sp.pos.x;
    const dz = z - sp.pos.z;
    if (dx * dx + dz * dz < minDist * minDist) return false;
  }
  return true;
}

interface ItemBoxVisual {
  root: TransformNode;
  cube: Mesh;
  ring: Mesh;
}

interface ProjectileVisual {
  root: TransformNode;
  flame: Mesh;
  ring: Mesh | null;
}

interface LightningVisual {
  disc: Mesh;
  ring: Mesh;
  boltGroup: TransformNode;
}

interface ShockwaveVisual {
  torus: Mesh;
  disc: Mesh;
}

export class BabylonCircuitWorldBuilder {
  private meshes: Mesh[] = [];
  private nodes: TransformNode[] = [];
  private mats: (StandardMaterial | PBRMaterial)[] = [];
  private textures: DynamicTexture[] = [];

  private boostPadMeshes: Mesh[] = [];
  private boostTexRef: DynamicTexture | null = null;
  private gantryLightMeshes: Mesh[] = [];
  private gantryRedMat: StandardMaterial | null = null;
  private gantryGreenMat: StandardMaterial | null = null;

  private itemBoxPool: Map<string, ItemBoxVisual> = new Map();
  private projectilePool: Map<string, ProjectileVisual> = new Map();
  private freeHomingProjectiles: ProjectileVisual[] = [];
  private freeLightProjectiles: ProjectileVisual[] = [];
  private lightningPool: Map<string, LightningVisual> = new Map();
  private freeLightnings: LightningVisual[] = [];
  private shockwavePool: Map<string, ShockwaveVisual> = new Map();
  private freeShockwaves: ShockwaveVisual[] = [];
  private lowQualityMode = false;

  private sceneRef: Scene | null = null;
  private qBoxMat: StandardMaterial | null = null;
  private qRingMat: StandardMaterial | null = null;
  private homingMat: StandardMaterial | null = null;
  private lightRocketMat: StandardMaterial | null = null;
  private rocketFinMat: StandardMaterial | null = null;
  private rocketFlameMat: StandardMaterial | null = null;
  private warnMat: StandardMaterial | null = null;
  private warnRingMat: StandardMaterial | null = null;
  private boltMat: StandardMaterial | null = null;
  private shockMat: StandardMaterial | null = null;
  private shockDiscMat: StandardMaterial | null = null;

  public buildCircuitWorld(
    scene: Scene,
    quality: GraphicsQuality,
    isSoftwareGl: boolean,
    shadowGen?: ShadowGenerator | null,
  ): void {
    this.dispose(scene);
    this.sceneRef = scene;
    const isLow = quality === 'low' || isSoftwareGl;
    this.lowQualityMode = isLow;
    const propLodDist = quality === 'low' ? 150 : quality === 'medium' ? 225 : 310;
    const structLodDist = quality === 'low' ? 220 : quality === 'medium' ? 330 : 440;
    const staticFreezeMats: (StandardMaterial | PBRMaterial)[] = [];

    const makeSurfaceMat = (
      name: string,
      opts: {
        hex?: string;
        tex?: DynamicTexture;
        metallic?: number;
        roughness?: number;
        alpha?: number;
        backFaceCulling?: boolean;
      },
    ): StandardMaterial | PBRMaterial => {
      if (isLow) {
        const mat = new StandardMaterial(name, scene);
        if (opts.tex) mat.diffuseTexture = opts.tex;
        if (opts.hex) mat.diffuseColor = Color3.FromHexString(opts.hex);
        mat.specularColor = new Color3(0.08, 0.08, 0.08);
        if (opts.alpha !== undefined) mat.alpha = opts.alpha;
        if (opts.backFaceCulling === false) mat.backFaceCulling = false;
        this.mats.push(mat);
        staticFreezeMats.push(mat);
        return mat;
      }
      const mat = new PBRMaterial(name, scene);
      if (opts.tex) mat.albedoTexture = opts.tex;
      if (opts.hex) mat.albedoColor = Color3.FromHexString(opts.hex);
      mat.metallic = opts.metallic ?? 0.05;
      mat.roughness = opts.roughness ?? 0.82;
      if (opts.alpha !== undefined) mat.alpha = opts.alpha;
      if (opts.backFaceCulling === false) mat.backFaceCulling = false;
      this.mats.push(mat);
      staticFreezeMats.push(mat);
      return mat;
    };

    // Bright Alpine Grand Prix Sky & Soft Aerial Perspective Fog
    scene.clearColor = new Color4(0.45, 0.76, 0.98, 1);
    scene.fogMode = isSoftwareGl ? Scene.FOGMODE_NONE : Scene.FOGMODE_LINEAR;
    scene.fogColor = Color3.FromHexString('#BFDBFE');
    scene.fogStart = 340;
    scene.fogEnd = 780;

    // 1. Lush Procedural Meadow Terrain covering the full 2,650m Grand Prix complex
    const grassTex = makeTerrainTexture(scene);
    grassTex.uScale = 48;
    grassTex.vScale = 48;
    const gravelTex = makeGravelVergeTexture(scene);
    const roadTex = makeAsphaltTexture(scene);
    const railTex = makeGuardrailTexture(scene);
    const finishTex = makeCheckeredFinishTexture(scene);
    const boostTex = makeBoostPadTexture(scene);
    this.boostTexRef = boostTex;
    const rampTex = makeRampTexture(scene);
    const qTex = makeQuestionTexture(scene);
    this.textures.push(grassTex, gravelTex, roadTex, railTex, finishTex, boostTex, rampTex, qTex);

    const groundMat = makeSurfaceMat('circuit_grass_m', {
      tex: grassTex,
      metallic: 0.02,
      roughness: 0.94,
    });

    const ground = MeshBuilder.CreateGround('circuit_ground', { width: 1280, height: 1280 }, scene);
    ground.position.set(110, -1.8, 35);
    ground.material = groundMat;
    ground.receiveShadows = quality !== 'low';
    ground.freezeWorldMatrix();
    this.meshes.push(ground);

    // 2. Track Surface, Gravel Verge & Viaduct Structure
    const vergeMat = makeSurfaceMat('circuit_verge_m', {
      tex: gravelTex,
      metallic: 0.02,
      roughness: 0.9,
    });
    const roadMat = makeSurfaceMat('circuit_road_m', {
      tex: roadTex,
      metallic: 0.05,
      roughness: 0.72,
    });
    const concreteMat = makeSurfaceMat('circuit_conc_m', {
      hex: '#94A3B8',
      metallic: 0.06,
      roughness: 0.85,
    });
    const railMat = makeSurfaceMat('circuit_rail_m', {
      tex: railTex,
      metallic: 0.35,
      roughness: 0.48,
      backFaceCulling: false,
    });
    const postMat = makeSurfaceMat('circuit_post_m', {
      hex: '#334155',
      metallic: 0.65,
      roughness: 0.42,
    });

    const vergeMesh = buildRibbonRoadMesh('circuit_verge', CIRCUIT_SAMPLES, true, 3.2, -0.05, 0.08, scene);
    vergeMesh.material = vergeMat;
    vergeMesh.receiveShadows = quality !== 'low';
    vergeMesh.freezeWorldMatrix();
    this.meshes.push(vergeMesh);

    const skirtL = buildDeckSkirtRibbon('circuit_skirt_l', CIRCUIT_SAMPLES, -1, 0.82, 2.2, scene);
    const skirtR = buildDeckSkirtRibbon('circuit_skirt_r', CIRCUIT_SAMPLES, 1, 0.82, 2.2, scene);
    skirtL.material = concreteMat;
    skirtR.material = concreteMat;
    skirtL.freezeWorldMatrix();
    skirtR.freezeWorldMatrix();
    this.meshes.push(skirtL, skirtR);

    const mainRoad = buildRibbonRoadMesh('circuit_main_road', CIRCUIT_SAMPLES, true, 0.35, 0, 0.07, scene);
    mainRoad.material = roadMat;
    mainRoad.receiveShadows = quality !== 'low';
    mainRoad.freezeWorldMatrix();
    this.meshes.push(mainRoad);

    const railL = buildGuardrailRibbon('circuit_rail_l', CIRCUIT_SAMPLES, true, -1, 1.05, scene);
    const railR = buildGuardrailRibbon('circuit_rail_r', CIRCUIT_SAMPLES, true, 1, 1.05, scene);
    railL.material = railMat;
    railR.material = railMat;
    railL.freezeWorldMatrix();
    railR.freezeWorldMatrix();
    this.meshes.push(railL, railR);

    // Viaduct Support Piers & Steel Guardrail I-Posts
    for (let i = 0; i < CIRCUIT_SAMPLES.length; i += 6) {
      const s = CIRCUIT_SAMPLES[i];
      if (s.pos.y > 0.75 && i % 12 === 0) {
        const pierHeight = s.pos.y + 2.2;
        for (const sx of [-1, 1]) {
          const pier = MeshBuilder.CreateCylinder(
            `viaduct_pier_${i}_${sx}`,
            { height: pierHeight, diameter: 1.45, tessellation: isLow ? 7 : 10 },
            scene,
          );
          pier.position.set(
            s.pos.x + s.right.x * sx * (s.halfWidth * 0.62),
            s.pos.y - pierHeight * 0.5 - 0.1,
            s.pos.z + s.right.z * sx * (s.halfWidth * 0.62),
          );
          pier.material = concreteMat;
          pier.addLODLevel(structLodDist, null);
          pier.freezeWorldMatrix();
          this.meshes.push(pier);
        }
        const cap = MeshBuilder.CreateBox(
          `viaduct_cap_${i}`,
          { width: s.halfWidth * 1.8, height: 0.55, depth: 1.6 },
          scene,
        );
        cap.position.set(s.pos.x, s.pos.y - 0.35, s.pos.z);
        cap.rotation.y = Math.atan2(s.dir.x, s.dir.z);
        cap.material = concreteMat;
        cap.addLODLevel(structLodDist, null);
        cap.freezeWorldMatrix();
        this.meshes.push(cap);
      }

      if (quality !== 'low') {
        for (const sx of [-1, 1]) {
          const post = MeshBuilder.CreateBox(
            `rail_post_${i}_${sx}`,
            { width: 0.22, height: 1.25, depth: 0.22 },
            scene,
          );
          const offset = s.halfWidth + 0.52;
          post.position.set(
            s.pos.x + s.right.x * sx * offset,
            s.pos.y + 0.52,
            s.pos.z + s.right.z * sx * offset,
          );
          post.rotation.y = Math.atan2(s.dir.x, s.dir.z);
          post.material = postMat;
          post.addLODLevel(propLodDist, null);
          post.freezeWorldMatrix();
          this.meshes.push(post);
        }
      }
    }

    // 3. Checkered Start/Finish Line + Starting Grid + Properly Oriented Gantry Sign
    const finishSample = CIRCUIT_SAMPLES[CIRCUIT_FINISH_SAMPLE_IDX];
    const finishYaw = Math.atan2(finishSample.dir.x, finishSample.dir.z);

    const finishMat = new StandardMaterial('circuit_fin_m', scene);
    finishMat.diffuseTexture = finishTex;
    finishMat.specularColor = Color3.Black();
    this.mats.push(finishMat);

    const finStrip = MeshBuilder.CreateBox(
      'circuit_fin_strip',
      { width: finishSample.halfWidth * 1.9, height: 0.04, depth: 3.4 },
      scene,
    );
    finStrip.position.set(finishSample.pos.x, finishSample.pos.y + 0.025, finishSample.pos.z);
    finStrip.rotation.y = finishYaw;
    finStrip.material = finishMat;
    this.meshes.push(finStrip);

    const gridMat = new StandardMaterial('grid_paint_m', scene);
    gridMat.diffuseColor = Color3.FromHexString('#F8FAFC');
    gridMat.specularColor = Color3.Black();
    this.mats.push(gridMat);
    for (let slot = 0; slot < 8; slot++) {
      const row = Math.floor(slot / 2);
      const col = slot % 2;
      const lat = col === 0 ? -3.4 : 3.4;
      const backDist = 5.5 + row * 5.8;
      const gx = finishSample.pos.x - finishSample.dir.x * backDist + finishSample.right.x * lat;
      const gz = finishSample.pos.z - finishSample.dir.z * backDist + finishSample.right.z * lat;
      const bar = MeshBuilder.CreateBox(`grid_box_${slot}`, { width: 2.3, height: 0.03, depth: 0.32 }, scene);
      bar.position.set(gx, finishSample.pos.y + 0.025, gz);
      bar.rotation.y = finishYaw;
      bar.material = gridMat;
      this.meshes.push(bar);
    }

    const finArch = new TransformNode('circuit_fin_arch', scene);
    finArch.position.set(finishSample.pos.x, finishSample.pos.y, finishSample.pos.z);
    finArch.rotation.y = finishYaw;
    this.nodes.push(finArch);

    const gantryRedSideMat = new PBRMaterial('gantry_pillar_m', scene);
    gantryRedSideMat.albedoColor = Color3.FromHexString('#DC2626');
    gantryRedSideMat.metallic = 0.45;
    gantryRedSideMat.roughness = 0.38;

    const bannerSignTex = makeBannerSignTexture(scene, 'CAR CHAOS GP', '#FACC15');
    this.textures.push(bannerSignTex);
    const bannerSignMat = new StandardMaterial('gantry_banner_m', scene);
    bannerSignMat.diffuseTexture = bannerSignTex;
    bannerSignMat.emissiveColor = new Color3(0.24, 0.24, 0.24);

    this.gantryRedMat = new StandardMaterial('gantry_light_red', scene);
    this.gantryRedMat.diffuseColor = Color3.FromHexString('#EF4444');
    this.gantryRedMat.emissiveColor = Color3.FromHexString('#FF2222');

    this.gantryGreenMat = new StandardMaterial('gantry_light_green', scene);
    this.gantryGreenMat.diffuseColor = Color3.FromHexString('#22C55E');
    this.gantryGreenMat.emissiveColor = Color3.FromHexString('#10B981');

    this.mats.push(gantryRedSideMat, bannerSignMat, this.gantryRedMat, this.gantryGreenMat);

    for (const sx of [-1, 1]) {
      const groundDrop = Math.max(0, finishSample.pos.y + 1.85);
      const colH = 8.6 + groundDrop;
      const tower = MeshBuilder.CreateCylinder(
        `arch_post_${sx}`,
        { height: colH, diameter: 1.05, tessellation: 12 },
        scene,
      );
      tower.position.set(sx * (finishSample.halfWidth + 1.05), 8.6 - colH * 0.5, 0);
      tower.material = gantryRedSideMat;
      tower.parent = finArch;
      this.meshes.push(tower);
    }

    const gantryW = finishSample.halfWidth * 2 + 2.9;
    const gantryBeam = MeshBuilder.CreateBox(
      'arch_banner_frame',
      { width: gantryW, height: 2.0, depth: 0.95 },
      scene,
    );
    gantryBeam.position.set(0, 7.9, 0);
    gantryBeam.material = postMat;
    gantryBeam.parent = finArch;
    this.meshes.push(gantryBeam);

    // Explicit upright front (-Z facing grid racers) & back (+Z) sign quads
    for (const faceDir of [-1, 1] as const) {
      const quad = createBannerSignQuad(`arch_sign_${faceDir}`, gantryW - 0.6, 1.85, faceDir, scene);
      quad.position.set(0, 7.9, faceDir * 0.5);
      quad.material = bannerSignMat;
      quad.parent = finArch;
      this.meshes.push(quad);
    }

    const podBar = MeshBuilder.CreateBox('gantry_light_pod', { width: 5.6, height: 0.72, depth: 0.55 }, scene);
    podBar.position.set(0, 6.45, 0);
    podBar.material = postMat;
    podBar.parent = finArch;
    this.meshes.push(podBar);

    this.gantryLightMeshes = [];
    for (let li = 0; li < 5; li++) {
      const bulb = MeshBuilder.CreateSphere(`gantry_bulb_${li}`, { diameter: 0.48, segments: 10 }, scene);
      bulb.position.set(-2.0 + li * 1.0, 6.45, -0.3);
      bulb.material = this.gantryRedMat;
      bulb.parent = finArch;
      this.meshes.push(bulb);
      this.gantryLightMeshes.push(bulb);
    }

    // 4. Sponsor Arches along the Circuit (with grounded pillars & crisp sign quads)
    const sponsorDefs = [
      { frac: 0.21, title: 'TURBO VIADUCT', color: '#38BDF8' },
      { frac: 0.52, title: 'NITRO SECTOR', color: '#F97316' },
      { frac: 0.76, title: 'APEX STADIUM', color: '#22C55E' },
    ];
    for (const sp of sponsorDefs) {
      const s = CIRCUIT_SAMPLES[Math.floor(sp.frac * CIRCUIT_SAMPLES.length) % CIRCUIT_SAMPLES.length];
      const yaw = Math.atan2(s.dir.x, s.dir.z);
      const arch = new TransformNode(`spon_${sp.title}`, scene);
      arch.position.set(s.pos.x, s.pos.y, s.pos.z);
      arch.rotation.y = yaw;
      this.nodes.push(arch);

      const tex = makeBannerSignTexture(scene, sp.title, sp.color);
      this.textures.push(tex);
      const mat = new StandardMaterial(`spon_m_${sp.title}`, scene);
      mat.diffuseTexture = tex;
      mat.emissiveColor = new Color3(0.2, 0.2, 0.2);
      this.mats.push(mat);

      const groundDrop = Math.max(0, s.pos.y + 1.9);
      const colH = 7.2 + groundDrop;
      for (const sx of [-1, 1]) {
        const p = MeshBuilder.CreateCylinder(
          `sp_post_${sp.title}_${sx}`,
          { height: colH, diameter: 0.74, tessellation: 10 },
          scene,
        );
        p.position.set(sx * (s.halfWidth + 1.05), 7.2 - colH * 0.5, 0);
        p.material = postMat;
        p.parent = arch;
        this.meshes.push(p);
      }

      const signW = s.halfWidth * 2 + 2.5;
      const signFrame = MeshBuilder.CreateBox(
        `sp_frame_${sp.title}`,
        { width: signW, height: 1.55, depth: 0.7 },
        scene,
      );
      signFrame.position.set(0, 6.8, 0);
      signFrame.material = postMat;
      signFrame.parent = arch;
      this.meshes.push(signFrame);

      for (const faceDir of [-1, 1] as const) {
        const q = createBannerSignQuad(`sp_sign_${sp.title}_${faceDir}`, signW - 0.5, 1.42, faceDir, scene);
        q.position.set(0, 6.8, faceDir * 0.37);
        q.material = mat;
        q.parent = arch;
        this.meshes.push(q);
      }
    }

    // Tunnel Aero Truss Arches over East Valley Straight (frac ~0.31..0.35, columns anchored to terrain)
    const tunnelGlowMat = new StandardMaterial('tunnel_glow_m', scene);
    tunnelGlowMat.diffuseColor = Color3.FromHexString('#38BDF8');
    tunnelGlowMat.emissiveColor = Color3.FromHexString('#0284C7');
    tunnelGlowMat.disableLighting = true;
    this.mats.push(tunnelGlowMat);
    for (const frac of [0.31, 0.325, 0.34]) {
      const s = CIRCUIT_SAMPLES[Math.floor(frac * CIRCUIT_SAMPLES.length) % CIRCUIT_SAMPLES.length];
      const yaw = Math.atan2(s.dir.x, s.dir.z);
      const tNode = new TransformNode(`tunnel_${frac}`, scene);
      tNode.position.set(s.pos.x, s.pos.y, s.pos.z);
      tNode.rotation.y = yaw;
      this.nodes.push(tNode);
      const groundDrop = Math.max(0, s.pos.y + 1.9);
      const colH = 6.4 + groundDrop;
      for (const sx of [-1, 1]) {
        const col = MeshBuilder.CreateBox(
          `tun_col_${frac}_${sx}`,
          { width: 0.9, height: colH, depth: 1.8 },
          scene,
        );
        col.position.set(sx * (s.halfWidth + 1.05), 6.4 - colH * 0.5, 0);
        col.material = postMat;
        col.parent = tNode;
        this.meshes.push(col);
      }
      const roof = MeshBuilder.CreateBox(`tun_roof_${frac}`, { width: s.halfWidth * 2 + 3.0, height: 0.8, depth: 2.1 }, scene);
      roof.position.set(0, 6.4, 0);
      roof.material = postMat;
      roof.parent = tNode;
      this.meshes.push(roof);

      const strip = MeshBuilder.CreateBox(`tun_str_${frac}`, { width: s.halfWidth * 2 + 0.6, height: 0.16, depth: 0.3 }, scene);
      strip.position.set(0, 5.95, 0);
      strip.material = tunnelGlowMat;
      strip.parent = tNode;
      this.meshes.push(strip);
    }

    // 5. Pit Lane & Paddock Complex + Spectator Grandstands (strictly outside track shoulders)
    const pitWallMat = makeSurfaceMat('pit_wall_m', { hex: '#F1F5F9', metallic: 0.1, roughness: 0.75 });
    const pitRoofMat = makeSurfaceMat('pit_roof_m', { hex: '#1E293B', metallic: 0.4, roughness: 0.45 });
    const pitAccentMat = makeSurfaceMat('pit_acc_m', { hex: '#EF4444', metallic: 0.2, roughness: 0.5 });

    const paddock = new TransformNode('paddock_complex', scene);
    paddock.position.set(-30, -1.8, -12);
    this.nodes.push(paddock);

    const mainBuilding = MeshBuilder.CreateBox('paddock_bldg', { width: 10, height: 6.5, depth: 56 }, scene);
    mainBuilding.position.set(0, 3.25, 0);
    mainBuilding.material = pitWallMat;
    mainBuilding.parent = paddock;
    mainBuilding.addLODLevel(structLodDist, null);
    mainBuilding.freezeWorldMatrix();
    this.meshes.push(mainBuilding);

    const canopy = MeshBuilder.CreateBox('paddock_canopy', { width: 13.5, height: 0.8, depth: 58 }, scene);
    canopy.position.set(1.5, 6.7, 0);
    canopy.material = pitRoofMat;
    canopy.parent = paddock;
    canopy.addLODLevel(structLodDist, null);
    canopy.freezeWorldMatrix();
    this.meshes.push(canopy);

    const roofStripe = MeshBuilder.CreateBox('paddock_stripe', { width: 1.0, height: 0.9, depth: 58 }, scene);
    roofStripe.position.set(7.8, 6.7, 0);
    roofStripe.material = pitAccentMat;
    roofStripe.parent = paddock;
    roofStripe.addLODLevel(structLodDist, null);
    roofStripe.freezeWorldMatrix();
    this.meshes.push(roofStripe);

    for (let bay = -2; bay <= 2; bay++) {
      const shutter = MeshBuilder.CreateBox(`pit_bay_${bay}`, { width: 0.5, height: 3.6, depth: 7.4 }, scene);
      shutter.position.set(5.1, 1.8, bay * 10.5);
      shutter.material = postMat;
      shutter.parent = paddock;
      shutter.addLODLevel(propLodDist, null);
      shutter.freezeWorldMatrix();
      this.meshes.push(shutter);
    }

    const standMat = makeSurfaceMat('stand_tier_m', { hex: '#2563EB', metallic: 0.15, roughness: 0.65 });

    const buildGrandstandAt = (x: number, y: number, z: number, rotY: number, tag: string) => {
      if (!isClearOfTrack(x, z, 11.5)) return;
      const stand = new TransformNode(`grandstand_${tag}`, scene);
      stand.position.set(x, y, z);
      stand.rotation.y = rotY;
      this.nodes.push(stand);
      for (let tier = 0; tier < 4; tier++) {
        const step = MeshBuilder.CreateBox(
          `st_tier_${tag}_${tier}`,
          { width: 2.2, height: 1.2 + tier * 1.1, depth: 22 },
          scene,
        );
        step.position.set(tier * 2.1, (1.2 + tier * 1.1) * 0.5, 0);
        step.material = tier % 2 === 0 ? standMat : pitWallMat;
        step.parent = stand;
        step.addLODLevel(structLodDist, null);
        step.freezeWorldMatrix();
        this.meshes.push(step);
      }
      const roof = MeshBuilder.CreateBox(`st_roof_${tag}`, { width: 9.5, height: 0.45, depth: 23 }, scene);
      roof.position.set(3.2, 7.6, 0);
      roof.rotation.z = 0.14;
      roof.material = pitRoofMat;
      roof.parent = stand;
      roof.addLODLevel(structLodDist, null);
      roof.freezeWorldMatrix();
      this.meshes.push(roof);
    };

    buildGrandstandAt(26, -1.8, -28, 0, 'main_1');
    buildGrandstandAt(26, -1.8, 16, 0, 'main_2');
    buildGrandstandAt(468, -1.8, 288, -Math.PI * 0.28, 'stadium_1');
    buildGrandstandAt(-246, -1.8, 286, Math.PI * 0.85, 'alpine_1');

    // Clean, intentionally designed stadium floodlight towers safely clear of track limits
    const floodSpots: [number, number, number][] = [
      [25, -86, -Math.PI * 0.5],
      [-26, -86, Math.PI * 0.5],
      [24, 58, -Math.PI * 0.5],
      [448, 232, -Math.PI * 0.72],
    ];
    floodSpots.forEach(([fx, fz, fRot], fi) => {
      if (!isClearOfTrack(fx, fz, 10.5)) return;
      const tower = new TransformNode(`flood_tower_${fi}`, scene);
      tower.position.set(fx, -1.8, fz);
      tower.rotation.y = fRot;
      this.nodes.push(tower);
      const pole = MeshBuilder.CreateCylinder(`ft_pole_${fi}`, { height: 14, diameter: 0.65, tessellation: isLow ? 7 : 10 }, scene);
      pole.position.y = 7;
      pole.material = postMat;
      pole.parent = tower;
      pole.addLODLevel(structLodDist, null);
      pole.freezeWorldMatrix();
      const head = MeshBuilder.CreateBox(`ft_head_${fi}`, { width: 3.6, height: 1.2, depth: 0.5 }, scene);
      head.position.set(0, 14.2, 0.35);
      head.rotation.x = 0.28;
      head.material = postMat;
      head.parent = tower;
      head.addLODLevel(structLodDist, null);
      head.freezeWorldMatrix();
      const lampBar = MeshBuilder.CreateBox(`ft_lamp_${fi}`, { width: 3.1, height: 0.72, depth: 0.18 }, scene);
      lampBar.position.set(0, 14.15, 0.62);
      lampBar.rotation.x = 0.28;
      lampBar.material = tunnelGlowMat;
      lampBar.parent = tower;
      lampBar.addLODLevel(structLodDist, null);
      lampBar.freezeWorldMatrix();
      this.meshes.push(pole, head, lampBar);
    });

    // 6. Scenic Infield Alpine Lake
    const waterMat = makeSurfaceMat('circuit_lake_m', {
      hex: '#0EA5E9',
      metallic: 0.35,
      roughness: 0.12,
      alpha: 0.88,
    });
    const shoreMat = makeSurfaceMat('circuit_shore_m', {
      hex: '#D6B88C',
      metallic: 0.02,
      roughness: 0.92,
    });
    const dockMat = makeSurfaceMat('circuit_dock_m', {
      hex: '#78350F',
      metallic: 0.05,
      roughness: 0.88,
    });

    const shoreDisc = MeshBuilder.CreateDisc('lake_shore', { radius: 66, tessellation: isLow ? 20 : 32 }, scene);
    shoreDisc.rotation.x = Math.PI / 2;
    shoreDisc.scaling.set(1.25, 0.95, 1);
    shoreDisc.position.set(164, -1.72, 26);
    shoreDisc.material = shoreMat;
    shoreDisc.freezeWorldMatrix();
    this.meshes.push(shoreDisc);

    const lakeWater = MeshBuilder.CreateDisc('lake_water', { radius: 59, tessellation: isLow ? 20 : 32 }, scene);
    lakeWater.rotation.x = Math.PI / 2;
    lakeWater.scaling.set(1.2, 0.9, 1);
    lakeWater.position.set(164, -1.62, 26);
    lakeWater.material = waterMat;
    lakeWater.freezeWorldMatrix();
    this.meshes.push(lakeWater);

    if (isClearOfTrack(116, 62, 16)) {
      const dock = MeshBuilder.CreateBox('lake_dock', { width: 4.0, height: 0.35, depth: 16 }, scene);
      dock.position.set(116, -1.35, 62);
      dock.rotation.y = Math.PI * 0.25;
      dock.material = dockMat;
      dock.addLODLevel(propLodDist, null);
      dock.freezeWorldMatrix();
      this.meshes.push(dock);
    }

    // 7. Vibrant Neon Boost Pads & Solid Sloped Launch Ramps (strictly aligned & fog-proof)
    const padMat = new StandardMaterial('circuit_boost_m', scene);
    padMat.diffuseTexture = boostTex;
    padMat.emissiveTexture = boostTex;
    padMat.emissiveColor = Color3.White();
    padMat.disableLighting = true;
    padMat.fogEnabled = false;
    padMat.backFaceCulling = false;
    padMat.zOffset = -4;

    const padRimMat = new StandardMaterial('circuit_boost_rim_m', scene);
    padRimMat.diffuseColor = Color3.FromHexString('#38BDF8');
    padRimMat.emissiveColor = Color3.FromHexString('#06B6D4');
    padRimMat.disableLighting = true;
    padRimMat.fogEnabled = false;
    this.mats.push(padMat, padRimMat);

    for (const bp of CIRCUIT_BOOST_PADS) {
      const bpNode = new TransformNode(`boost_node_${bp.id}`, scene);
      bpNode.position.set(bp.pos.x, bp.pos.y + 0.08, bp.pos.z);
      bpNode.rotationQuaternion = Quaternion.RotationYawPitchRoll(bp.yaw, -Math.atan(bp.slopeY), 0);
      this.nodes.push(bpNode);

      // Glowing neon outer borders (Left & Right) so nothing gray covers the top face
      for (const sx of [-1, 1]) {
        const sideBar = MeshBuilder.CreateBox(
          `boost_bar_${bp.id}_${sx}`,
          { width: 0.24, height: 0.09, depth: 5.2 },
          scene,
        );
        sideBar.position.set(sx * 2.52, 0.02, 0);
        sideBar.material = padRimMat;
        sideBar.parent = bpNode;
        sideBar.alwaysSelectAsActiveMesh = true;
        this.meshes.push(sideBar);
      }

      const pad = createGroundForwardQuad(`boost_${bp.id}`, 4.8, 5.1, scene);
      pad.position.set(0, 0.04, 0);
      pad.material = padMat;
      pad.parent = bpNode;
      pad.alwaysSelectAsActiveMesh = true;
      this.meshes.push(pad);
      this.boostPadMeshes.push(pad);
    }

    const rampMat = new StandardMaterial('circuit_ramp_m', scene);
    rampMat.diffuseTexture = rampTex;
    rampMat.emissiveTexture = rampTex;
    rampMat.emissiveColor = new Color3(0.42, 0.42, 0.42);
    rampMat.specularColor = new Color3(0.18, 0.18, 0.18);
    rampMat.backFaceCulling = false;
    rampMat.fogEnabled = false;

    const rampSideRailMat = new StandardMaterial('circuit_ramp_rail_m', scene);
    rampSideRailMat.diffuseColor = Color3.FromHexString('#FACC15');
    rampSideRailMat.emissiveColor = Color3.FromHexString('#F59E0B');
    rampSideRailMat.disableLighting = true;
    rampSideRailMat.fogEnabled = false;
    this.mats.push(rampMat, rampSideRailMat);

    for (const rp of CIRCUIT_RAMPS) {
      const rampNode = new TransformNode(`ramp_node_${rp.id}`, scene);
      rampNode.position.set(rp.pos.x, rp.pos.y + 0.04, rp.pos.z);
      rampNode.rotationQuaternion = Quaternion.RotationYawPitchRoll(rp.yaw, -Math.atan(rp.slopeY), 0);
      this.nodes.push(rampNode);

      const wedge = createRampWedgeMesh(`ramp_${rp.id}`, rp.width, rp.length, 1.5, scene);
      wedge.material = rampMat;
      wedge.parent = rampNode;
      wedge.alwaysSelectAsActiveMesh = true;
      this.meshes.push(wedge);

      // Glowing raised side kerbs so the ramp edges always pop visually at long range
      const slopeLen = Math.hypot(rp.length, 1.5);
      const rampAngle = Math.atan2(1.5, rp.length);
      for (const sx of [-1, 1]) {
        const rail = MeshBuilder.CreateBox(
          `ramp_rail_${rp.id}_${sx}`,
          { width: 0.28, height: 0.16, depth: slopeLen },
          scene,
        );
        rail.position.set(sx * (rp.width * 0.5 + 0.1), 0.78, 0);
        rail.rotation.x = -rampAngle;
        rail.material = rampSideRailMat;
        rail.parent = rampNode;
        rail.alwaysSelectAsActiveMesh = true;
        this.meshes.push(rail);
      }
    }

    // 8. Scenery: Multi-Tier Pine Trees, Leafy Oaks, Granite Cliffs & Horizon Mountains
    if (quality !== 'low') {
      const trunkMat = makeSurfaceMat('c_trunk_m', { hex: '#6B3E26', metallic: 0.02, roughness: 0.92 });
      const pineMat = makeSurfaceMat('c_pine_m', { hex: '#14532D', metallic: 0.02, roughness: 0.88 });
      const oakMat = makeSurfaceMat('c_oak_m', { hex: '#22C55E', metallic: 0.02, roughness: 0.86 });
      const rockMat = makeSurfaceMat('c_rock_m', { hex: '#64748B', metallic: 0.05, roughness: 0.9 });
      const peakMat = makeSurfaceMat('c_peak_m', { hex: '#475569', metallic: 0.04, roughness: 0.88 });
      const snowMat = makeSurfaceMat('c_snow_m', { hex: '#F8FAFC', metallic: 0.04, roughness: 0.72 });

      const treeCandidates: [number, number, boolean][] = [
        [48, -96, true], [92, -148, false], [175, -158, true], [268, -142, false],
        [278, -28, true], [285, 82, false], [268, 178, true], [108, 168, false],
        [-52, -112, true], [-76, -34, false], [-78, 52, true], [-224, 62, true],
        [-264, 168, false], [-142, 386, true], [28, 418, false], [202, 378, true],
        [434, 326, false], [508, 134, true], [462, -124, false], [378, -284, true],
        [182, -356, false], [-42, -286, true], [-148, -214, false],
        [-286, 260, true], [330, 388, false], [488, 22, true], [56, -210, true],
      ];

      treeCandidates.forEach(([tx, tz, isPine], idx) => {
        if (!isClearOfTrack(tx, tz, 14)) return;
        const scale = 1.0 + ((idx * 17) % 5) * 0.16;
        const trunk = MeshBuilder.CreateCylinder(
          `c_tr_${idx}`,
          { height: 3.4 * scale, diameter: 0.78 * scale, tessellation: 7 },
          scene,
        );
        trunk.position.set(tx, -1.8 + 1.7 * scale, tz);
        trunk.material = trunkMat;
        trunk.addLODLevel(propLodDist, null);
        trunk.freezeWorldMatrix();
        this.meshes.push(trunk);

        if (isPine) {
          for (let tier = 0; tier < 3; tier++) {
            const cone = MeshBuilder.CreateCylinder(
              `c_pn_${idx}_${tier}`,
              {
                height: (3.2 - tier * 0.45) * scale,
                diameterTop: 0.12,
                diameterBottom: (4.2 - tier * 0.95) * scale,
                tessellation: 8,
              },
              scene,
            );
            cone.position.set(tx, -1.8 + (3.4 + tier * 1.65) * scale, tz);
            cone.material = pineMat;
            cone.addLODLevel(propLodDist, null);
            cone.freezeWorldMatrix();
            this.meshes.push(cone);
          }
        } else {
          const crown = MeshBuilder.CreateSphere(
            `c_lf_${idx}`,
            { diameter: 4.5 * scale, segments: 7 },
            scene,
          );
          crown.position.set(tx, -1.8 + 4.3 * scale, tz);
          crown.scaling.y = 0.85;
          crown.material = oakMat;
          crown.addLODLevel(propLodDist, null);
          crown.freezeWorldMatrix();
          this.meshes.push(crown);
        }
      });

      const rocks: [number, number][] = [
        [136, -182], [312, -56], [318, 178], [-134, 198], [-82, -162], [142, 392],
      ];
      rocks.forEach(([rx, rz], idx) => {
        if (!isClearOfTrack(rx, rz, 14)) return;
        const rock = MeshBuilder.CreatePolyhedron(`c_rock_${idx}`, { type: 1, size: 5.2 + (idx % 3) }, scene);
        rock.position.set(rx, -1.1, rz);
        rock.scaling.set(1.28, 0.92, 1.0);
        rock.material = rockMat;
        rock.addLODLevel(propLodDist, null);
        rock.freezeWorldMatrix();
        this.meshes.push(rock);
      });

      const ringCount = 30;
      for (let m = 0; m < ringCount; m++) {
        const ang = (m / ringCount) * Math.PI * 2;
        const dist = 540 + (m % 3) * 32;
        const mx = 110 + Math.cos(ang) * dist;
        const mz = 35 + Math.sin(ang) * dist;
        const h = 54 + ((m * 13) % 34);
        const mtn = MeshBuilder.CreateCylinder(
          `mtn_${m}`,
          { height: h, diameterTop: 3.4, diameterBottom: 88 + (m % 3) * 18, tessellation: 6 },
          scene,
        );
        mtn.position.set(mx, h * 0.5 - 2.5, mz);
        mtn.rotation.y = ang;
        mtn.material = peakMat;
        mtn.freezeWorldMatrix();
        this.meshes.push(mtn);

        if (h > 62) {
          const cap = MeshBuilder.CreateCylinder(
            `mtn_snow_${m}`,
            { height: h * 0.34, diameterTop: 3.2, diameterBottom: 32, tessellation: 6 },
            scene,
          );
          cap.position.set(mx, h * 0.84 - 2.5, mz);
          cap.rotation.y = ang;
          cap.material = snowMat;
          cap.freezeWorldMatrix();
          this.meshes.push(cap);
        }
      }
    }

    for (const sm of staticFreezeMats) {
      sm.freeze();
    }

    // 9. Shared Materials for Dynamic Item Boxes, Rockets, Lightning & Shockwaves
    this.qBoxMat = new StandardMaterial('pool_qbox_m', scene);
    this.qBoxMat.diffuseTexture = qTex;
    this.qBoxMat.emissiveColor = new Color3(0.35, 0.25, 0.05);

    this.qRingMat = new StandardMaterial('pool_qring_m', scene);
    this.qRingMat.diffuseColor = Color3.FromHexString('#FDE047');
    this.qRingMat.emissiveColor = Color3.FromHexString('#F59E0B');
    this.qRingMat.disableLighting = true;

    this.homingMat = new StandardMaterial('pool_homing_m', scene);
    this.homingMat.diffuseColor = Color3.FromHexString('#EF4444');
    this.homingMat.emissiveColor = Color3.FromHexString('#B91C1C');

    this.lightRocketMat = new StandardMaterial('pool_lrocket_m', scene);
    this.lightRocketMat.diffuseColor = Color3.FromHexString('#F59E0B');
    this.lightRocketMat.emissiveColor = Color3.FromHexString('#D97706');

    this.rocketFinMat = new StandardMaterial('pool_rfin_m', scene);
    this.rocketFinMat.diffuseColor = Color3.FromHexString('#F8FAFC');
    this.rocketFinMat.emissiveColor = Color3.FromHexString('#94A3B8');

    this.rocketFlameMat = new StandardMaterial('pool_rflm_m', scene);
    this.rocketFlameMat.diffuseColor = Color3.FromHexString('#38BDF8');
    this.rocketFlameMat.emissiveColor = Color3.FromHexString('#FACC15');
    this.rocketFlameMat.disableLighting = true;

    this.warnMat = new StandardMaterial('pool_warn_m', scene);
    this.warnMat.diffuseColor = Color3.FromHexString('#FACC15');
    this.warnMat.emissiveColor = Color3.FromHexString('#EF4444');
    this.warnMat.alpha = 0.42;
    this.warnMat.disableLighting = true;

    this.warnRingMat = new StandardMaterial('pool_warn_ring_m', scene);
    this.warnRingMat.diffuseColor = Color3.FromHexString('#FEF08A');
    this.warnRingMat.emissiveColor = Color3.FromHexString('#EF4444');
    this.warnRingMat.disableLighting = true;

    this.boltMat = new StandardMaterial('pool_bolt_m', scene);
    this.boltMat.diffuseColor = Color3.FromHexString('#FEF08A');
    this.boltMat.emissiveColor = Color3.FromHexString('#38BDF8');
    this.boltMat.disableLighting = true;

    this.shockMat = new StandardMaterial('pool_shock_m', scene);
    this.shockMat.diffuseColor = Color3.FromHexString('#8B5CF6');
    this.shockMat.emissiveColor = Color3.FromHexString('#38BDF8');
    this.shockMat.alpha = 0.84;
    this.shockMat.disableLighting = true;

    this.shockDiscMat = new StandardMaterial('pool_shock_disc_m', scene);
    this.shockDiscMat.diffuseColor = Color3.FromHexString('#38BDF8');
    this.shockDiscMat.emissiveColor = Color3.FromHexString('#6366F1');
    this.shockDiscMat.alpha = 0.3;
    this.shockDiscMat.disableLighting = true;

    this.mats.push(
      this.qBoxMat,
      this.qRingMat,
      this.homingMat,
      this.lightRocketMat,
      this.rocketFinMat,
      this.rocketFlameMat,
      this.warnMat,
      this.warnRingMat,
      this.boltMat,
      this.shockMat,
      this.shockDiscMat,
    );
  }

  public updateDynamicCircuitState(
    carChaos: CarChaosMatchState | undefined,
    elapsed: number,
    countdownSec = 0,
  ): void {
    const scene = this.sceneRef;
    if (!scene || scene.isDisposed) return;

    if (this.boostTexRef) {
      this.boostTexRef.vOffset = -((elapsed * 1.85) % 1);
    }
    if (!this.lowQualityMode) {
      for (let i = 0; i < this.boostPadMeshes.length; i++) {
        this.boostPadMeshes[i].scaling.x = 1 + Math.sin(elapsed * 6 + i) * 0.025;
      }
    }

    if (this.gantryLightMeshes.length > 0 && this.gantryRedMat && this.gantryGreenMat) {
      const targetMat = countdownSec > 0 ? this.gantryRedMat : this.gantryGreenMat;
      for (const bulb of this.gantryLightMeshes) {
        if (bulb.material !== targetMat) bulb.material = targetMat;
      }
    }

    if (!carChaos) return;

    // 1. Item Boxes (Cube + Rotating Glow Frame Ring)
    for (const box of carChaos.itemBoxes) {
      let entry = this.itemBoxPool.get(box.id);
      if (!entry) {
        const root = new TransformNode(`ibox_root_${box.id}`, scene);
        const cube = MeshBuilder.CreateBox(`ibox_${box.id}`, { size: 1.25 }, scene);
        cube.material = this.qBoxMat;
        cube.parent = root;
        const ring = MeshBuilder.CreateTorus(
          `ibox_ring_${box.id}`,
          { diameter: 2.15, thickness: 0.09, tessellation: this.lowQualityMode ? 12 : 18 },
          scene,
        );
        ring.material = this.qRingMat;
        ring.parent = root;
        entry = { root, cube, ring };
        this.itemBoxPool.set(box.id, entry);
      }
      entry.root.setEnabled(box.active);
      if (!box.active) continue;
      entry.root.position.set(
        box.pos.x,
        box.pos.y + Math.sin(elapsed * 3.2 + box.pos.x) * 0.2,
        box.pos.z,
      );
      entry.cube.rotation.y = elapsed * 2.2;
      entry.cube.rotation.x = Math.sin(elapsed * 1.8) * 0.22;
      entry.ring.rotation.y = -elapsed * 2.6;
      entry.ring.rotation.z = elapsed * 1.4;
    }

    // 2. Pooled Multi-Part 3D Rockets / Missiles (zero dispose/recreate churn)
    const activeProjIds = new Set(carChaos.projectiles.map((p) => p.id));
    for (const [id, pv] of this.projectilePool.entries()) {
      if (!activeProjIds.has(id)) {
        pv.root.setEnabled(false);
        this.projectilePool.delete(id);
        if (pv.ring) this.freeHomingProjectiles.push(pv);
        else this.freeLightProjectiles.push(pv);
      }
    }
    for (const p of carChaos.projectiles) {
      let pv = this.projectilePool.get(p.id);
      if (!pv) {
        const isHoming = p.kind === 'homing_missile';
        pv = isHoming ? this.freeHomingProjectiles.pop() : this.freeLightProjectiles.pop();
        if (!pv) {
          const uid = `pool_${isHoming ? 'hm' : 'lm'}_${Math.random().toString(36).slice(2, 7)}`;
          const root = new TransformNode(`proj_root_${uid}`, scene);
          const bodyMat = isHoming ? this.homingMat : this.lightRocketMat;

          const body = MeshBuilder.CreateCylinder(
            `proj_body_${uid}`,
            { height: 1.15, diameter: 0.34, tessellation: 10 },
            scene,
          );
          body.rotation.x = Math.PI / 2;
          body.material = bodyMat;
          body.parent = root;

          const nose = MeshBuilder.CreateCylinder(
            `proj_nose_${uid}`,
            { height: 0.55, diameterTop: 0.02, diameterBottom: 0.36, tessellation: 10 },
            scene,
          );
          nose.rotation.x = Math.PI / 2;
          nose.position.z = 0.84;
          nose.material = this.rocketFinMat;
          nose.parent = root;

          for (let fi = 0; fi < 4; fi++) {
            const fin = MeshBuilder.CreateBox(
              `proj_fin_${uid}_${fi}`,
              { width: 0.05, height: 0.34, depth: 0.38 },
              scene,
            );
            const ang = (fi * Math.PI) / 2;
            fin.position.set(Math.sin(ang) * 0.2, Math.cos(ang) * 0.2, -0.42);
            fin.rotation.z = -ang;
            fin.material = this.rocketFinMat;
            fin.parent = root;
          }

          const flame = MeshBuilder.CreateCylinder(
            `proj_flm_${uid}`,
            { height: 0.72, diameterTop: 0.02, diameterBottom: 0.28, tessellation: 8 },
            scene,
          );
          flame.rotation.x = -Math.PI / 2;
          flame.position.z = -0.88;
          flame.material = this.rocketFlameMat;
          flame.parent = root;

          let ring: Mesh | null = null;
          if (isHoming) {
            ring = MeshBuilder.CreateTorus(
              `proj_ring_${uid}`,
              { diameter: 0.65, thickness: 0.06, tessellation: 14 },
              scene,
            );
            ring.material = this.qRingMat;
            ring.parent = root;
          }

          pv = { root, flame, ring };
        } else {
          pv.root.setEnabled(true);
        }
        this.projectilePool.set(p.id, pv);
      }
      pv.root.position.set(p.pos.x, p.pos.y, p.pos.z);
      pv.root.rotation.y = p.yaw;
      pv.flame.scaling.y = 0.8 + Math.sin(elapsed * 42) * 0.35;
      if (pv.ring) {
        pv.ring.rotation.z = elapsed * 6;
      }
    }

    // 3. Pooled Lightning Reticles & Jagged Bolts
    const activeLightIds = new Set(carChaos.lightningStrikes.map((l) => l.id));
    for (const [id, entry] of this.lightningPool.entries()) {
      if (!activeLightIds.has(id)) {
        entry.disc.setEnabled(false);
        entry.ring.setEnabled(false);
        entry.boltGroup.setEnabled(false);
        this.lightningPool.delete(id);
        this.freeLightnings.push(entry);
      }
    }
    for (const lt of carChaos.lightningStrikes) {
      let entry = this.lightningPool.get(lt.id);
      if (!entry) {
        entry = this.freeLightnings.pop();
        if (!entry) {
          const uid = `ltp_${Math.random().toString(36).slice(2, 7)}`;
          const disc = MeshBuilder.CreateDisc(
            `lt_disc_${uid}`,
            { radius: 3.6, tessellation: 20 },
            scene,
          );
          disc.rotation.x = Math.PI / 2;
          disc.material = this.warnMat;

          const ring = MeshBuilder.CreateTorus(
            `lt_ring_${uid}`,
            { diameter: 7.2, thickness: 0.2, tessellation: 20 },
            scene,
          );
          ring.material = this.warnRingMat;

          const boltGroup = new TransformNode(`lt_bolt_${uid}`, scene);
          const offsets = [
            { y: 15, x: 0.6, rx: 0.28 },
            { y: 11, x: -0.5, rx: -0.32 },
            { y: 7, x: 0.45, rx: 0.26 },
            { y: 2.5, x: 0, rx: -0.2 },
          ];
          offsets.forEach((seg, si) => {
            const arm = MeshBuilder.CreateCylinder(
              `lt_seg_${uid}_${si}`,
              { height: 5.2, diameter: 0.45 - si * 0.04, tessellation: 6 },
              scene,
            );
            arm.position.set(seg.x, seg.y, 0);
            arm.rotation.z = seg.rx;
            arm.material = this.boltMat;
            arm.parent = boltGroup;
          });

          entry = { disc, ring, boltGroup };
        } else {
          entry.disc.setEnabled(true);
          entry.ring.setEnabled(true);
        }
        this.lightningPool.set(lt.id, entry);
      }
      entry.disc.position.set(lt.pos.x, lt.pos.y + 0.08, lt.pos.z);
      entry.ring.position.set(lt.pos.x, lt.pos.y + 0.14, lt.pos.z);
      const scaleRad = lt.radius / 3.6;
      const pulse = (0.85 + Math.sin(elapsed * 22) * 0.15) * scaleRad;
      entry.disc.scaling.set(pulse, pulse, 1);
      entry.ring.scaling.set(pulse, 1, pulse);
      entry.boltGroup.setEnabled(lt.triggered);
      entry.boltGroup.position.set(lt.pos.x, lt.pos.y, lt.pos.z);
      entry.boltGroup.rotation.y = elapsed * 14;
    }

    // 4. Pooled Dual-Layer Electric Shockwaves
    const activeSwIds = new Set(carChaos.shockwaves.map((s) => s.id));
    for (const [id, entry] of this.shockwavePool.entries()) {
      if (!activeSwIds.has(id)) {
        entry.torus.setEnabled(false);
        entry.disc.setEnabled(false);
        this.shockwavePool.delete(id);
        this.freeShockwaves.push(entry);
      }
    }
    for (const sw of carChaos.shockwaves) {
      let entry = this.shockwavePool.get(sw.id);
      if (!entry) {
        entry = this.freeShockwaves.pop();
        if (!entry) {
          const uid = `swp_${Math.random().toString(36).slice(2, 7)}`;
          const torus = MeshBuilder.CreateTorus(
            `sw_${uid}`,
            { diameter: 2.0, thickness: 0.24, tessellation: 24 },
            scene,
          );
          torus.material = this.shockMat;

          const disc = MeshBuilder.CreateDisc(
            `sw_d_${uid}`,
            { radius: 1.0, tessellation: 24 },
            scene,
          );
          disc.rotation.x = Math.PI / 2;
          disc.material = this.shockDiscMat;

          entry = { torus, disc };
        } else {
          entry.torus.setEnabled(true);
          entry.disc.setEnabled(true);
        }
        this.shockwavePool.set(sw.id, entry);
      }
      entry.torus.position.set(sw.pos.x, sw.pos.y + 0.22, sw.pos.z);
      entry.torus.scaling.set(sw.radius, 1.2, sw.radius);
      entry.disc.position.set(sw.pos.x, sw.pos.y + 0.12, sw.pos.z);
      entry.disc.scaling.set(sw.radius, sw.radius, 1);
    }
  }

  public dispose(scene?: Scene): void {
    for (const entry of this.itemBoxPool.values()) {
      if (!entry.root.isDisposed()) entry.root.dispose(false, true);
    }
    this.itemBoxPool.clear();
    for (const pv of this.projectilePool.values()) {
      if (!pv.root.isDisposed()) pv.root.dispose(false, true);
    }
    this.projectilePool.clear();
    for (const pv of this.freeHomingProjectiles) {
      if (!pv.root.isDisposed()) pv.root.dispose(false, true);
    }
    this.freeHomingProjectiles = [];
    for (const pv of this.freeLightProjectiles) {
      if (!pv.root.isDisposed()) pv.root.dispose(false, true);
    }
    this.freeLightProjectiles = [];

    for (const entry of this.lightningPool.values()) {
      if (!entry.disc.isDisposed()) entry.disc.dispose();
      if (!entry.ring.isDisposed()) entry.ring.dispose();
      if (!entry.boltGroup.isDisposed()) entry.boltGroup.dispose(false, true);
    }
    this.lightningPool.clear();
    for (const entry of this.freeLightnings) {
      if (!entry.disc.isDisposed()) entry.disc.dispose();
      if (!entry.ring.isDisposed()) entry.ring.dispose();
      if (!entry.boltGroup.isDisposed()) entry.boltGroup.dispose(false, true);
    }
    this.freeLightnings = [];

    for (const entry of this.shockwavePool.values()) {
      if (!entry.torus.isDisposed()) entry.torus.dispose();
      if (!entry.disc.isDisposed()) entry.disc.dispose();
    }
    this.shockwavePool.clear();
    for (const entry of this.freeShockwaves) {
      if (!entry.torus.isDisposed()) entry.torus.dispose();
      if (!entry.disc.isDisposed()) entry.disc.dispose();
    }
    this.freeShockwaves = [];

    this.boostPadMeshes = [];
    this.boostTexRef = null;
    this.gantryLightMeshes = [];
    this.gantryRedMat = null;
    this.gantryGreenMat = null;

    for (const n of this.nodes) if (!n.isDisposed()) n.dispose(false, false);
    this.nodes = [];
    for (const m of this.meshes) if (!m.isDisposed()) m.dispose();
    this.meshes = [];
    for (const mt of this.mats) mt.dispose();
    this.mats = [];
    for (const t of this.textures) t.dispose();
    this.textures = [];

    if (scene && !scene.isDisposed) {
      scene.fogMode = Scene.FOGMODE_NONE;
    }
    this.sceneRef = null;
  }
}

import type { Vec3 } from './types.ts';

export interface TrackControlNode {
  x: number;
  y: number;
  z: number;
  halfWidth: number;
}

export interface TrackSample {
  idx: number;
  s: number; // cumulative arc distance in meters
  t: number; // normalized [0, 1) around lap
  pos: Vec3;
  dir: Vec3; // unit forward tangent along track
  right: Vec3; // unit right normal in XZ plane
  halfWidth: number;
  slopeY: number; // vertical derivative dy/ds
}

export interface TrackBoostPad {
  id: string;
  pos: Vec3;
  yaw: number;
  slopeY: number;
  radius: number;
}

export interface TrackRampDef {
  id: string;
  pos: Vec3;
  yaw: number;
  slopeY: number;
  width: number;
  length: number;
  launchVelY: number;
  boostSpeed: number;
}

export interface TrackObstacleProp {
  id: string;
  kind: 'bumper_pillar' | 'crate_pile' | 'cone_cluster';
  pos: Vec3;
  radius: number;
  moveAxis?: 'x' | 'z';
  moveRange?: number;
  moveSpeed?: number;
  phase?: number;
  color: string;
}

export interface CircuitItemBoxDef {
  id: string;
  pos: Vec3;
}

// ============================================================================
// GRAND PRIX SPEEDWAY SPLINE (22 smooth control points, ~2,650m per lap)
// Long straights, elevated viaduct bridge, canyon tunnel, fast S-chicanes,
// wide sweeping bends, lakeside curves — zero self-intersections.
// ============================================================================
const MAIN_LOOP_CONTROLS: TrackControlNode[] = [
  { x: 0, y: 0.0, z: 125, halfWidth: 11.4 },        // 0: Main Straight Entry
  { x: 0, y: 0.0, z: 0, halfWidth: 11.4 },          // 1: Start / Finish Line
  { x: 0, y: 0.2, z: -175, halfWidth: 11.0 },       // 2: End of Long Start Straight
  { x: 52, y: 2.2, z: -275, halfWidth: 10.6 },      // 3: Turn 1 High-Speed Sweeper
  { x: 155, y: 5.4, z: -316, halfWidth: 10.4 },     // 4: Elevated Viaduct Climb
  { x: 274, y: 6.4, z: -288, halfWidth: 10.2 },     // 5: Viaduct Summit Crest
  { x: 374, y: 4.0, z: -216, halfWidth: 10.2 },     // 6: Tunnel Descent Approach
  { x: 422, y: 1.4, z: -112, halfWidth: 10.4 },     // 7: East Canyon Tunnel Straight
  { x: 368, y: 0.8, z: -14, halfWidth: 10.2 },      // 8: East Chicane Left
  { x: 438, y: 1.8, z: 78, halfWidth: 10.4 },       // 9: East Chicane Right
  { x: 468, y: 3.6, z: 184, halfWidth: 10.4 },      // 10: Outer Stadium Bend
  { x: 404, y: 4.2, z: 286, halfWidth: 10.6 },      // 11: Grandstand Sweeper
  { x: 304, y: 2.4, z: 334, halfWidth: 10.4 },      // 12: South Back-Straight Entry
  { x: 212, y: 1.0, z: 278, halfWidth: 10.2 },      // 13: Lakeside S-Curve 1
  { x: 132, y: 0.9, z: 348, halfWidth: 10.4 },      // 14: Lakeside S-Curve 2
  { x: 28, y: 2.2, z: 372, halfWidth: 10.6 },       // 15: Southern Panoramic Crest
  { x: -84, y: 4.0, z: 348, halfWidth: 10.4 },      // 16: Alpine Panoramic Bend
  { x: -186, y: 3.0, z: 282, halfWidth: 10.4 },     // 17: West Vista Hilltop
  { x: -242, y: 1.4, z: 184, halfWidth: 10.4 },     // 18: West Valley Hairpin Entry
  { x: -186, y: 0.8, z: 104, halfWidth: 10.4 },     // 19: West Hairpin Apex
  { x: -102, y: 0.4, z: 172, halfWidth: 10.6 },     // 20: Final Parabolica Apex
  { x: -26, y: 0.0, z: 176, halfWidth: 11.0 },      // 21: Final Straight Launch
];

function catmullRom(p0: number, p1: number, p2: number, p3: number, t: number): number {
  const t2 = t * t;
  const t3 = t2 * t;
  return (
    0.5 *
    (2 * p1 +
      (-p0 + p2) * t +
      (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 +
      (-p0 + 3 * p1 - 3 * p2 + p3) * t3)
  );
}

function buildClosedSamples(controls: TrackControlNode[], subPerSeg = 18): {
  samples: TrackSample[];
  totalLength: number;
} {
  const n = controls.length;
  const raw: { pos: Vec3; halfWidth: number }[] = [];
  for (let i = 0; i < n; i++) {
    const c0 = controls[(i - 1 + n) % n];
    const c1 = controls[i];
    const c2 = controls[(i + 1) % n];
    const c3 = controls[(i + 2) % n];
    for (let j = 0; j < subPerSeg; j++) {
      const u = j / subPerSeg;
      raw.push({
        pos: {
          x: catmullRom(c0.x, c1.x, c2.x, c3.x, u),
          y: catmullRom(c0.y, c1.y, c2.y, c3.y, u),
          z: catmullRom(c0.z, c1.z, c2.z, c3.z, u),
        },
        halfWidth: c1.halfWidth + (c2.halfWidth - c1.halfWidth) * u,
      });
    }
  }

  let totalLength = 0;
  const cumS: number[] = [0];
  for (let i = 1; i < raw.length; i++) {
    const a = raw[i - 1].pos;
    const b = raw[i].pos;
    totalLength += Math.hypot(b.x - a.x, b.z - a.z);
    cumS.push(totalLength);
  }
  const closeDist = Math.hypot(
    raw[0].pos.x - raw[raw.length - 1].pos.x,
    raw[0].pos.z - raw[raw.length - 1].pos.z,
  );
  totalLength += closeDist;

  const samples: TrackSample[] = [];
  for (let i = 0; i < raw.length; i++) {
    const prev = raw[(i - 1 + raw.length) % raw.length].pos;
    const next = raw[(i + 1) % raw.length].pos;
    const dx = next.x - prev.x;
    const dy = next.y - prev.y;
    const dz = next.z - prev.z;
    const xzLen = Math.max(0.001, Math.hypot(dx, dz));
    const dirX = dx / xzLen;
    const dirZ = dz / xzLen;
    const rightX = -dirZ;
    const rightZ = dirX;
    samples.push({
      idx: i,
      s: cumS[i],
      t: cumS[i] / totalLength,
      pos: raw[i].pos,
      dir: { x: dirX, y: dy / xzLen, z: dirZ },
      right: { x: rightX, y: 0, z: rightZ },
      halfWidth: raw[i].halfWidth,
      slopeY: dy / xzLen,
    });
  }

  return { samples, totalLength };
}

const SUB_PER_SEG = 18;
const builtMain = buildClosedSamples(MAIN_LOOP_CONTROLS, SUB_PER_SEG);
export const CIRCUIT_SAMPLES: TrackSample[] = builtMain.samples;
export const CIRCUIT_TOTAL_LENGTH: number = builtMain.totalLength;
export const CIRCUIT_SHORTCUT_SAMPLES: TrackSample[] = [];

// Control point 1 is at idx = SUB_PER_SEG -> z = 0 (Start / Finish line)
export const CIRCUIT_FINISH_SAMPLE_IDX = SUB_PER_SEG;
export const CIRCUIT_FINISH_T = CIRCUIT_SAMPLES[CIRCUIT_FINISH_SAMPLE_IDX].t;

// Precomputed minimap bounds and polyline points
let minX = Infinity;
let maxX = -Infinity;
let minZ = Infinity;
let maxZ = -Infinity;
for (const sp of CIRCUIT_SAMPLES) {
  if (sp.pos.x < minX) minX = sp.pos.x;
  if (sp.pos.x > maxX) maxX = sp.pos.x;
  if (sp.pos.z < minZ) minZ = sp.pos.z;
  if (sp.pos.z > maxZ) maxZ = sp.pos.z;
}
export const CIRCUIT_BOUNDS = {
  minX: minX - 28,
  maxX: maxX + 28,
  minZ: minZ - 28,
  maxZ: maxZ + 28,
};

export const CIRCUIT_MINIMAP_POINTS: { x: number; z: number }[] = CIRCUIT_SAMPLES.filter(
  (_, idx) => idx % 3 === 0,
).map((sp) => ({ x: sp.pos.x, z: sp.pos.z }));

export function getMainSampleAtT(tNorm: number): TrackSample {
  const wrapped = ((tNorm % 1) + 1) % 1;
  const idx = Math.floor(wrapped * CIRCUIT_SAMPLES.length) % CIRCUIT_SAMPLES.length;
  return CIRCUIT_SAMPLES[idx];
}

export interface TrackProjection {
  onShortcut: boolean;
  sample: TrackSample;
  signedLateral: number;
  absLateral: number;
  halfWidth: number;
  groundY: number;
  lapProgressT: number;
}

function closestOnSegment(
  px: number,
  pz: number,
  a: TrackSample,
  b: TrackSample,
): { u: number; distSq: number } {
  const vx = b.pos.x - a.pos.x;
  const vz = b.pos.z - a.pos.z;
  const lenSq = vx * vx + vz * vz;
  if (lenSq < 1e-6) return { u: 0, distSq: (px - a.pos.x) ** 2 + (pz - a.pos.z) ** 2 };
  const u = Math.max(0, Math.min(1, ((px - a.pos.x) * vx + (pz - a.pos.z) * vz) / lenSq));
  const qx = a.pos.x + vx * u;
  const qz = a.pos.z + vz * u;
  return { u, distSq: (px - qx) ** 2 + (pz - qz) ** 2 };
}

export function projectToCircuit(
  x: number,
  z: number,
  _prevWasShortcut = false,
  hintIdx?: number,
): TrackProjection {
  const n = CIRCUIT_SAMPLES.length;
  let bestIdx = 0;
  let bestDistSq = Infinity;

  if (hintIdx !== undefined && Number.isFinite(hintIdx)) {
    const center = ((Math.round(hintIdx) % n) + n) % n;
    for (let off = -18; off <= 24; off++) {
      const i = (center + off + n) % n;
      const sp = CIRCUIT_SAMPLES[i].pos;
      const d2 = (x - sp.x) * (x - sp.x) + (z - sp.z) * (z - sp.z);
      if (d2 < bestDistSq) {
        bestDistSq = d2;
        bestIdx = i;
      }
    }
  }

  if (bestDistSq > 220) {
    bestIdx = 0;
    bestDistSq = Infinity;
    for (let i = 0; i < n; i++) {
      const sp = CIRCUIT_SAMPLES[i].pos;
      const d2 = (x - sp.x) * (x - sp.x) + (z - sp.z) * (z - sp.z);
      if (d2 < bestDistSq) {
        bestDistSq = d2;
        bestIdx = i;
      }
    }
  }

  const prevIdx = (bestIdx - 1 + n) % n;
  const nextIdx = (bestIdx + 1) % n;
  const candA = closestOnSegment(x, z, CIRCUIT_SAMPLES[prevIdx], CIRCUIT_SAMPLES[bestIdx]);
  const candB = closestOnSegment(x, z, CIRCUIT_SAMPLES[bestIdx], CIRCUIT_SAMPLES[nextIdx]);

  const sA = candA.distSq <= candB.distSq ? CIRCUIT_SAMPLES[prevIdx] : CIRCUIT_SAMPLES[bestIdx];
  const sB = candA.distSq <= candB.distSq ? CIRCUIT_SAMPLES[bestIdx] : CIRCUIT_SAMPLES[nextIdx];
  const u = candA.distSq <= candB.distSq ? candA.u : candB.u;

  const px = sA.pos.x + (sB.pos.x - sA.pos.x) * u;
  const py = sA.pos.y + (sB.pos.y - sA.pos.y) * u;
  const pz = sA.pos.z + (sB.pos.z - sA.pos.z) * u;

  const dx = sA.dir.x + (sB.dir.x - sA.dir.x) * u;
  const dy = sA.dir.y + (sB.dir.y - sA.dir.y) * u;
  const dz = sA.dir.z + (sB.dir.z - sA.dir.z) * u;
  const xzLen = Math.max(0.001, Math.hypot(dx, dz));
  const dirX = dx / xzLen;
  const dirZ = dz / xzLen;
  const rightX = -dirZ;
  const rightZ = dirX;
  const halfWidth = sA.halfWidth + (sB.halfWidth - sA.halfWidth) * u;

  const segDeltaT = ((sB.t - sA.t) % 1 + 1) % 1;
  const interpT = ((sA.t + segDeltaT * u) % 1 + 1) % 1;

  const sample: TrackSample = {
    idx: bestIdx,
    s: sA.s + (sB.s >= sA.s ? sB.s - sA.s : 3) * u,
    t: interpT,
    pos: { x: px, y: py, z: pz },
    dir: { x: dirX, y: dy / xzLen, z: dirZ },
    right: { x: rightX, y: 0, z: rightZ },
    halfWidth,
    slopeY: dy / xzLen,
  };

  const lat = (x - px) * rightX + (z - pz) * rightZ;

  return {
    onShortcut: false,
    sample,
    signedLateral: lat,
    absLateral: Math.abs(lat),
    halfWidth,
    groundY: py,
    lapProgressT: ((interpT - CIRCUIT_FINISH_T) % 1 + 1) % 1,
  };
}

export interface CircuitSurfaceInfo {
  proj: TrackProjection;
  gripMult: number;
  dragMult: number;
  onCurb: boolean;
  onVerge: boolean;
}

export function sampleCircuitSurface(
  x: number,
  z: number,
  prevWasShortcut = false,
  hintIdx?: number,
): CircuitSurfaceInfo {
  const proj = projectToCircuit(x, z, prevWasShortcut, hintIdx);
  const absLat = proj.absLateral;
  const asphaltEdge = Math.max(3.0, proj.halfWidth - 2.35);
  const curbEdge = Math.max(3.5, proj.halfWidth - 1.55);
  const onVerge = absLat > curbEdge;
  const onCurb = !onVerge && absLat > asphaltEdge;
  const gripMult = onVerge ? 0.68 : onCurb ? 0.85 : 1.0;
  const dragMult = onVerge ? 1.32 : onCurb ? 1.07 : 1.0;
  return { proj, gripMult, dragMult, onCurb, onVerge };
}

// ============================================================================
// BOOST PADS, LAUNCH RAMPS & ITEM BOXES
// ============================================================================
function sampleAtMainFrac(
  frac: number,
  latOffset = 0,
): { pos: Vec3; yaw: number; slopeY: number } {
  const s = getMainSampleAtT(frac);
  return {
    pos: {
      x: s.pos.x + s.right.x * latOffset,
      y: s.pos.y,
      z: s.pos.z + s.right.z * latOffset,
    },
    yaw: Math.atan2(s.dir.x, s.dir.z),
    slopeY: s.slopeY,
  };
}

export const CIRCUIT_BOOST_PADS: TrackBoostPad[] = [
  { id: 'boost_1', ...sampleAtMainFrac(0.08, 0), radius: 3.5 },
  { id: 'boost_2', ...sampleAtMainFrac(0.24, -2.6), radius: 3.5 },
  { id: 'boost_3', ...sampleAtMainFrac(0.41, 2.4), radius: 3.5 },
  { id: 'boost_4', ...sampleAtMainFrac(0.57, 0), radius: 3.5 },
  { id: 'boost_5', ...sampleAtMainFrac(0.73, -2.2), radius: 3.5 },
  { id: 'boost_6', ...sampleAtMainFrac(0.90, 0), radius: 3.5 },
];

export const CIRCUIT_RAMPS: TrackRampDef[] = [
  {
    id: 'ramp_start_straight',
    ...sampleAtMainFrac(0.12, 0),
    width: 7.8,
    length: 6.4,
    launchVelY: 9.2,
    boostSpeed: 25.0,
  },
  {
    id: 'ramp_viaduct',
    ...sampleAtMainFrac(0.27, 0),
    width: 7.8,
    length: 6.4,
    launchVelY: 9.0,
    boostSpeed: 25.0,
  },
  {
    id: 'ramp_east_straight',
    ...sampleAtMainFrac(0.46, 0),
    width: 7.6,
    length: 6.2,
    launchVelY: 8.8,
    boostSpeed: 24.5,
  },
  {
    id: 'ramp_lakeside',
    ...sampleAtMainFrac(0.66, 0),
    width: 7.6,
    length: 6.2,
    launchVelY: 8.8,
    boostSpeed: 24.5,
  },
  {
    id: 'ramp_final',
    ...sampleAtMainFrac(0.84, 0),
    width: 7.6,
    length: 6.2,
    launchVelY: 8.8,
    boostSpeed: 24.5,
  },
];

export const CIRCUIT_OBSTACLES: TrackObstacleProp[] = [];

export function getObstaclePropPos(obs: TrackObstacleProp, _elapsed: number): Vec3 {
  return obs.pos;
}

// Rows of collectible powerup boxes along the extended Grand Prix circuit
export const CIRCUIT_ITEM_BOXES: CircuitItemBoxDef[] = [
  { id: 'box_r1_l', pos: sampleAtMainFrac(0.095, -4.4).pos },
  { id: 'box_r1_c', pos: sampleAtMainFrac(0.095, 0).pos },
  { id: 'box_r1_r', pos: sampleAtMainFrac(0.095, 4.4).pos },

  { id: 'box_r2_l', pos: sampleAtMainFrac(0.22, -4.1).pos },
  { id: 'box_r2_c', pos: sampleAtMainFrac(0.22, 0).pos },
  { id: 'box_r2_r', pos: sampleAtMainFrac(0.22, 4.1).pos },

  { id: 'box_r3_l', pos: sampleAtMainFrac(0.36, -4.1).pos },
  { id: 'box_r3_c', pos: sampleAtMainFrac(0.36, 0).pos },
  { id: 'box_r3_r', pos: sampleAtMainFrac(0.36, 4.1).pos },

  { id: 'box_r4_l', pos: sampleAtMainFrac(0.51, -4.1).pos },
  { id: 'box_r4_c', pos: sampleAtMainFrac(0.51, 0).pos },
  { id: 'box_r4_r', pos: sampleAtMainFrac(0.51, 4.1).pos },

  { id: 'box_r5_l', pos: sampleAtMainFrac(0.63, -4.1).pos },
  { id: 'box_r5_c', pos: sampleAtMainFrac(0.63, 0).pos },
  { id: 'box_r5_r', pos: sampleAtMainFrac(0.63, 4.1).pos },

  { id: 'box_r6_l', pos: sampleAtMainFrac(0.76, -4.0).pos },
  { id: 'box_r6_c', pos: sampleAtMainFrac(0.76, 0).pos },
  { id: 'box_r6_r', pos: sampleAtMainFrac(0.76, 4.0).pos },

  { id: 'box_r7_l', pos: sampleAtMainFrac(0.92, -3.9).pos },
  { id: 'box_r7_r', pos: sampleAtMainFrac(0.92, 3.9).pos },
];

export function getStartGridSlot(slotIdx: number): { pos: Vec3; yaw: number } {
  const row = Math.floor(slotIdx / 2);
  const col = slotIdx % 2 === 0 ? -1 : 1;
  const s =
    CIRCUIT_SAMPLES[
      (CIRCUIT_FINISH_SAMPLE_IDX - 2 - row * 2 + CIRCUIT_SAMPLES.length) % CIRCUIT_SAMPLES.length
    ];
  const lat = col * 3.4;
  return {
    pos: {
      x: s.pos.x + s.right.x * lat,
      y: s.pos.y + 0.08,
      z: s.pos.z + s.right.z * lat,
    },
    yaw: Math.atan2(s.dir.x, s.dir.z),
  };
}

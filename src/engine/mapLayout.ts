export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export const MAP_BOUNDS = {
  minX: -360,
  maxX: 690,
  minZ: -540,
  maxZ: 630,
};

export const ROAD_WIDTH = 14.5;
export const WATER_LEVEL = -1.0;

// ~3.7 km Multi-Corner Scenic Sunset Canyon & Coastal Highway Circuit (car spawns at 0,0,0 facing +Z)
const CIRCUIT_POINTS: Vec3[] = [
  { x: 0, y: 0, z: -135 },
  { x: 0, y: 0, z: 0 },
  { x: 0, y: 0, z: 155 },
  { x: -42, y: 0, z: 270 },   // Sweeping Turn 1 Left
  { x: -168, y: 0, z: 305 },  // West Chicane
  { x: -238, y: 0, z: 408 },  // NW Hairpin
  { x: -145, y: 0, z: 498 },  // NW Ridge Climb
  { x: -12, y: 0, z: 445 },   // Fast Canyon S-Bend
  { x: 98, y: 0, z: 522 },    // Serra Summit Entry
  { x: 235, y: 0, z: 505 },   // Serra Summit Apex (Mirante)
  { x: 318, y: 0, z: 405 },   // Downhill Switchback Right
  { x: 242, y: 0, z: 302 },   // Canyon Hairpin Left
  { x: 388, y: 0, z: 258 },   // Double-Apex Sweeper
  { x: 518, y: 0, z: 326 },   // East Ridge Hairpin
  { x: 568, y: 0, z: 195 },   // Coastal Descent
  { x: 486, y: 0, z: 82 },    // Coastal S-Bend Entry
  { x: 534, y: 0, z: -10 },   // Bridge Approach Curve
  { x: 522, y: 0, z: -56 },   // Coastal Arch Bridge North Entrance
  { x: 518, y: 0, z: -140 },  // Coastal Arch Bridge Center over Bay Channel
  { x: 514, y: 0, z: -224 },  // Coastal Arch Bridge South Exit
  { x: 462, y: 0, z: -335 },  // Fast South Sweeper
  { x: 322, y: 0, z: -372 },  // South Chicane Entry
  { x: 235, y: 0, z: -285 },  // Technical South Apex
  { x: 135, y: 0, z: -398 },  // South Hairpin
  { x: 22, y: 0, z: -428 },   // Long Carousel
  { x: -105, y: 0, z: -345 }, // West South-Loop Apex
  { x: -52, y: 0, z: -225 },  // Final Sweeper onto Pit Straight
];

function catmullCentripetal(p0: Vec3, p1: Vec3, p2: Vec3, p3: Vec3, t: number, tension = 0.45): Vec3 {
  const t2 = t * t;
  const t3 = t2 * t;
  const s = (1 - tension) * 0.5;
  const evalAxis = (a0: number, a1: number, a2: number, a3: number) => {
    const m1 = s * (a2 - a0);
    const m2 = s * (a3 - a1);
    const h00 = 2 * t3 - 3 * t2 + 1;
    const h10 = t3 - 2 * t2 + t;
    const h01 = -2 * t3 + 3 * t2;
    const h11 = t3 - t2;
    return h00 * a1 + h10 * m1 + h01 * a2 + h11 * m2;
  };
  return {
    x: evalAxis(p0.x, p1.x, p2.x, p3.x),
    y: 0,
    z: evalAxis(p0.z, p1.z, p2.z, p3.z),
  };
}

// Build dense arc-length LUT so getSpacedCurvePoints produces uniform distance spacing
const ARC_SAMPLES = 2400;
const ARC_PTS: Vec3[] = [];
const ARC_LEN: number[] = [];
let TOTAL_CIRCUIT_LEN = 0;

(() => {
  const n = CIRCUIT_POINTS.length;
  let accum = 0;
  for (let i = 0; i <= ARC_SAMPLES; i++) {
    const u = (i / ARC_SAMPLES) * n;
    const seg = Math.floor(u) % n;
    const localT = u - Math.floor(u);
    const p0 = CIRCUIT_POINTS[(seg - 1 + n) % n];
    const p1 = CIRCUIT_POINTS[seg];
    const p2 = CIRCUIT_POINTS[(seg + 1) % n];
    const p3 = CIRCUIT_POINTS[(seg + 2) % n];
    const pt = catmullCentripetal(p0, p1, p2, p3, localT, 0.45);
    if (i > 0) {
      const prev = ARC_PTS[i - 1];
      accum += Math.hypot(pt.x - prev.x, pt.z - prev.z);
    }
    ARC_PTS.push(pt);
    ARC_LEN.push(accum);
  }
  TOTAL_CIRCUIT_LEN = accum;
})();

export function getCircuitLength(): number {
  return TOTAL_CIRCUIT_LEN;
}

export function getCurvePointAt(t: number): Vec3 {
  const wrapped = ((t % 1) + 1) % 1;
  const targetS = wrapped * TOTAL_CIRCUIT_LEN;
  let lo = 0;
  let hi = ARC_LEN.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (ARC_LEN[mid] <= targetS) lo = mid;
    else hi = mid;
  }
  const s0 = ARC_LEN[lo];
  const s1 = ARC_LEN[hi];
  const frac = s1 > s0 ? (targetS - s0) / (s1 - s0) : 0;
  const a = ARC_PTS[lo];
  const b = ARC_PTS[hi];
  return {
    x: a.x + (b.x - a.x) * frac,
    y: 0,
    z: a.z + (b.z - a.z) * frac,
  };
}

export function getCurveTangentAt(t: number): Vec3 {
  const eps = 0.0005;
  const p0 = getCurvePointAt(t - eps);
  const p1 = getCurvePointAt(t + eps);
  const dx = p1.x - p0.x;
  const dz = p1.z - p0.z;
  const len = Math.max(1e-5, Math.hypot(dx, dz));
  return { x: dx / len, y: 0, z: dz / len };
}

export function getSpacedCurvePoints(count: number): Vec3[] {
  const out: Vec3[] = [];
  for (let i = 0; i < count; i++) {
    out.push(getCurvePointAt(i / count));
  }
  return out;
}

export interface TrackWaypoint {
  t: number;
  s: number;
  x: number;
  z: number;
  tanX: number;
  tanZ: number;
  rightX: number;
  rightZ: number;
  curvature: number;
}

export const TRACK_WAYPOINTS: TrackWaypoint[] = [];
export let FINISH_T = 0;

(() => {
  const count = 600;
  const pts = getSpacedCurvePoints(count);
  const segLen = TOTAL_CIRCUIT_LEN / count;

  for (let i = 0; i < count; i++) {
    const curr = pts[i];
    const prev = pts[(i - 1 + count) % count];
    const next = pts[(i + 1) % count];
    const prev3 = pts[(i - 3 + count) % count];
    const next3 = pts[(i + 3) % count];

    const tx = next.x - prev.x;
    const tz = next.z - prev.z;
    const tlen = Math.max(1e-5, Math.hypot(tx, tz));
    const tanX = tx / tlen;
    const tanZ = tz / tlen;
    // Right-handed cross(tan, up(0,1,0)) = (-tanZ, 0, tanX)
    const rightX = -tanZ;
    const rightZ = tanX;

    const t1x = curr.x - prev3.x;
    const t1z = curr.z - prev3.z;
    const l1 = Math.max(1e-5, Math.hypot(t1x, t1z));
    const t2x = next3.x - curr.x;
    const t2z = next3.z - curr.z;
    const l2 = Math.max(1e-5, Math.hypot(t2x, t2z));
    const dot = Math.max(-1, Math.min(1, (t1x / l1) * (t2x / l2) + (t1z / l1) * (t2z / l2)));
    const curvature = Math.acos(dot) / Math.max(1, 6 * segLen);

    TRACK_WAYPOINTS.push({
      t: i / count,
      s: (i / count) * TOTAL_CIRCUIT_LEN,
      x: curr.x,
      z: curr.z,
      tanX,
      tanZ,
      rightX,
      rightZ,
      curvature,
    });
  }

  FINISH_T = findNearestWaypointIdx(0, 12) / count;
})();

export function findNearestWaypointIdx(x: number, z: number, hintIdx?: number): number {
  const n = TRACK_WAYPOINTS.length;
  if (hintIdx !== undefined) {
    let bestIdx = hintIdx;
    let bestSq = Infinity;
    for (let off = -28; off <= 45; off++) {
      const idx = (hintIdx + off + n) % n;
      const wp = TRACK_WAYPOINTS[idx];
      const dx = x - wp.x;
      const dz = z - wp.z;
      const sq = dx * dx + dz * dz;
      if (sq < bestSq) {
        bestSq = sq;
        bestIdx = idx;
      }
    }
    if (bestSq < 900) return bestIdx;
  }

  let bestIdx = 0;
  let bestSq = Infinity;
  for (let i = 0; i < n; i++) {
    const wp = TRACK_WAYPOINTS[i];
    const dx = x - wp.x;
    const dz = z - wp.z;
    const sq = dx * dx + dz * dz;
    if (sq < bestSq) {
      bestSq = sq;
      bestIdx = i;
    }
  }
  return bestIdx;
}

export function getTrackProgressFromXZ(x: number, z: number, hintIdx?: number): { progress: number; wpIdx: number } {
  const wpIdx = findNearestWaypointIdx(x, z, hintIdx);
  const rawT = wpIdx / TRACK_WAYPOINTS.length;
  const progress = (rawT - FINISH_T + 1) % 1;
  return { progress, wpIdx };
}

export function distToRoadXZ(x: number, z: number): number {
  let minSq = Infinity;
  for (let i = 0; i < TRACK_WAYPOINTS.length; i += 2) {
    const wp = TRACK_WAYPOINTS[i];
    const dx = x - wp.x;
    const dz = z - wp.z;
    const sq = dx * dx + dz * dz;
    if (sq < minSq) minSq = sq;
  }
  return Math.sqrt(minSq);
}

export interface BridgeCurveSample {
  t: number;
  x: number;
  z: number;
  tanX: number;
  tanZ: number;
  rightX: number;
  rightZ: number;
}

const BRIDGE_SPINE: BridgeCurveSample[] = (() => {
  const samples: BridgeCurveSample[] = [];
  const total = 720;
  for (let i = 0; i < total; i++) {
    const t = i / total;
    const p = getCurvePointAt(t);
    if (p.x > 450 && p.z >= -232 && p.z <= -48) {
      const tan = getCurveTangentAt(t);
      samples.push({
        t,
        x: p.x,
        z: p.z,
        tanX: tan.x,
        tanZ: tan.z,
        rightX: -tan.z,
        rightZ: tan.x,
      });
    }
  }
  samples.sort((a, b) => a.z - b.z);
  return samples;
})();

export function getBridgeSpineSamples(): BridgeCurveSample[] {
  return BRIDGE_SPINE;
}

export function isBridgeCorridor(x: number, z: number): boolean {
  return x > 450 && z >= -232 && z <= -48;
}

function getBridgeCenterXAtZ(z: number): number | null {
  if (BRIDGE_SPINE.length < 2 || z < BRIDGE_SPINE[0].z || z > BRIDGE_SPINE[BRIDGE_SPINE.length - 1].z) {
    return null;
  }
  let lo = 0;
  let hi = BRIDGE_SPINE.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (BRIDGE_SPINE[mid].z <= z) lo = mid;
    else hi = mid;
  }
  const a = BRIDGE_SPINE[lo];
  const b = BRIDGE_SPINE[hi];
  const span = b.z - a.z;
  const f = span > 0.0001 ? (z - a.z) / span : 0;
  return a.x + (b.x - a.x) * f;
}

export function isOverBridgeDeck(x: number, z: number): boolean {
  const cx = getBridgeCenterXAtZ(z);
  return cx !== null && Math.abs(x - cx) < 14;
}

export interface MiniMapData {
  svgPath: string;
  viewBox: string;
  bayPath: string;
}

export function getMiniMapData(): MiniMapData {
  const samples = getSpacedCurvePoints(320);
  const minX = -295;
  const maxX = 625;
  const minZ = -485;
  const maxZ = 580;

  const d =
    samples
      .map((pt, idx) => `${idx === 0 ? 'M' : 'L'} ${pt.x.toFixed(1)} ${(-pt.z).toFixed(1)}`)
      .join(' ') + ' Z';

  const bayPath = 'M 380 68 Q 505 52 625 68 L 625 212 Q 505 228 380 208 Q 345 140 380 68 Z';

  return {
    svgPath: d,
    viewBox: `${minX} ${-maxZ} ${maxX - minX} ${maxZ - minZ}`,
    bayPath,
  };
}

export function terrainBedHeightAt(x: number, z: number): number {
  let h = 0;

  // 1. North-West Canyon Climb
  const distNW = Math.hypot((x + 155) / 160, (z - 410) / 125);
  if (distNW < 1.0) {
    h += 6.2 * 0.5 * (1 + Math.cos(Math.PI * distNW));
  }

  // 2. Serra do Canyon High Switchback Ridge
  const distRidge = Math.hypot((x - 245) / 195, (z - 425) / 145);
  if (distRidge < 1.0) {
    h += 8.0 * 0.5 * (1 + Math.cos(Math.PI * distRidge));
  }

  // 3. East Coastal Knoll
  const distEast = Math.hypot((x - 510) / 115, (z - 245) / 115);
  if (distEast < 1.0) {
    h += 4.2 * 0.5 * (1 + Math.cos(Math.PI * distEast));
  }

  // 4. South Technical Rolling Knoll
  const distSouth = Math.hypot((x - 235) / 185, (z + 350) / 105);
  if (distSouth < 1.0) {
    h += 3.8 * 0.5 * (1 + Math.cos(Math.PI * distSouth));
  }

  // 5. Coastal Bay Water Channel Depression
  if (x > 365 && z > -215 && z < -65) {
    const bx = Math.min(1, (x - 365) / 55);
    const bz = 0.5 * (1 + Math.cos((Math.PI * (z + 140)) / 75));
    h -= 2.9 * bx * bz;
  }

  // 6. Outer Canyon Hills & Perimeter Ridges
  const outX = x < -270 ? -270 - x : x > 600 ? x - 600 : 0;
  const outZ = z < -460 ? -460 - z : z > 555 ? z - 555 : 0;
  const edgeDist = Math.max(0, outX, outZ);
  if (edgeDist > 0) {
    const rise = Math.min(1, edgeDist / 60);
    const undulation =
      Math.sin(x * 0.025) * Math.cos(z * 0.028) * 5.2 +
      Math.sin(x * 0.06 + z * 0.05) * 2.1;
    h += rise * (8.0 + Math.max(0, undulation));
  }

  return h;
}

export function groundHeightAt(x: number, z: number): number {
  let h = terrainBedHeightAt(x, z);

  // Coastal Arch Bridge deck aligned to curve spine
  const bridgeCenterX = getBridgeCenterXAtZ(z);
  if (bridgeCenterX !== null) {
    const dxBridge = Math.abs(x - bridgeCenterX);
    if (dxBridge < 16) {
      const tz = Math.min(1, Math.abs(z + 140) / 88);
      const archDeck = 4.6 * 0.5 * (1 + Math.cos(Math.PI * tz));
      const latBlend = dxBridge < 10.5 ? 1 : 1 - (dxBridge - 10.5) / 5.5;
      h = Math.max(h, archDeck * latBlend);
    }
  }

  // Pit Straight Low-Profile Suspension Test Strips (z = 34m and z = 48m)
  if (Math.abs(x) < 7.5) {
    const dz1 = Math.abs(z - 34.0);
    if (dz1 < 0.72) {
      h += 0.055 * Math.cos((dz1 / 0.72) * (Math.PI * 0.5));
    }
    const diag = Math.abs(z - 48.0 - x * 0.30);
    if (diag < 0.65) {
      h += 0.065 * Math.cos((diag / 0.65) * (Math.PI * 0.5));
    }
  }

  return Math.max(WATER_LEVEL + 0.15, h);
}

import {
  AbstractMesh,
  Axis,
  Color3,
  Material,
  Mesh,
  MeshBuilder,
  PBRMaterial,
  PhysicsBody,
  PhysicsMotionType,
  PhysicsShapeBox,
  PointLight,
  Quaternion,
  Scene,
  SpotLight,
  TransformNode,
  Vector3,
  VertexBuffer,
  VertexData,
} from '@babylonjs/core';
import { groundHeightAt, MAP_BOUNDS } from './mapLayout';

export { groundHeightAt };

export interface CarRig {
  root: TransformNode;
  bodyShell: TransformNode | null;
  interiorGroup: TransformNode | null;
  chassisFrame: TransformNode | null;
  hoodPivot: TransformNode | null;
  doorFL: TransformNode | null;
  doorFR: TransformNode | null;
  engineAssembly: TransformNode | null;
  engineFan: TransformNode | null;
  shakerScoop: TransformNode | null;
  driveshaft: TransformNode | null;
  steeringWheel: TransformNode | null;
  steeringWheelBaseQuat: Quaternion;
  steerFL: TransformNode | null;
  steerFR: TransformNode | null;
  wheelFL: TransformNode | null;
  wheelFR: TransformNode | null;
  wheelRL: TransformNode | null;
  wheelRR: TransformNode | null;
  suspFL: TransformNode | null;
  suspFR: TransformNode | null;
  suspRL: TransformNode | null;
  suspRR: TransformNode | null;
  rearAxle: TransformNode | null;
  headlightMat: PBRMaterial | null;
  taillightMat: PBRMaterial | null;
  markerMat: PBRMaterial | null;
  rearMarkerMat: PBRMaterial | null;
  exteriorPaintMeshes: AbstractMesh[];
  solidMaterials: Map<AbstractMesh, Material>;
  xrayMaterials: Map<AbstractMesh, Material>;
  baseHeights: {
    suspFL: number;
    suspFR: number;
    suspRL: number;
    suspRR: number;
    rearAxle: number;
    bodyY: number;
  };
}

export type SteeringControlMode = 'wheel' | 'arrows' | 'slider';
export type TransmissionMode = 'auto' | 'manual';
export type DriveMode = 'normal' | 'sport' | 'drift';

export interface CarControlFlags {
  hoodOpen: boolean;
  doorsOpen: boolean;
  headlightsOn: boolean;
  xrayMode: boolean;
  hazardsOn: boolean;
  transmissionMode: TransmissionMode;
  driveMode: DriveMode;
}

export interface CarInputState {
  throttle: number; // 0..1
  brake: number; // 0..1
  steerInput: number; // -1 (right) .. +1 (left)
  handbrake: boolean;
  revBlip: boolean;
}

export interface RaceStandingEntry {
  name: string;
  colorHex: string;
  isPlayer: boolean;
  position: number;
  totalProgress: number;
}

export interface RaceNpcDot {
  id: number;
  name: string;
  colorHex: string;
  posX: number;
  posZ: number;
  yawRad: number;
}

export interface CarTelemetry {
  speedKmh: number;
  rpm: number;
  gear: number; // -1 = R, 0 = N, 1..4
  gearLabel: string;
  steerDeg: number;
  pitchDeg: number;
  rollDeg: number;
  suspTravelMm: [number, number, number, number];
  isBraking: boolean;
  throttle: number;
  brake: number;
  posX: number;
  posZ: number;
  yawRad: number;
  impactSpeed: number;
  lap: number;
  totalLaps: number;
  position: number;
  totalRacers: number;
  lapTimeMs: number;
  bestLapMs: number | null;
  totalRaceMs: number;
  raceStarted: boolean;
  raceFinished: boolean;
  isVictory: boolean;
  npcDots: RaceNpcDot[];
  standings: RaceStandingEntry[];
}

const WHEELBASE = 2.8;
const TRACK_WIDTH = 1.61;
const FRONT_RADIUS = 0.345;
const REAR_RADIUS = 0.355;
const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;
const MAX_STEER_RAD = 28 * DEG2RAD;
const GEAR_RATIOS = [3.09, 2.19, 1.51, 1.0];
const GEAR_MAX_SPEEDS = [17.0, 29.5, 43.5, 58.0];
const GEAR_TORQUE = [14.5, 11.0, 8.4, 6.2];
const FINAL_DRIVE = 3.55;

const _tmpQuat = new Quaternion();
const _tmpVel = new Vector3();
const _tmpFwd = new Vector3();

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function damp(current: number, target: number, lambda: number, dt: number): number {
  return current + (target - current) * (1 - Math.exp(-lambda * dt));
}

export function extractYawFromQuat(q: Quaternion): number {
  Vector3.Forward(true).rotateByQuaternionToRef(q, _tmpFwd);
  // Note: Vector3.Forward(true) in right-handed is (0, 0, -1), so rotate (0,0,1) instead!
  _tmpFwd.set(0, 0, 1).rotateByQuaternionToRef(q, _tmpFwd);
  return Math.atan2(_tmpFwd.x, _tmpFwd.z);
}

const EXTERIOR_XRAY_NAMES = new Set([
  'CarBody_Main',
  'Widebody_Flares',
  'Hood_Panel',
  'Roof_And_Pillars',
  'Door_FL_Panel',
  'Door_FR_Panel',
  'FrontBumper_Fascia',
  'FrontSplitter_Lip',
  'RearSpoiler_Ducktail',
  'WheelWells_Inner',
  'Windshield_And_Glass',
  'Door_FL_Glass',
  'Door_FR_Glass',
]);

function stripPrefix(name: string, prefix: string): string {
  return name.startsWith(prefix) ? name.slice(prefix.length) : name;
}

function clearQuatForEuler(node: TransformNode | null) {
  if (!node) return;
  if (node.rotationQuaternion) {
    node.rotation = node.rotationQuaternion.toEulerAngles();
    node.rotationQuaternion = null;
  }
}

function buildRoundedRectLoopPath(
  cx: number,
  cy: number,
  z: number,
  width: number,
  height: number,
  radius: number,
  cornerSegs = 6,
): Vector3[] {
  const hw = width * 0.5;
  const hh = height * 0.5;
  const r = Math.min(radius, hw * 0.45, hh * 0.45);
  const pts: Vector3[] = [new Vector3(cx, cy + hh, z)];

  const corners = [
    { acx: cx + hw - r, acy: cy + hh - r, a0: Math.PI * 0.5, a1: 0 },
    { acx: cx + hw - r, acy: cy - hh + r, a0: 0, a1: -Math.PI * 0.5 },
    { acx: cx - hw + r, acy: cy - hh + r, a0: -Math.PI * 0.5, a1: -Math.PI },
    { acx: cx - hw + r, acy: cy + hh - r, a0: -Math.PI, a1: -Math.PI * 1.5 },
  ];

  for (const c of corners) {
    for (let i = 0; i <= cornerSegs; i++) {
      const a = c.a0 + ((c.a1 - c.a0) * i) / cornerSegs;
      pts.push(new Vector3(c.acx + Math.cos(a) * r, c.acy + Math.sin(a) * r, z));
    }
  }

  pts.push(new Vector3(cx, cy + hh, z));
  return pts;
}

export function upgradeChallengerTaillights(
  rootNode: TransformNode,
  scene: Scene,
  prefix: string,
  ledMatOverride?: PBRMaterial | null,
): PBRMaterial {
  const allDescendants = rootNode.getDescendants(false);
  const oldMesh = allDescendants.find(
    (n): n is AbstractMesh =>
      n instanceof AbstractMesh && stripPrefix(n.name, prefix) === 'TaillightLamps',
  );
  const bodyShell = allDescendants.find(
    (n): n is TransformNode =>
      n instanceof TransformNode && stripPrefix(n.name, prefix) === 'BodyShell',
  );

  if (oldMesh) {
    oldMesh.isVisible = false;
  }

  const tailPivot = new TransformNode(`${prefix}TailPanel_Root`, scene);
  tailPivot.parent = oldMesh?.parent ?? bodyShell ?? rootNode;
  tailPivot.position.set(0, 0.764, -2.448);
  tailPivot.rotation.set(0.032, 0, 0);

  // 1. Matte black recessed rear fascia panel & outer bezel frame
  const matteBlackMat = new PBRMaterial(`${prefix}TailPanel_MatteBlackMat`, scene);
  matteBlackMat.albedoColor = Color3.FromHexString('#07080b');
  matteBlackMat.metallic = 0.16;
  matteBlackMat.roughness = 0.78;
  matteBlackMat.environmentIntensity = 0.65;

  const smokedLensMat = new PBRMaterial(`${prefix}TailLens_SmokedMat`, scene);
  smokedLensMat.albedoColor = Color3.FromHexString('#030406');
  smokedLensMat.metallic = 0.12;
  smokedLensMat.roughness = 0.18;
  smokedLensMat.clearCoat.isEnabled = true;
  smokedLensMat.clearCoat.intensity = 0.85;
  smokedLensMat.clearCoat.roughness = 0.08;

  const housingParts: Mesh[] = [];
  const addBox = (name: string, w: number, h: number, d: number, x: number, y: number, z: number) => {
    const b = MeshBuilder.CreateBox(`${prefix}${name}`, { width: w, height: h, depth: d }, scene);
    b.position.set(x, y, z);
    housingParts.push(b);
  };

  // Recessed main backing plate
  addBox('TailBackPlate', 1.58, 0.215, 0.022, 0, 0, 0.004);
  // Top, bottom, and side perimeter housing rails
  addBox('TailBezelTop', 1.62, 0.024, 0.036, 0, 0.104, -0.002);
  addBox('TailBezelBot', 1.62, 0.024, 0.036, 0, -0.104, -0.002);
  addBox('TailBezelLeft', 0.028, 0.232, 0.036, -0.796, 0, -0.002);
  addBox('TailBezelRight', 0.028, 0.232, 0.036, 0.796, 0, -0.002);
  // Sculpted center divider between left & right LED clusters
  addBox('TailCenterDivider', 0.21, 0.195, 0.032, 0, 0, -0.003);

  const mergedHousing = Mesh.MergeMeshes(housingParts, true, true, undefined, false, false);
  if (mergedHousing) {
    mergedHousing.name = `${prefix}TailPanel_MatteBlack`;
    mergedHousing.parent = tailPivot;
    mergedHousing.material = matteBlackMat;
    mergedHousing.receiveShadows = true;
  }

  // Dark smoked acrylic pockets inside each dual-ring cluster
  const lensParts: Mesh[] = [];
  for (const cx of [-0.445, 0.445]) {
    const lens = MeshBuilder.CreateBox(
      `${prefix}TailSmokedCore`,
      { width: 0.55, height: 0.146, depth: 0.012 },
      scene,
    );
    lens.position.set(cx, 0, -0.008);
    lensParts.push(lens);
  }
  const mergedLens = Mesh.MergeMeshes(lensParts, true, true, undefined, false, false);
  if (mergedLens) {
    mergedLens.name = `${prefix}TailLens_DarkCore`;
    mergedLens.parent = tailPivot;
    mergedLens.material = smokedLensMat;
    mergedLens.receiveShadows = true;
  }

  // 2. Dual Concentric Hollow LED Rings (Left & Right)
  const ledMat =
    ledMatOverride ??
    new PBRMaterial(`${prefix}LedTaillightMat`, scene);
  ledMat.albedoColor = Color3.FromHexString('#580404');
  ledMat.metallic = 0.05;
  ledMat.roughness = 0.14;
  ledMat.emissiveColor = Color3.FromHexString('#ff2410');
  if (!ledMatOverride) {
    ledMat.emissiveIntensity = 2.6;
  }

  const ledTubes: Mesh[] = [];
  for (const cx of [-0.445, 0.445]) {
    const outerLoop = MeshBuilder.CreateTube(
      `${prefix}LedOuter`,
      {
        path: buildRoundedRectLoopPath(cx, 0, -0.016, 0.555, 0.146, 0.026, 6),
        radius: 0.0115,
        tessellation: 10,
        cap: Mesh.NO_CAP,
        sideOrientation: Mesh.DOUBLESIDE,
      },
      scene,
    );
    const innerLoop = MeshBuilder.CreateTube(
      `${prefix}LedInner`,
      {
        path: buildRoundedRectLoopPath(cx, 0, -0.014, 0.365, 0.068, 0.014, 5),
        radius: 0.0068,
        tessellation: 10,
        cap: Mesh.NO_CAP,
        sideOrientation: Mesh.DOUBLESIDE,
      },
      scene,
    );
    ledTubes.push(outerLoop, innerLoop);
  }

  const mergedLed = Mesh.MergeMeshes(ledTubes, true, true, undefined, false, false);
  if (mergedLed) {
    mergedLed.name = `${prefix}TaillightLamps_LED`;
    mergedLed.parent = tailPivot;
    mergedLed.material = ledMat;
    mergedLed.receiveShadows = false;
  }

  return ledMat;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

function widebodyBodyFlareDelta(x: number, z: number): { dx: number; dy: number } {
  const absX = Math.abs(x);
  const xMask = smoothstep(0.64, 0.88, absX);
  if (xMask <= 0.0001) return { dx: 0, dy: 0 };

  const sign = x >= 0 ? 1 : -1;
  // Smooth front fender flare (+4.8 cm/side) tapering cleanly to zero at door shutline (z=0.56)
  const frontEnv =
    Math.exp(-((z - 1.42) * (z - 1.42)) / 0.36) *
    smoothstep(0.56, 0.86, z) *
    (1 - 0.55 * smoothstep(2.02, 2.42, z));

  // Muscular rear haunch widebody flare (+6.8 cm/side) tapering cleanly to door & tail bezel
  const rearEnv =
    Math.exp(-((z + 1.38) * (z + 1.38)) / 0.54) *
    smoothstep(-0.56, -0.88, z) *
    (1 - 0.68 * smoothstep(-2.02, -2.44, z));

  const dx = sign * (frontEnv * 0.048 + rearEnv * 0.068) * xMask;
  const dy = rearEnv * 0.012 * xMask;
  return { dx, dy };
}

function buildWidebodyFlaresMesh(
  name: string,
  scene: Scene,
  paintMat: Material | null,
  parent: TransformNode,
): Mesh {
  const positions: number[] = [];
  const indices: number[] = [];

  const pushQuad = (a: number, b: number, c: number, d: number, flip: boolean) => {
    if (!flip) {
      indices.push(a, b, c, a, c, d);
    } else {
      indices.push(a, c, b, a, d, c);
    }
  };

  // Sculpted high-resolution Widebody Wheel Arch Overfenders (front & rear)
  const archConfigs = [
    { zCenter: 1.42, yCenter: 0.345, rArch: 0.405, baseHw: 0.995, bulge: 0.056 },
    { zCenter: -1.38, yCenter: 0.355, rArch: 0.422, baseHw: 1.045, bulge: 0.078 },
  ];

  const angSteps = 40;
  for (const cfg of archConfigs) {
    for (const sign of [1, -1]) {
      const grid: number[][] = [];
      for (let i = 0; i <= angSteps; i++) {
        const deg = -6 + (192 * i) / angSteps;
        const ang = (deg * Math.PI) / 180;
        const dz = Math.cos(ang);
        const dy = Math.sin(ang);
        const crestEnv = Math.pow(Math.max(0, Math.sin(ang)), 0.52);
        const b = cfg.bulge * crestEnv;
        const lipHw = cfg.baseHw + b;

        const profile = [
          { x: sign * (lipHw - 0.052), rOff: -0.004 },
          { x: sign * (lipHw + 0.006), rOff: 0.0 },
          { x: sign * (lipHw + 0.015), rOff: 0.022 },
          { x: sign * (lipHw + 0.004), rOff: 0.058 },
          { x: sign * (cfg.baseHw + b * 0.42), rOff: 0.105 },
          { x: sign * (cfg.baseHw - 0.030), rOff: 0.145 },
        ];

        const row: number[] = [];
        for (const p of profile) {
          const rr = cfg.rArch + p.rOff;
          const pz = cfg.zCenter + rr * dz;
          const py = Math.max(0.205, cfg.yCenter + rr * dy);
          row.push(positions.length / 3);
          positions.push(p.x, py, pz);
        }
        grid.push(row);
      }

      for (let i = 0; i < grid.length - 1; i++) {
        for (let j = 0; j < grid[i].length - 1; j++) {
          // On +X side, (i=CW, j=outward) -> CCW outward is (v1, v4, v3, v2)
          pushQuad(grid[i][j], grid[i + 1][j], grid[i + 1][j + 1], grid[i][j + 1], sign < 0);
        }
      }
    }
  }

  // Sculpted Widebody Side Rocker Skirts connecting front & rear flares cleanly
  const skirtSteps = 18;
  for (const sign of [1, -1]) {
    const sGrid: number[][] = [];
    for (let i = 0; i <= skirtSteps; i++) {
      const t = i / skirtSteps;
      const z = -0.96 + 1.98 * t;
      const hwBlend =
        0.975 +
        0.052 * Math.exp(-((z + 0.96) * (z + 0.96)) / 0.06) +
        0.024 * Math.exp(-((z - 1.02) * (z - 1.02)) / 0.06);
      const pts: [number, number][] = [
        [sign * (hwBlend - 0.095), 0.198],
        [sign * (hwBlend + 0.012), 0.204],
        [sign * (hwBlend + 0.024), 0.238],
        [sign * (hwBlend + 0.008), 0.282],
        [sign * (hwBlend - 0.058), 0.304],
      ];
      const row: number[] = [];
      for (const [px, py] of pts) {
        row.push(positions.length / 3);
        positions.push(px, py, z);
      }
      sGrid.push(row);
    }

    for (let i = 0; i < sGrid.length - 1; i++) {
      for (let j = 0; j < sGrid[i].length - 1; j++) {
        pushQuad(sGrid[i][j], sGrid[i][j + 1], sGrid[i + 1][j + 1], sGrid[i + 1][j], sign < 0);
      }
    }
  }

  const normals: number[] = [];
  VertexData.ComputeNormals(positions, indices, normals, { useRightHandedSystem: true });

  const mesh = new Mesh(name, scene);
  const vd = new VertexData();
  vd.positions = positions;
  vd.normals = normals;
  vd.indices = indices;
  vd.applyToMesh(mesh, false);

  mesh.parent = parent;
  if (paintMat) {
    mesh.material = paintMat;
  }
  mesh.receiveShadows = true;
  return mesh;
}

export function upgradeChallengerWidebody(
  rootNode: TransformNode,
  scene: Scene,
  prefix: string,
  paintMatOverride?: Material | null,
): Mesh | null {
  const allNodes = rootNode.getDescendants(false);
  const byClean = (target: string) =>
    allNodes.find((n) => stripPrefix(n.name, prefix) === target);

  const bodyShell = byClean('BodyShell') as TransformNode | undefined;
  const interiorGroup = byClean('InteriorGroup') as TransformNode | undefined;
  const mechanicsGroup = byClean('MechanicsGroup') as TransformNode | undefined;

  // 1. Lowered planted stance (-4.8 cm ride height)
  const BODY_DROP = 0.048;
  for (const grp of [bodyShell, interiorGroup, mechanicsGroup]) {
    if (grp) {
      grp.position.y -= BODY_DROP;
    }
  }

  // 2. Widen wheel track outward so tires sit flush under widebody flares
  const trackDeltas: [string, number][] = [
    ['Suspension_FL', 0.068],
    ['Suspension_FR', -0.068],
    ['Suspension_RL', 0.092],
    ['Suspension_RR', -0.092],
  ];
  for (const [name, dx] of trackDeltas) {
    const node = byClean(name);
    if (node instanceof TransformNode) {
      node.position.x += dx;
    }
  }

  // 3. Smoothly widen CarBody_Main (including all sub-primitives) & side markers along front fenders & rear haunches
  let resolvedPaintMat: Material | null = paintMatOverride ?? null;
  for (const meshName of ['CarBody_Main', 'MarkerLamps', 'RearSideMarkers']) {
    const matchedMeshes = allNodes.filter((n): n is Mesh => {
      if (!(n instanceof Mesh)) return false;
      const c = stripPrefix(n.name, prefix);
      return c === meshName || c.startsWith(`${meshName}_primitive`);
    });

    for (const mesh of matchedMeshes) {
      if (meshName === 'CarBody_Main' && !resolvedPaintMat && mesh.material) {
        const m = mesh.material;
        if (m.name.includes('CarPaint_Crimson') || m.name.includes('Paint')) {
          resolvedPaintMat = m;
        } else if ('subMaterials' in m && Array.isArray((m as { subMaterials: Material[] }).subMaterials)) {
          resolvedPaintMat = (m as { subMaterials: Material[] }).subMaterials[0] ?? null;
        }
      }

      mesh.makeGeometryUnique();
      const pos = mesh.getVerticesData(VertexBuffer.PositionKind);
      const idx = mesh.getIndices();
      if (!pos || !idx) continue;

      const updated = new Float32Array(pos.length);
      for (let i = 0; i < pos.length; i += 3) {
        const x = pos[i];
        const y = pos[i + 1];
        const z = pos[i + 2];
        const { dx, dy } = widebodyBodyFlareDelta(x, z);
        updated[i] = x + dx;
        updated[i + 1] = y + dy;
        updated[i + 2] = z;
      }

      const normals: number[] = [];
      VertexData.ComputeNormals(updated, idx, normals, { useRightHandedSystem: true });
      mesh.updateVerticesData(VertexBuffer.PositionKind, updated);
      mesh.updateVerticesData(VertexBuffer.NormalKind, normals);
    }
  }

  // 4. Add smooth high-density sculpted Widebody Wheel Arch Flares + Side Rocker Skirts
  if (bodyShell) {
    return buildWidebodyFlaresMesh(`${prefix}Widebody_Flares`, scene, resolvedPaintMat, bodyShell);
  }
  return null;
}

export function upgradeChallengerRearDiffuserAndExhaust(
  rootNode: TransformNode,
  scene: Scene,
  prefix: string,
  sharedChromeMat?: Material | null,
): void {
  const allNodes = rootNode.getDescendants(false);
  const byClean = (target: string) =>
    allNodes.find((n) => stripPrefix(n.name, prefix) === target);

  const bodyShell = byClean('BodyShell') as TransformNode | undefined;
  const mechanicsGroup = byClean('MechanicsGroup') as TransformNode | undefined;
  if (!bodyShell) return;

  // 1. Hide old side-exit tips and protruding rear chrome bumper bar
  const oldSideTips = byClean('SideExhaust_ChromeTips');
  if (oldSideTips instanceof AbstractMesh) {
    oldSideTips.isVisible = false;
  }
  const oldRearBumper = byClean('RearBumper_Chrome');
  if (oldRearBumper instanceof AbstractMesh) {
    oldRearBumper.isVisible = false;
  }

  // Keep only the V8 tubular headers (z >= 1.12) in Exhaust_Headers_And_SidePipes; trim old side-pipe sweeps
  const oldExhaust = byClean('Exhaust_Headers_And_SidePipes');
  let headerSteelMat: Material | null = null;
  if (oldExhaust instanceof Mesh) {
    headerSteelMat = oldExhaust.material;
    oldExhaust.makeGeometryUnique();
    const pos = oldExhaust.getVerticesData(VertexBuffer.PositionKind);
    const idx = oldExhaust.getIndices();
    if (pos && idx) {
      const kept: number[] = [];
      for (let i = 0; i < idx.length; i += 3) {
        const a = idx[i];
        const b = idx[i + 1];
        const c = idx[i + 2];
        if (pos[a * 3 + 2] >= 1.12 && pos[b * 3 + 2] >= 1.12 && pos[c * 3 + 2] >= 1.12) {
          kept.push(a, b, c);
        }
      }
      oldExhaust.setIndices(kept);
    }
  }

  // 2. Sculpted Satin-Matte Black Aerodynamic Rear Diffuser
  const diffuserMat = new PBRMaterial(`${prefix}RearDiffuser_Mat`, scene);
  diffuserMat.albedoColor = Color3.FromHexString('#090a0e');
  diffuserMat.metallic = 0.20;
  diffuserMat.roughness = 0.58;
  diffuserMat.environmentIntensity = 0.78;

  const diffParts: Mesh[] = [];
  const pushBox = (
    name: string,
    w: number,
    h: number,
    d: number,
    x: number,
    y: number,
    z: number,
    rx = 0,
    ry = 0,
    rz = 0,
  ) => {
    const b = MeshBuilder.CreateBox(`${prefix}${name}`, { width: w, height: h, depth: d }, scene);
    b.position.set(x, y, z);
    if (rx !== 0 || ry !== 0 || rz !== 0) {
      b.rotation.set(rx, ry, rz);
    }
    diffParts.push(b);
  };

  // Upper rear valance transition cap & full recessed backing plate (no hollow gaps)
  pushBox('DiffUpperCap', 1.66, 0.068, 0.095, 0, 0.376, -2.405, -0.14, 0, 0);
  pushBox('DiffBackWall', 1.62, 0.148, 0.055, 0, 0.312, -2.378);

  // Center underbody diffuser floor ramp sloping up cleanly toward tail
  pushBox('DiffCenterFloor', 0.88, 0.022, 0.56, 0, 0.242, -2.165, 0.14, 0, 0);

  // 6 center vertical aerodynamic diffuser strakes / fins
  for (const fx of [-0.36, -0.215, -0.072, 0.072, 0.215, 0.36]) {
    pushBox(`DiffFin_${fx.toFixed(2)}`, 0.018, 0.122, 0.50, fx, 0.244, -2.195, 0.10, 0, 0);
  }

  // Left & right exhaust pocket framing, divider walls & outer aero corner spats
  for (const sign of [1, -1]) {
    pushBox(`DiffPocketTop_${sign}`, 0.31, 0.024, 0.095, sign * 0.56, 0.332, -2.416);
    pushBox(`DiffInnerWall_${sign}`, 0.022, 0.142, 0.46, sign * 0.435, 0.262, -2.21, 0.08, 0, 0);
    pushBox(`DiffOuterWall_${sign}`, 0.028, 0.132, 0.14, sign * 0.71, 0.275, -2.395);
    pushBox(
      `DiffCornerSpat_${sign}`,
      0.044,
      0.162,
      0.38,
      sign * 0.795,
      0.284,
      -2.24,
      0.06,
      sign * -0.06,
      0,
    );
    pushBox(`DiffOutTray_${sign}`, 0.22, 0.024, 0.44, sign * 0.70, 0.228, -2.14);
  }

  const mergedDiffuser = Mesh.MergeMeshes(diffParts, true, true, undefined, false, false);
  if (mergedDiffuser) {
    mergedDiffuser.name = `${prefix}RearDiffuser_MatteBlack`;
    mergedDiffuser.parent = bodyShell;
    mergedDiffuser.material = diffuserMat;
    mergedDiffuser.receiveShadows = true;
  }

  // 3. Dual Twin Rear Exhaust Tips (thick-walled brushed-chrome sleeves + deep soot bores)
  let chromeMat = sharedChromeMat ?? null;
  if (!chromeMat && oldRearBumper instanceof AbstractMesh && oldRearBumper.material) {
    chromeMat = oldRearBumper.material;
  }
  if (!chromeMat) {
    const fallbackChrome = new PBRMaterial(`${prefix}RearExhaustChromeMat`, scene);
    fallbackChrome.albedoColor = Color3.FromHexString('#e5e7eb');
    fallbackChrome.metallic = 1.0;
    fallbackChrome.roughness = 0.08;
    chromeMat = fallbackChrome;
  }

  const sootMat = new PBRMaterial(`${prefix}RearExhaustSootMat`, scene);
  sootMat.albedoColor = Color3.FromHexString('#050507');
  sootMat.metallic = 0.1;
  sootMat.roughness = 0.92;

  const tipParts: Mesh[] = [];
  const boreParts: Mesh[] = [];
  const tipXOffsets = [0.502, 0.618];
  // Thick-walled hollow tip lathe profile (revolved around Y, then rotated onto Z)
  const tipProfile = [
    new Vector3(0.036, -0.18, 0),
    new Vector3(0.045, -0.18, 0),
    new Vector3(0.045, 0.014, 0),
    new Vector3(0.041, 0.022, 0),
    new Vector3(0.036, 0.016, 0),
    new Vector3(0.036, -0.16, 0),
  ];

  for (const sign of [1, -1]) {
    for (const xAbs of tipXOffsets) {
      const tip = MeshBuilder.CreateLathe(
        `${prefix}Tip_${sign}_${xAbs}`,
        { shape: tipProfile, tessellation: 22, sideOrientation: Mesh.DOUBLESIDE },
        scene,
      );
      tip.rotation.x = -Math.PI * 0.5; // +Y lathe axis -> -Z (toward rear)
      tip.position.set(sign * xAbs, 0.264, -2.444);
      tipParts.push(tip);

      const bore = MeshBuilder.CreateCylinder(
        `${prefix}TipBore_${sign}_${xAbs}`,
        { diameter: 0.070, height: 0.16, tessellation: 16 },
        scene,
      );
      bore.rotation.x = Math.PI * 0.5;
      bore.position.set(sign * xAbs, 0.264, -2.355);
      boreParts.push(bore);
    }
  }

  const mergedTips = Mesh.MergeMeshes(tipParts, true, true, undefined, false, false);
  if (mergedTips) {
    mergedTips.name = `${prefix}Exhaust_RearDualTips`;
    mergedTips.parent = bodyShell;
    mergedTips.material = chromeMat;
    mergedTips.receiveShadows = true;
  }

  const mergedBores = Mesh.MergeMeshes(boreParts, true, true, undefined, false, false);
  if (mergedBores) {
    mergedBores.name = `${prefix}Exhaust_RearDualBores`;
    mergedBores.parent = bodyShell;
    mergedBores.material = sootMat;
    mergedBores.receiveShadows = false;
  }

  // 4. Full-length Dual Underbody Pipes & Twin Rear Mufflers (visible underneath & in X-Ray mode)
  if (mechanicsGroup) {
    let steelMat = headerSteelMat;
    if (!steelMat) {
      const fallbackSteel = new PBRMaterial(`${prefix}RearExhaustSteelMat`, scene);
      fallbackSteel.albedoColor = Color3.FromHexString('#857566');
      fallbackSteel.metallic = 0.90;
      fallbackSteel.roughness = 0.28;
      steelMat = fallbackSteel;
    }

    const underParts: Mesh[] = [];
    for (const sign of [1, -1]) {
      const pipe = MeshBuilder.CreateTube(
        `${prefix}RearPipe_${sign}`,
        {
          path: [
            new Vector3(sign * 0.31, 0.24, 1.18),
            new Vector3(sign * 0.25, 0.185, 0.55),
            new Vector3(sign * 0.26, 0.175, -0.58),
            new Vector3(sign * 0.29, 0.22, -1.05),
            new Vector3(sign * 0.32, 0.42, -1.38),
            new Vector3(sign * 0.40, 0.28, -1.68),
            new Vector3(sign * 0.50, 0.258, -1.88),
            new Vector3(sign * 0.56, 0.264, -2.32),
          ],
          radius: 0.027,
          tessellation: 12,
          cap: Mesh.CAP_ALL,
        },
        scene,
      );
      underParts.push(pipe);

      const muffler = MeshBuilder.CreateCylinder(
        `${prefix}RearMuffler_${sign}`,
        { diameter: 0.155, height: 0.36, tessellation: 16 },
        scene,
      );
      muffler.rotation.x = Math.PI * 0.5;
      muffler.scaling.set(1.12, 1.0, 0.68);
      muffler.position.set(sign * 0.50, 0.255, -2.04);
      underParts.push(muffler);
    }

    const mergedUnder = Mesh.MergeMeshes(underParts, true, true, undefined, false, false);
    if (mergedUnder) {
      mergedUnder.name = `${prefix}Exhaust_RearDualPipes`;
      mergedUnder.parent = mechanicsGroup;
      mergedUnder.material = steelMat;
      mergedUnder.receiveShadows = true;
    }
  }
}

export function upgradeChallengerSpoilerAndStripes(
  rootNode: TransformNode,
  scene: Scene,
  prefix: string,
): Mesh | null {
  const allNodes = rootNode.getDescendants(false);
  const byClean = (target: string) =>
    allNodes.find((n) => stripPrefix(n.name, prefix) === target);

  const bodyShell = byClean('BodyShell') as TransformNode | undefined;

  // 1. Align Roof_And_Pillars racing stripe edges (0.295m -> 0.270m, 0.347m -> 0.310m) to match Hood & Trunk
  for (const node of allNodes) {
    if (!(node instanceof Mesh)) continue;
    const clean = stripPrefix(node.name, prefix);
    if (clean === 'Roof_And_Pillars' || clean.startsWith('Roof_And_Pillars_primitive')) {
      node.makeGeometryUnique();
      const pos = node.getVerticesData(VertexBuffer.PositionKind);
      const idx = node.getIndices();
      if (pos && idx) {
        let changed = false;
        const updated = new Float32Array(pos.length);
        for (let i = 0; i < pos.length; i += 3) {
          let x = pos[i];
          const y = pos[i + 1];
          const z = pos[i + 2];
          if (y > 1.15) {
            const absX = Math.abs(x);
            if (absX > 0.280 && absX < 0.310) {
              x = Math.sign(x) * 0.270;
              changed = true;
            } else if (absX > 0.330 && absX < 0.365) {
              x = Math.sign(x) * 0.310;
              changed = true;
            }
          }
          updated[i] = x;
          updated[i + 1] = y;
          updated[i + 2] = z;
        }
        if (changed) {
          const normals: number[] = [];
          VertexData.ComputeNormals(updated, idx, normals, { useRightHandedSystem: true });
          node.updateVerticesData(VertexBuffer.PositionKind, updated);
          node.updateVerticesData(VertexBuffer.NormalKind, normals);
        }
      }
    }

    // Refine RacingStripe_SatinBlack material across nose, hood, roof, and trunk
    if (node.material instanceof PBRMaterial && node.material.name.includes('RacingStripe')) {
      node.material.albedoColor = Color3.FromHexString('#090a0d');
      node.material.metallic = 0.08;
      node.material.roughness = 0.38;
      node.material.environmentIntensity = 0.72;
      node.material.clearCoat.isEnabled = true;
      node.material.clearCoat.intensity = 0.26;
      node.material.clearCoat.roughness = 0.28;
    }
  }

  // 2. Replace old boxy crimson ducktail with a sleek integrated Satin-Black Ducktail Spoiler
  const oldSpoiler = byClean('RearSpoiler_Ducktail');
  if (oldSpoiler instanceof AbstractMesh) {
    oldSpoiler.isVisible = false;
  }

  if (!bodyShell) return null;

  const spoilerMat = new PBRMaterial(`${prefix}RearSpoiler_SatinBlackMat`, scene);
  spoilerMat.albedoColor = Color3.FromHexString('#0a0b0e');
  spoilerMat.metallic = 0.14;
  spoilerMat.roughness = 0.38;
  spoilerMat.environmentIntensity = 0.80;
  spoilerMat.clearCoat.isEnabled = true;
  spoilerMat.clearCoat.intensity = 0.26;
  spoilerMat.clearCoat.roughness = 0.26;

  const positions: number[] = [];
  const indices: number[] = [];
  const xHalf = 0.82;
  const latSteps = 28;
  const rings: number[][] = [];

  for (let i = 0; i <= latSteps; i++) {
    const t = (i / latSteps) * 2 - 1; // -1..+1
    const x = t * xHalf;
    const u = Math.abs(t);
    const wingTaper = 1 - 0.56 * smoothstep(0.76, 1.0, u);

    // Flush trunk crown contour underneath spoiler
    const yLead = 0.985 - 0.022 * u * u;
    const yRear = 0.952 - 0.016 * u * u;
    const kick = 0.094 * wingTaper;
    const rearExt = -2.478 + 0.038 * smoothstep(0.76, 1.0, u);
    const leadZ = -2.165 - 0.045 * smoothstep(0.78, 1.0, u);

    // Closed 6-point sculpted airfoil / ducktail section around x
    const prof: [number, number][] = [
      [yLead - 0.010, leadZ],
      [yLead + 0.012 * wingTaper, leadZ - 0.07],
      [yRear + kick * 0.62, -2.35],
      [yRear + kick, rearExt + 0.008],
      [yRear + kick - 0.010, rearExt],
      [yRear - 0.016, -2.415],
    ];

    const ring: number[] = [];
    for (const [py, pz] of prof) {
      ring.push(positions.length / 3);
      positions.push(x, py, pz);
    }
    rings.push(ring);
  }

  const pCount = 6;
  for (let i = 0; i < rings.length - 1; i++) {
    const r0 = rings[i];
    const r1 = rings[i + 1];
    for (let j = 0; j < pCount; j++) {
      const jn = (j + 1) % pCount;
      indices.push(r0[j], r1[j], r1[jn], r0[j], r1[jn], r0[jn]);
    }
  }

  // Cap left (-X) and right (+X) outer winglet ends
  const rLeft = rings[0];
  const rRight = rings[rings.length - 1];
  for (let j = 1; j < pCount - 1; j++) {
    indices.push(rLeft[0], rLeft[j + 1], rLeft[j]);
    indices.push(rRight[0], rRight[j], rRight[j + 1]);
  }

  const normals: number[] = [];
  VertexData.ComputeNormals(positions, indices, normals, { useRightHandedSystem: true });

  const spoilerMesh = new Mesh(`${prefix}RearSpoiler_Ducktail_SatinBlack`, scene);
  const vd = new VertexData();
  vd.positions = positions;
  vd.normals = normals;
  vd.indices = indices;
  vd.applyToMesh(spoilerMesh, false);

  spoilerMesh.parent = bodyShell;
  spoilerMesh.material = spoilerMat;
  spoilerMesh.receiveShadows = true;
  return spoilerMesh;
}

export function upgradeChallengerPaintAndGlass(rootNode: TransformNode): void {
  const allNodes = [rootNode, ...rootNode.getDescendants(false)];
  const visited = new Set<Material>();

  for (const n of allNodes) {
    if (!(n instanceof AbstractMesh) || !n.material) continue;
    const mat = n.material;
    if (!(mat instanceof PBRMaterial) || visited.has(mat)) continue;
    visited.add(mat);

    if (mat.name.includes('CarPaint_Crimson') || mat.name.endsWith('Paint')) {
      mat.metallic = 0.56;
      mat.roughness = 0.26;
      mat.environmentIntensity = 1.45;
      mat.clearCoat.isEnabled = true;
      mat.clearCoat.intensity = 0.78;
      mat.clearCoat.roughness = 0.08;
      mat.clearCoat.indexOfRefraction = 1.56;
      mat.clearCoat.isTintEnabled = false;
    } else if (mat.name.includes('Cabin_Glass')) {
      mat.albedoColor = Color3.FromHexString('#030408');
      mat.metallic = 0.26;
      mat.roughness = 0.02;
      mat.alpha = 0.87;
      mat.transparencyMode = Material.MATERIAL_ALPHABLEND;
      mat.environmentIntensity = 1.85;
      mat.clearCoat.isEnabled = true;
      mat.clearCoat.intensity = 1.0;
      mat.clearCoat.roughness = 0.015;
      mat.clearCoat.indexOfRefraction = 1.68;
      mat.clearCoat.isTintEnabled = false;
    } else if (mat.name.includes('Chrome_Mirror')) {
      mat.metallic = 1.0;
      mat.roughness = 0.03;
      mat.environmentIntensity = 1.55;
    }
  }
}

function buildRevolvedRingMesh(
  name: string,
  scene: Scene,
  prof: [number, number][], // [radius, x]
  segs: number,
  flipWinding: boolean,
  mat: Material,
  parent: TransformNode,
): Mesh {
  const positions: number[] = [];
  const indices: number[] = [];
  const pLen = prof.length;

  for (let i = 0; i < segs; i++) {
    const a = (2 * Math.PI * i) / segs;
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    for (let j = 0; j < pLen; j++) {
      const [rr, xx] = prof[j];
      positions.push(xx, rr * ca, rr * sa);
    }
  }

  for (let i = 0; i < segs; i++) {
    const inext = (i + 1) % segs;
    for (let j = 0; j < pLen; j++) {
      const jn = (j + 1) % pLen;
      const a = i * pLen + j;
      const b = inext * pLen + j;
      const c = inext * pLen + jn;
      const d = i * pLen + jn;
      if (!flipWinding) {
        indices.push(a, b, c, a, c, d);
      } else {
        indices.push(a, c, b, a, d, c);
      }
    }
  }

  const normals: number[] = [];
  VertexData.ComputeNormals(positions, indices, normals, { useRightHandedSystem: true });

  const mesh = new Mesh(name, scene);
  const vd = new VertexData();
  vd.positions = positions;
  vd.normals = normals;
  vd.indices = indices;
  vd.applyToMesh(mesh, false);

  mesh.parent = parent;
  mesh.material = mat;
  mesh.receiveShadows = true;
  return mesh;
}

export function upgradeChallengerWheels(
  rootNode: TransformNode,
  scene: Scene,
  prefix: string,
): void {
  const allNodes = rootNode.getDescendants(false);
  const byClean = (target: string) =>
    allNodes.find((n) => stripPrefix(n.name, prefix) === target);

  // Nudge wheel track slightly outward (+1.2 cm/side) so wider 285/345 tires sit razor-flush to widebody arches
  for (const [suspName, dx] of [
    ['Suspension_FL', 0.012],
    ['Suspension_FR', -0.012],
    ['Suspension_RL', 0.012],
    ['Suspension_RR', -0.012],
  ] as [string, number][]) {
    const node = byClean(suspName);
    if (node instanceof TransformNode) {
      node.position.x += dx;
    }
  }

  // Shared materials per car for deep-dish black wheels & wide tires
  const tireMat = new PBRMaterial(`${prefix}WideTire_Mat`, scene);
  tireMat.albedoColor = Color3.FromHexString('#0b0c0f');
  tireMat.metallic = 0.02;
  tireMat.roughness = 0.78;
  tireMat.environmentIntensity = 0.75;

  const barrelMat = new PBRMaterial(`${prefix}DeepDishBlack_Mat`, scene);
  barrelMat.albedoColor = Color3.FromHexString('#090b0f');
  barrelMat.metallic = 0.74;
  barrelMat.roughness = 0.14;
  barrelMat.environmentIntensity = 1.55;
  barrelMat.clearCoat.isEnabled = true;
  barrelMat.clearCoat.intensity = 0.95;
  barrelMat.clearCoat.roughness = 0.05;

  const spokeMat = new PBRMaterial(`${prefix}BlackSpoke_Mat`, scene);
  spokeMat.albedoColor = Color3.FromHexString('#0d0f14');
  spokeMat.metallic = 0.62;
  spokeMat.roughness = 0.22;
  spokeMat.environmentIntensity = 1.40;
  spokeMat.clearCoat.isEnabled = true;
  spokeMat.clearCoat.intensity = 0.75;
  spokeMat.clearCoat.roughness = 0.10;

  const lugMat = new PBRMaterial(`${prefix}WheelLug_Mat`, scene);
  lugMat.albedoColor = Color3.FromHexString('#d1d5db');
  lugMat.metallic = 1.0;
  lugMat.roughness = 0.12;
  lugMat.environmentIntensity = 1.4;

  const rotorMat = new PBRMaterial(`${prefix}BigRotor_Mat`, scene);
  rotorMat.albedoColor = Color3.FromHexString('#9ca3af');
  rotorMat.metallic = 0.92;
  rotorMat.roughness = 0.24;
  rotorMat.environmentIntensity = 1.25;

  const wheelSpecs: { tag: string; isLeft: boolean; radius: number; width: number }[] = [
    { tag: 'FL', isLeft: true, radius: 0.345, width: 0.285 },
    { tag: 'FR', isLeft: false, radius: 0.345, width: 0.285 },
    { tag: 'RL', isLeft: true, radius: 0.355, width: 0.345 },
    { tag: 'RR', isLeft: false, radius: 0.355, width: 0.345 },
  ];

  for (const spec of wheelSpecs) {
    const wheelNode = byClean(`Wheel_${spec.tag}`);
    if (!(wheelNode instanceof TransformNode)) continue;

    // Hide old Magnum 500 submeshes
    for (const suffix of ['_Tire', '_ChromeBarrel', '_ChromeSpokes', '_DarkInserts', '_BrakeRotor']) {
      const oldPart = byClean(`Wheel_${spec.tag}${suffix}`);
      if (oldPart instanceof AbstractMesh) {
        oldPart.isVisible = false;
      }
    }

    const sign = spec.isLeft ? 1 : -1;
    const hw = spec.width * 0.5;
    const rOuter = spec.radius;
    const rRim = rOuter * 0.725; // Modern widebody 18-inch rim proportion
    const segs = 40;

    // 1. Wide low-profile radial tire
    const tireProf: [number, number][] = [
      [rRim, -hw * 0.86],
      [rRim + 0.022, -hw * 1.01],
      [rOuter - 0.022, -hw * 0.99],
      [rOuter, -hw * 0.88],
      [rOuter, hw * 0.88],
      [rOuter - 0.022, hw * 0.99],
      [rRim + 0.022, hw * 1.01],
      [rRim, hw * 0.86],
    ];
    buildRevolvedRingMesh(
      `${prefix}Wheel_${spec.tag}_WideTire`,
      scene,
      tireProf,
      segs,
      false,
      tireMat,
      wheelNode,
    );

    // 2. Deep-dish stepped gloss-black outer barrel
    const dishStepX = sign * (hw * 0.14);
    const barrelProf: [number, number][] = [
      [rRim + 0.010, sign * (hw * 0.93)],
      [rRim - 0.015, sign * (hw * 0.93)],
      [rRim - 0.023, sign * (hw * 0.42)],
      [rRim - 0.026, dishStepX],
      [rRim - 0.026, -sign * (hw * 0.78)],
      [rRim + 0.006, -sign * (hw * 0.86)],
      [rRim - 0.008, -sign * (hw * 0.86)],
      [rRim - 0.036, -sign * (hw * 0.76)],
      [rRim - 0.036, dishStepX],
      [rRim - 0.005, sign * (hw * 0.42)],
    ];
    buildRevolvedRingMesh(
      `${prefix}Wheel_${spec.tag}_DeepDishBarrel`,
      scene,
      barrelProf,
      segs,
      !spec.isLeft,
      barrelMat,
      wheelNode,
    );

    // 3. Recessed concave Split-5 (10-spoke Y-pattern) gloss-black spider + center hub
    const spokeParts: Mesh[] = [];
    const hubX = sign * (hw * 0.10);
    const rimAttachX = sign * (hw * 0.20);
    const spokeLen = rRim - 0.052;

    const hub = MeshBuilder.CreateCylinder(
      `${prefix}Hub_${spec.tag}`,
      { diameterTop: 0.118, diameterBottom: 0.132, height: 0.044, tessellation: 20 },
      scene,
    );
    hub.rotation.z = sign * -Math.PI * 0.5;
    hub.position.set(hubX + sign * 0.008, 0, 0);
    spokeParts.push(hub);

    // Inner lip step ring for crisp spoke attachment
    for (let k = 0; k < 5; k++) {
      const baseAng = (k * 72 * Math.PI) / 180;
      for (const splay of [-0.19, 0.19]) {
        const ang = baseAng + splay;
        const rMid = 0.052 + spokeLen * 0.5;
        const yMid = Math.cos(ang) * rMid;
        const zMid = Math.sin(ang) * rMid;

        const branch = MeshBuilder.CreateBox(
          `${prefix}Spk_${spec.tag}_${k}_${splay}`,
          { width: 0.024, height: spokeLen * 1.04, depth: 0.022 },
          scene,
        );
        branch.position.set((hubX + rimAttachX) * 0.5, yMid, zMid);
        // Rotate radial branch in YZ plane and tilt slightly outward into deep barrel (concave dish)
        branch.rotation.set(ang + splay * 0.42, 0, sign * -0.09);
        spokeParts.push(branch);
      }
    }

    const mergedSpokes = Mesh.MergeMeshes(spokeParts, true, true, undefined, false, false);
    if (mergedSpokes) {
      mergedSpokes.name = `${prefix}Wheel_${spec.tag}_BlackSpokes`;
      mergedSpokes.parent = wheelNode;
      mergedSpokes.material = spokeMat;
      mergedSpokes.receiveShadows = true;
    }

    // 4. Center cap ring + 5 bright metallic lug nuts recessed in the deep dish
    const lugParts: Mesh[] = [];
    const capRing = MeshBuilder.CreateCylinder(
      `${prefix}Cap_${spec.tag}`,
      { diameter: 0.056, height: 0.014, tessellation: 18 },
      scene,
    );
    capRing.rotation.z = Math.PI * 0.5;
    capRing.position.set(hubX + sign * 0.032, 0, 0);
    lugParts.push(capRing);

    for (let k = 0; k < 5; k++) {
      const ang = ((k * 72 + 36) * Math.PI) / 180;
      const lug = MeshBuilder.CreateCylinder(
        `${prefix}Lug_${spec.tag}_${k}`,
        { diameter: 0.015, height: 0.022, tessellation: 6 },
        scene,
      );
      lug.rotation.z = Math.PI * 0.5;
      lug.position.set(hubX + sign * 0.028, Math.cos(ang) * 0.046, Math.sin(ang) * 0.046);
      lugParts.push(lug);
    }

    const mergedLugs = Mesh.MergeMeshes(lugParts, true, true, undefined, false, false);
    if (mergedLugs) {
      mergedLugs.name = `${prefix}Wheel_${spec.tag}_LugNuts`;
      mergedLugs.parent = wheelNode;
      mergedLugs.material = lugMat;
      mergedLugs.receiveShadows = false;
    }

    // 5. Large slotted metallic brake rotor clearly visible behind slim black Y-spokes
    const rotor = MeshBuilder.CreateCylinder(
      `${prefix}Wheel_${spec.tag}_BigRotor`,
      { diameter: 0.39, height: 0.022, tessellation: 28 },
      scene,
    );
    rotor.rotation.z = Math.PI * 0.5;
    rotor.position.set(-sign * 0.026, 0, 0);
    rotor.parent = wheelNode;
    rotor.material = rotorMat;
    rotor.receiveShadows = true;
  }
}

export function extractCarRig(rootNode: TransformNode, prefix = 'player_'): CarRig {
  const allNodes = [rootNode, ...rootNode.getDescendants(false)];
  const nodeMap = new Map<string, TransformNode>();
  const meshMap = new Map<string, AbstractMesh>();

  for (const n of allNodes) {
    const clean = stripPrefix(n.name, prefix);
    if (n instanceof AbstractMesh) {
      meshMap.set(clean, n);
    }
    if (n instanceof TransformNode) {
      nodeMap.set(clean, n);
    }
  }

  const byName = (name: string): TransformNode | null => nodeMap.get(name) ?? null;
  const meshByName = (name: string): AbstractMesh | null => meshMap.get(name) ?? null;

  const sw = byName('SteeringWheelPivot');
  const steeringWheelBaseQuat = sw?.rotationQuaternion
    ? sw.rotationQuaternion.clone()
    : Quaternion.Identity();
  if (sw && !sw.rotationQuaternion) {
    sw.rotationQuaternion = steeringWheelBaseQuat.clone();
  }

  const suspFL = byName('Suspension_FL');
  const suspFR = byName('Suspension_FR');
  const suspRL = byName('Suspension_RL');
  const suspRR = byName('Suspension_RR');
  const rearAxle = byName('RearAxleAssembly');
  const bodyShell = byName('BodyShell');
  const interiorGroup = byName('InteriorGroup');
  const chassisFrame = byName('Chassis_Frame');
  const hoodPivot = byName('HoodPivot');
  const doorFL = byName('Door_FL_Pivot');
  const doorFR = byName('Door_FR_Pivot');
  const engineAssembly = byName('EngineAssembly');
  const engineFan = byName('EngineFanPivot');
  const shakerScoop = byName('ShakerScoopPivot');
  const driveshaft = byName('DriveshaftPivot');
  const steerFL = byName('SteerKnuckle_FL');
  const steerFR = byName('SteerKnuckle_FR');
  const wheelFL = byName('Wheel_FL');
  const wheelFR = byName('Wheel_FR');
  const wheelRL = byName('Wheel_RL');
  const wheelRR = byName('Wheel_RR');

  // Clear glTF quaternions on Euler-animated nodes once at setup
  [
    bodyShell,
    interiorGroup,
    chassisFrame,
    hoodPivot,
    doorFL,
    doorFR,
    engineAssembly,
    engineFan,
    shakerScoop,
    driveshaft,
    steerFL,
    steerFR,
    wheelFL,
    wheelFR,
    wheelRL,
    wheelRR,
    rearAxle,
  ].forEach(clearQuatForEuler);

  const exteriorPaintMeshes: AbstractMesh[] = [];
  const solidMaterials = new Map<AbstractMesh, Material>();
  const xrayMaterials = new Map<AbstractMesh, Material>();

  upgradeChallengerPaintAndGlass(rootNode);

  for (const [cleanName, mesh] of meshMap.entries()) {
    mesh.receiveShadows = true;
    const mat = mesh.material;
    if (
      mat &&
      mat instanceof PBRMaterial &&
      !mat.name.includes('CarPaint_Crimson') &&
      !mat.name.includes('Cabin_Glass') &&
      !mat.name.includes('Chrome_Mirror')
    ) {
      mat.environmentIntensity = 1.25;
    }

    const baseCleanName = cleanName.replace(/_primitive\d+$/, '');
    if (EXTERIOR_XRAY_NAMES.has(baseCleanName) && mat) {
      exteriorPaintMeshes.push(mesh);
      solidMaterials.set(mesh, mat);
      const xrayClone = mat.clone(`${mesh.name}_xray`);
      if (xrayClone) {
        xrayClone.alpha = 0.16;
        xrayClone.transparencyMode = Material.MATERIAL_ALPHABLEND;
        xrayClone.disableDepthWrite = true;
        xrayMaterials.set(mesh, xrayClone);
      }
    }
  }

  const getEmissiveMat = (meshName: string, defaultHex: string): PBRMaterial | null => {
    const m = meshByName(meshName);
    if (!m || !(m.material instanceof PBRMaterial)) return null;
    if (m.material.emissiveColor.r === 0 && m.material.emissiveColor.g === 0 && m.material.emissiveColor.b === 0) {
      m.material.emissiveColor = Color3.FromHexString(defaultHex);
    }
    return m.material;
  };

  if (!rootNode.rotationQuaternion) {
    rootNode.rotationQuaternion = Quaternion.Identity();
  }

  return {
    root: rootNode,
    bodyShell,
    interiorGroup,
    chassisFrame,
    hoodPivot,
    doorFL,
    doorFR,
    engineAssembly,
    engineFan,
    shakerScoop,
    driveshaft,
    steeringWheel: sw,
    steeringWheelBaseQuat,
    steerFL,
    steerFR,
    wheelFL,
    wheelFR,
    wheelRL,
    wheelRR,
    suspFL,
    suspFR,
    suspRL,
    suspRR,
    rearAxle,
    headlightMat: getEmissiveMat('HeadlightLamps', '#fff2d4'),
    taillightMat: getEmissiveMat('TaillightLamps', '#ff2410'),
    markerMat: getEmissiveMat('MarkerLamps', '#f59e0b'),
    rearMarkerMat: getEmissiveMat('RearSideMarkers', '#dc2626'),
    exteriorPaintMeshes,
    solidMaterials,
    xrayMaterials,
    baseHeights: {
      suspFL: suspFL ? suspFL.position.y : FRONT_RADIUS,
      suspFR: suspFR ? suspFR.position.y : FRONT_RADIUS,
      suspRL: suspRL ? suspRL.position.y : REAR_RADIUS,
      suspRR: suspRR ? suspRR.position.y : REAR_RADIUS,
      rearAxle: rearAxle ? rearAxle.position.y : REAR_RADIUS,
      bodyY: bodyShell ? bodyShell.position.y : 0,
    },
  };
}

export class ChallengerMechanicsController {
  public rig: CarRig;
  public physNode: TransformNode;
  public physBody: PhysicsBody;

  public pos = new Vector3(0, groundHeightAt(0, 0), 0);
  public yaw = 0; // radians, 0 = facing +Z
  public speed = 0; // m/s signed (+ forward, - reverse)
  public steer = 0; // -1..1 smoothed
  public rpm = 840;
  public gear = 1; // 1..4, 0 = N, -1 = R

  private hoodAnim = 0;
  private doorAnim = 0;
  private pitchRad = 0;
  private rollRad = 0;
  private driftSlipRad = 0;
  public slopePitchRad = 0;
  public slopeRollRad = 0;
  private heaveY = groundHeightAt(0, 0);
  private prevSpeed = 0;
  private yawRate = 0;
  private latVel = 0;
  private fanAngle = 0;
  private driveshaftAngle = 0;
  private wheelAngleFront = 0;
  private wheelAngleRear = 0;
  private engineTorqueRock = 0;
  private currentXray = false;
  private elapsed = 0;
  private suspOffsets: [number, number, number, number] = [0, 0, 0, 0];

  private headlightLeftSpot: SpotLight;
  private headlightRightSpot: SpotLight;
  private taillightReflectLight: PointLight;
  private impactCooldown = 0;
  private lastCommandedVx = 0;
  private lastCommandedVz = 0;
  private hasPrevCommand = false;
  private pendingImpactSpeed = 0;
  private needsPreStepSync = false;

  constructor(rig: CarRig, scene: Scene, isSoftwareGl: boolean) {
    this.rig = rig;
    const startY = groundHeightAt(0, 0);
    this.pos.set(0, startY, 0);
    this.heaveY = startY;

    // Dedicated Havok Dynamic Rigid Body node (car chassis OBB: 2.08m x 1.15m x 4.84m)
    this.physNode = new TransformNode('player_phys', scene);
    this.physNode.position.set(0, startY, 0);
    this.physNode.rotationQuaternion = Quaternion.Identity();

    this.physBody = new PhysicsBody(this.physNode, PhysicsMotionType.DYNAMIC, false, scene);
    const carShape = new PhysicsShapeBox(
      new Vector3(0, 0.72, 0),
      Quaternion.Identity(),
      new Vector3(2.08, 1.15, 4.84),
      scene,
    );
    carShape.material = { restitution: 0.25, friction: 0.1 };
    this.physBody.shape = carShape;
    this.physBody.setMassProperties({
      mass: 1650,
      centerOfMass: new Vector3(0, 0.55, 0),
      // Infinite pitch/roll inertia so Havok never flips the car, only yaws on impacts
      inertia: new Vector3(1e9, 3800, 1e9),
    });
    this.physBody.setGravityFactor(0);
    this.physBody.setLinearDamping(0);
    this.physBody.setAngularDamping(2.0);
    this.physBody.disablePreStep = true;

    // Front quad headlight SpotLights attached to visual car root (lowered with widebody stance)
    this.headlightLeftSpot = new SpotLight(
      'headlightL',
      new Vector3(0.61, 0.51, 2.38),
      new Vector3(0, -0.04, 1).normalize(),
      Math.PI / 4.2,
      10,
      scene,
    );
    this.headlightLeftSpot.parent = rig.root;
    this.headlightLeftSpot.diffuse = Color3.FromHexString('#fff1d6');
    this.headlightLeftSpot.intensity = isSoftwareGl ? 0 : 38;
    this.headlightLeftSpot.range = 36;
    this.headlightLeftSpot.setEnabled(!isSoftwareGl);

    this.headlightRightSpot = new SpotLight(
      'headlightR',
      new Vector3(-0.61, 0.51, 2.38),
      new Vector3(0, -0.04, 1).normalize(),
      Math.PI / 4.2,
      10,
      scene,
    );
    this.headlightRightSpot.parent = rig.root;
    this.headlightRightSpot.diffuse = Color3.FromHexString('#fff1d6');
    this.headlightRightSpot.intensity = isSoftwareGl ? 0 : 38;
    this.headlightRightSpot.range = 36;
    this.headlightRightSpot.setEnabled(!isSoftwareGl);

    // Rear taillight PointLight casting soft red specular reflection onto textured asphalt
    this.taillightReflectLight = new PointLight(
      'taillightReflectLight',
      new Vector3(0, 0.58, -2.65),
      scene,
    );
    this.taillightReflectLight.parent = rig.root;
    this.taillightReflectLight.diffuse = Color3.FromHexString('#ff2212');
    this.taillightReflectLight.specular = Color3.FromHexString('#ff3e24');
    this.taillightReflectLight.intensity = isSoftwareGl ? 0 : 4.2;
    this.taillightReflectLight.range = 10.5;
    this.taillightReflectLight.setEnabled(!isSoftwareGl);
  }

  public resetPosition() {
    const startY = groundHeightAt(0, 0);
    this.pos.set(0, startY, 0);
    this.yaw = 0;
    this.speed = 0;
    this.prevSpeed = 0;
    this.latVel = 0;
    this.steer = 0;
    this.gear = 1;
    this.pitchRad = 0;
    this.rollRad = 0;
    this.driftSlipRad = 0;
    this.slopePitchRad = 0;
    this.slopeRollRad = 0;
    this.heaveY = startY;
    this.hasPrevCommand = false;
    this.lastCommandedVx = 0;
    this.lastCommandedVz = 0;
    this.pendingImpactSpeed = 0;

    this.physBody.disablePreStep = false;
    this.needsPreStepSync = true;
    this.physNode.position.set(0, startY, 0);
    if (this.physNode.rotationQuaternion) {
      this.physNode.rotationQuaternion.copyFromFloats(0, 0, 0, 1);
    }
    this.physBody.setLinearVelocity(Vector3.Zero());
    this.physBody.setAngularVelocity(Vector3.Zero());
  }

  public shiftUp() {
    if (this.gear < 4) {
      this.gear += 1;
    }
  }

  public shiftDown() {
    if (this.gear > 0) {
      this.gear -= 1;
    } else if (this.gear === 0 && this.speed < 2.2) {
      this.gear = -1;
    }
  }

  public setXray(enabled: boolean) {
    if (this.currentXray === enabled) return;
    this.currentXray = enabled;
    for (const mesh of this.rig.exteriorPaintMeshes) {
      const target = enabled
        ? this.rig.xrayMaterials.get(mesh)
        : this.rig.solidMaterials.get(mesh);
      if (target) mesh.material = target;
    }
  }

  /**
   * Called BEFORE scene.render() steps Havok physics.
   * Reads post-collision Havok state from last step, applies engine/steering/grip,
   * and feeds linear & angular velocity into Havok.
   */
  public prePhysicsStep(dt: number, input: CarInputState, flags: CarControlFlags) {
    const safeDt = Math.min(dt, 0.05);
    this.elapsed += safeDt;
    if (this.impactCooldown > 0) this.impactCooldown = Math.max(0, this.impactCooldown - safeDt);

    this.setXray(flags.xrayMode);

    if (this.needsPreStepSync) {
      this.needsPreStepSync = false;
    } else {
      this.physBody.disablePreStep = true;
    }

    // Read Havok post-collision position, orientation, and linear velocity
    this.pos.x = this.physNode.position.x;
    this.pos.z = this.physNode.position.z;
    if (this.physNode.rotationQuaternion) {
      this.yaw = extractYawFromQuat(this.physNode.rotationQuaternion);
    }

    this.physBody.getLinearVelocityToRef(_tmpVel);
    this.pendingImpactSpeed = 0;
    if (this.hasPrevCommand) {
      const dvx = _tmpVel.x - this.lastCommandedVx;
      const dvz = _tmpVel.z - this.lastCommandedVz;
      const deltaV = Math.hypot(dvx, dvz);
      if (deltaV > 2.2 && this.impactCooldown <= 0) {
        this.pendingImpactSpeed = deltaV;
        this.impactCooldown = 0.16;
      }
    }

    const preSinY = Math.sin(this.yaw);
    const preCosY = Math.cos(this.yaw);
    const postForward = _tmpVel.x * preSinY + _tmpVel.z * preCosY;
    const postLateral = _tmpVel.x * preCosY - _tmpVel.z * preSinY;

    if (this.hasPrevCommand) {
      this.speed = postForward;
      this.latVel = postLateral * Math.exp(-8.5 * safeDt);
    }

    // Hard map perimeter containment
    const minX = MAP_BOUNDS.minX + 12;
    const maxX = MAP_BOUNDS.maxX - 12;
    const minZ = MAP_BOUNDS.minZ + 12;
    const maxZ = MAP_BOUNDS.maxZ - 12;
    if (this.pos.x < minX || this.pos.x > maxX || this.pos.z < minZ || this.pos.z > maxZ) {
      this.physBody.disablePreStep = false;
      this.needsPreStepSync = true;
      this.pos.x = clamp(this.pos.x, minX, maxX);
      this.pos.z = clamp(this.pos.z, minZ, maxZ);
      this.physNode.position.x = this.pos.x;
      this.physNode.position.z = this.pos.z;
      this.speed *= 0.6;
    }

    const isSport = flags.driveMode === 'sport';
    const isDrift = flags.driveMode === 'drift';
    const isManual = flags.transmissionMode === 'manual';

    // 1. Speed-sensitive steering tuned per driving style
    const absSpeedPre = Math.abs(this.speed);
    const activeMaxSteerRad = isDrift ? 34 * DEG2RAD : MAX_STEER_RAD;
    const steerSpeedFactor = isDrift
      ? 0.32 + 0.68 * Math.exp(-absSpeedPre / 18.5)
      : isSport
        ? 0.22 + 0.78 * Math.exp(-absSpeedPre / 15.8)
        : 0.18 + 0.82 * Math.exp(-absSpeedPre / 14.5);
    const targetSteer = input.steerInput * steerSpeedFactor;
    const isTurningIn = Math.abs(targetSteer) > Math.abs(this.steer);
    const turnInDamp = isSport ? 8.4 : isDrift ? 7.6 : 6.5;
    this.steer = damp(this.steer, targetSteer, isTurningIn ? turnInDamp : 9.8, safeDt);

    // 2. TorqueFlite 4-Speed Gearbox (Auto OR Pushbutton Manual)
    const maxReverseSpeed = 13.5;
    const torqueMult = isSport ? 1.15 : isDrift ? 1.1 : 1.0;
    const maxCarSpeed = isSport ? GEAR_MAX_SPEEDS[3] * 1.05 : GEAR_MAX_SPEEDS[3];
    let accel = 0;
    const kickdown = input.throttle > 0.85 ? 1.0 : 0.0;

    if (input.handbrake) {
      if (Math.abs(this.speed) > 0.2) {
        accel = -Math.sign(this.speed) * (isDrift ? 17.5 : 21.0);
      } else {
        this.speed = 0;
      }
    } else if (isManual) {
      if (input.brake > 0.02) {
        if (Math.abs(this.speed) > 0.25) {
          accel = -Math.sign(this.speed) * 24.5 * input.brake;
        } else {
          this.speed = 0;
        }
      } else if (this.gear === 0) {
        const drag = 0.28 * this.speed + 0.01 * this.speed * Math.abs(this.speed);
        accel = -drag;
        if (Math.abs(this.speed) < 0.08) this.speed = 0;
      } else if (this.gear === -1) {
        if (input.throttle > 0.01) {
          if (this.speed > 0.35) {
            accel = -20.0 * input.throttle;
          } else {
            const revRatio = clamp(-this.speed / maxReverseSpeed, 0, 1);
            accel = -10.4 * torqueMult * (1.0 - 0.68 * revRatio) * input.throttle;
          }
        } else {
          const drag = 0.42 * this.speed + 0.011 * this.speed * Math.abs(this.speed);
          accel = -drag;
          if (Math.abs(this.speed) < 0.08) this.speed = 0;
        }
      } else {
        const gearIdx = clamp(this.gear - 1, 0, 3);
        const maxGearSpd = GEAR_MAX_SPEEDS[gearIdx] * (isSport ? 1.05 : 1.0);
        const baseTorque = GEAR_TORQUE[gearIdx] * torqueMult;
        if (input.throttle > 0.01) {
          if (this.speed < -0.35) {
            accel = 20.0 * input.throttle;
          } else {
            const fwd = Math.max(0, this.speed);
            const speedRatio = fwd / maxGearSpd;
            const lugFactor = gearIdx >= 1 ? 0.52 + 0.48 * Math.min(1, fwd / (maxGearSpd * 0.32)) : 1.0;
            const limiterFade = speedRatio > 0.94 ? Math.max(-0.4, 1.0 - (speedRatio - 0.94) / 0.06) : 1.0;
            accel =
              baseTorque * lugFactor * (1.0 - 0.38 * Math.min(1, speedRatio)) * limiterFade * input.throttle;
          }
        } else {
          const engineBrake = (4 - gearIdx) * 0.24;
          const drag = (0.36 + engineBrake) * this.speed + 0.011 * this.speed * Math.abs(this.speed);
          accel = -drag;
          if (Math.abs(this.speed) < 0.08) this.speed = 0;
        }
      }
    } else if (input.brake > 0.02) {
      if (this.speed > 0.45) {
        accel = -24.0 * input.brake;
      } else {
        this.gear = -1;
        const revRatio = clamp(-this.speed / maxReverseSpeed, 0, 1);
        accel = -9.2 * torqueMult * (1.0 - 0.68 * revRatio) * input.brake;
      }
    } else if (input.throttle > 0.01) {
      if (this.speed < -0.35) {
        accel = 20.0 * input.throttle;
      } else {
        if (this.gear < 1) this.gear = 1;
        const fwd = Math.max(0, this.speed);
        const shiftBias = isSport ? 1.08 : 1.0;
        if (this.gear === 1 && fwd > 15.0 * shiftBias) this.gear = 2;
        else if (this.gear === 2 && fwd > 26.8 * shiftBias) this.gear = 3;
        else if (this.gear === 3 && fwd > 40.5 * shiftBias) this.gear = 4;
        else if (this.gear === 4 && fwd < 34.5 + kickdown * 4.0) this.gear = 3;
        else if (this.gear === 3 && fwd < 21.5 + kickdown * 3.0) this.gear = 2;
        else if (this.gear === 2 && fwd < 10.5 + kickdown * 2.0) this.gear = 1;

        const gearIdx = this.gear - 1;
        const maxGearSpd = GEAR_MAX_SPEEDS[gearIdx] * (isSport ? 1.05 : 1.0);
        const baseTorque = GEAR_TORQUE[gearIdx] * torqueMult;
        const speedRatio = clamp(fwd / maxGearSpd, 0, 1);
        accel = baseTorque * (1.0 - 0.44 * speedRatio) * input.throttle;
      }
    } else {
      const drag = 0.36 * this.speed + 0.011 * this.speed * Math.abs(this.speed);
      accel = -drag;
      if (Math.abs(this.speed) < 0.08) this.speed = 0;
      if (this.speed >= 0) {
        if (this.speed < 10.0) this.gear = 1;
        else if (this.speed < 21.0) this.gear = 2;
        else if (this.speed < 34.0) this.gear = 3;
      }
    }

    const centerSteerPre = this.steer * activeMaxSteerRad;
    const approxLatG =
      Math.abs(centerSteerPre) > 0.002
        ? (this.speed * this.speed * Math.tan(Math.abs(centerSteerPre))) / WHEELBASE
        : 0;
    accel -= Math.sign(this.speed) * Math.min(3.5, approxLatG * (isDrift ? 0.025 : 0.045));

    this.speed = clamp(this.speed + accel * safeDt, -maxReverseSpeed, maxCarSpeed);

    // 3. Bicycle Kinematics & Yaw Rate
    const centerSteerRad = this.steer * activeMaxSteerRad;
    this.yawRate = 0;
    if (Math.abs(this.speed) > 0.08 && Math.abs(centerSteerRad) > 0.002) {
      const turnRadius = WHEELBASE / Math.tan(centerSteerRad);
      this.yawRate = this.speed / turnRadius;
      if (isDrift && this.speed > 7.0 && (input.throttle > 0.35 || input.handbrake)) {
        this.yawRate *= 1.18;
      }
    }

    const targetDriftSlip =
      isDrift && this.speed > 8.0 && Math.abs(this.steer) > 0.14 && (input.throttle > 0.3 || input.handbrake)
        ? this.steer * 0.22 * Math.min(1, (this.speed - 8) / 22)
        : 0;
    this.driftSlipRad = damp(this.driftSlipRad, targetDriftSlip, 6.5, safeDt);

    // Command Havok rigid-body velocities (XZ drive + smooth vertical ground tracking)
    const sinY = Math.sin(this.yaw);
    const cosY = Math.cos(this.yaw);
    const targetGroundY = groundHeightAt(this.pos.x, this.pos.z);
    const vy = (targetGroundY - this.physNode.position.y) * 24.0;

    const vx = sinY * this.speed + cosY * this.latVel;
    const vz = cosY * this.speed - sinY * this.latVel;
    this.lastCommandedVx = vx;
    this.lastCommandedVz = vz;
    this.hasPrevCommand = true;

    this.physBody.setLinearVelocity(new Vector3(vx, vy, vz));
    this.physBody.setAngularVelocity(new Vector3(0, this.yawRate, 0));
  }

  /**
   * Called AFTER Havok steps (inside scene.onAfterPhysicsObservable)
   * so car meshes, wheels, suspension, and camera render the exact resolved pose.
   */
  public postPhysicsSync(dt: number, input: CarInputState, flags: CarControlFlags, isSoftwareGl: boolean): CarTelemetry {
    const safeDt = Math.min(dt, 0.05);

    // Read Havok-resolved XZ position and yaw right after physics step
    this.pos.x = this.physNode.position.x;
    this.pos.z = this.physNode.position.z;
    if (this.physNode.rotationQuaternion) {
      this.yaw = extractYawFromQuat(this.physNode.rotationQuaternion);
    }

    const isDrift = flags.driveMode === 'drift';
    const isSport = flags.driveMode === 'sport';
    const isManual = flags.transmissionMode === 'manual';
    const activeMaxSteerRad = isDrift ? 34 * DEG2RAD : MAX_STEER_RAD;
    const centerSteerRad = this.steer * activeMaxSteerRad;

    const sinY = Math.sin(this.yaw);
    const cosY = Math.cos(this.yaw);

    // 4. Ackermann Front Steering Geometry
    let flAngle = centerSteerRad;
    let frAngle = centerSteerRad;
    if (Math.abs(centerSteerRad) > 0.01) {
      const r = WHEELBASE / Math.tan(Math.abs(centerSteerRad));
      const inner = Math.atan(WHEELBASE / Math.max(0.6, r - TRACK_WIDTH * 0.5));
      const outer = Math.atan(WHEELBASE / (r + TRACK_WIDTH * 0.5));
      if (centerSteerRad > 0) {
        flAngle = inner;
        frAngle = outer;
      } else {
        flAngle = -outer;
        frAngle = -inner;
      }
    }

    if (this.rig.steerFL) this.rig.steerFL.rotation.y = flAngle;
    if (this.rig.steerFR) this.rig.steerFR.rotation.y = frAngle;

    if (this.rig.steeringWheel && this.rig.steeringWheel.rotationQuaternion) {
      Quaternion.RotationAxisToRef(Axis.Z, this.steer * 6.5, _tmpQuat);
      this.rig.steeringWheelBaseQuat.multiplyToRef(_tmpQuat, this.rig.steeringWheel.rotationQuaternion);
    }

    // 5. Wheel Spin & Gearbox Engine RPM
    const absSpeed = Math.abs(this.speed);
    const wheelOmegaRear = this.speed / REAR_RADIUS;
    const wheelOmegaFront = this.speed / FRONT_RADIUS;
    const isBurnout =
      (input.handbrake || (this.gear === 1 && input.brake > 0.2)) &&
      input.throttle > 0.25 &&
      absSpeed < 1.5;

    this.wheelAngleFront += wheelOmegaFront * safeDt;
    this.wheelAngleRear += (isBurnout ? 20.0 : wheelOmegaRear) * safeDt;

    if (this.rig.wheelFL) this.rig.wheelFL.rotation.x = this.wheelAngleFront;
    if (this.rig.wheelFR) this.rig.wheelFR.rotation.x = this.wheelAngleFront;
    if (this.rig.wheelRL) this.rig.wheelRL.rotation.x = this.wheelAngleRear;
    if (this.rig.wheelRR) this.rig.wheelRR.rotation.x = this.wheelAngleRear;

    this.driveshaftAngle += (isBurnout ? 20.0 : wheelOmegaRear) * FINAL_DRIVE * safeDt;
    if (this.rig.driveshaft) this.rig.driveshaft.rotation.z = this.driveshaftAngle;

    let targetRpm = 840;
    if (
      input.revBlip ||
      this.gear === 0 ||
      isBurnout ||
      (absSpeed < 0.35 && input.throttle > 0.05 && input.brake < 0.05)
    ) {
      const revInput = input.revBlip ? 1.0 : input.throttle;
      targetRpm = 840 + revInput * 5450;
    } else {
      const ratio = this.gear === -1 ? 2.68 : GEAR_RATIOS[this.gear - 1];
      const wheelRpm = (absSpeed / (2 * Math.PI * REAR_RADIUS)) * 60;
      targetRpm = Math.max(840, wheelRpm * ratio * FINAL_DRIVE * 1.15 + input.throttle * 550);
    }
    targetRpm = clamp(targetRpm, 800, 6500);
    this.rpm = damp(this.rpm, targetRpm, input.throttle > 0.1 || input.revBlip ? 9.0 : 4.2, safeDt);

    this.fanAngle += (this.rpm / 60) * Math.PI * 2 * 0.22 * safeDt;
    if (this.rig.engineFan) this.rig.engineFan.rotation.z = this.fanAngle;

    // 6. V8 Torque Rock & Shaker Hood Scoop Vibration
    const torqueImpulse = (input.revBlip ? 1.0 : input.throttle) * 0.042;
    const camIdleLope = Math.sin(this.elapsed * 28.0) * 0.004 + Math.sin(this.elapsed * 43.0) * 0.002;
    const highRpmBuzz =
      Math.sin(this.elapsed * (40 + this.rpm * 0.02)) * (0.0015 + (this.rpm / 6500) * 0.004);
    this.engineTorqueRock = damp(this.engineTorqueRock, torqueImpulse, 10.0, safeDt);

    if (this.rig.engineAssembly) {
      this.rig.engineAssembly.rotation.z = -(this.engineTorqueRock + camIdleLope + highRpmBuzz);
    }
    if (this.rig.shakerScoop) {
      this.rig.shakerScoop.rotation.z = -(this.engineTorqueRock * 0.65 + highRpmBuzz * 1.2);
    }

    // 7. 4-Corner Ground Sampling & Suspension Articulation + Pitch/Roll
    const getCornerWorld = (lx: number, lz: number) => ({
      x: this.pos.x + lx * cosY + lz * sinY,
      z: this.pos.z - lx * sinY + lz * cosY,
    });
    const wFL = getCornerWorld(0.805, 1.42);
    const wFR = getCornerWorld(-0.805, 1.42);
    const wRL = getCornerWorld(0.825, -1.38);
    const wRR = getCornerWorld(-0.825, -1.38);

    const gFL = groundHeightAt(wFL.x, wFL.z);
    const gFR = groundHeightAt(wFR.x, wFR.z);
    const gRL = groundHeightAt(wRL.x, wRL.z);
    const gRR = groundHeightAt(wRR.x, wRR.z);

    const avgGroundY = (gFL + gFR + gRL + gRR) * 0.25;
    this.heaveY = damp(this.heaveY, avgGroundY, 16.0, safeDt);
    this.pos.y = this.heaveY;

    const gFront = (gFL + gFR) * 0.5;
    const gRear = (gRL + gRR) * 0.5;
    const gLeft = (gFL + gRL) * 0.5;
    const gRight = (gFR + gRR) * 0.5;

    const targetSlopePitch = -Math.atan2(gFront - gRear, WHEELBASE);
    const targetSlopeRoll = Math.atan2(gLeft - gRight, TRACK_WIDTH);
    this.slopePitchRad = damp(this.slopePitchRad, targetSlopePitch, 12.0, safeDt);
    this.slopeRollRad = damp(this.slopeRollRad, targetSlopeRoll, 12.0, safeDt);

    const longAccel = (this.speed - this.prevSpeed) / Math.max(safeDt, 0.001);
    this.prevSpeed = this.speed;
    const latAccel = this.speed * this.yawRate;

    const rollScale = isSport ? 0.78 : 1.0;
    const targetPitch = clamp(-longAccel * 0.0042, -0.055, 0.055);
    const targetRoll = clamp(latAccel * 0.0055 * rollScale, -0.065, 0.065);
    this.pitchRad = damp(this.pitchRad, targetPitch, 9.0, safeDt);
    this.rollRad = damp(this.rollRad, targetRoll, 9.5, safeDt);

    const cornerPlaneFront = -this.slopePitchRad * (WHEELBASE * 0.5);
    const cornerPlaneLeft = this.slopeRollRad * (TRACK_WIDTH * 0.5);
    const dFL = clamp(gFL - (this.heaveY + cornerPlaneFront + cornerPlaneLeft), -0.08, 0.1);
    const dFR = clamp(gFR - (this.heaveY + cornerPlaneFront - cornerPlaneLeft), -0.08, 0.1);
    const dRL = clamp(gRL - (this.heaveY - cornerPlaneFront + cornerPlaneLeft), -0.08, 0.1);
    const dRR = clamp(gRR - (this.heaveY - cornerPlaneFront - cornerPlaneLeft), -0.08, 0.1);

    const rollOffset = this.rollRad * 0.72;
    const pitchOffset = this.pitchRad * 1.15;

    const tFL = dFL - pitchOffset + rollOffset;
    const tFR = dFR - pitchOffset - rollOffset;
    const tRL = dRL + pitchOffset + rollOffset;
    const tRR = dRR + pitchOffset - rollOffset;

    if (this.rig.suspFL) this.rig.suspFL.position.y = this.rig.baseHeights.suspFL + tFL;
    if (this.rig.suspFR) this.rig.suspFR.position.y = this.rig.baseHeights.suspFR + tFR;
    if (this.rig.suspRL) this.rig.suspRL.position.y = this.rig.baseHeights.suspRL + tRL;
    if (this.rig.suspRR) this.rig.suspRR.position.y = this.rig.baseHeights.suspRR + tRR;

    if (this.rig.rearAxle) {
      this.rig.rearAxle.position.y = this.rig.baseHeights.rearAxle + (tRL + tRR) * 0.5;
      this.rig.rearAxle.rotation.z = Math.atan2(tRL - tRR, TRACK_WIDTH);
    }

    this.suspOffsets = [tFL * 1000, tFR * 1000, tRL * 1000, tRR * 1000];

    for (const node of [this.rig.bodyShell, this.rig.interiorGroup, this.rig.chassisFrame]) {
      if (node) {
        node.rotation.x = this.pitchRad;
        node.rotation.z = this.rollRad;
      }
    }
    if (this.rig.engineAssembly) {
      this.rig.engineAssembly.rotation.x = this.pitchRad;
      this.rig.engineAssembly.rotation.z = this.rollRad;
      this.rig.engineAssembly.position.y = 0.47 - 1.36 * Math.sin(this.pitchRad);
    }

    // Apply visual car root transform (slope + drift slip angle)
    this.rig.root.position.set(this.pos.x, this.heaveY, this.pos.z);
    if (this.rig.root.rotationQuaternion) {
      Quaternion.RotationYawPitchRollToRef(
        this.yaw + this.driftSlipRad,
        this.slopePitchRad,
        this.slopeRollRad,
        this.rig.root.rotationQuaternion,
      );
    }

    // 8. Articulated Hood & Doors
    this.hoodAnim = damp(this.hoodAnim, flags.hoodOpen ? 1.0 : 0.0, 6.5, safeDt);
    this.doorAnim = damp(this.doorAnim, flags.doorsOpen ? 1.0 : 0.0, 6.5, safeDt);

    if (this.rig.hoodPivot) {
      this.rig.hoodPivot.rotation.x = -this.hoodAnim * 48 * DEG2RAD;
    }
    if (this.rig.doorFL) {
      this.rig.doorFL.rotation.y = -this.doorAnim * 56 * DEG2RAD;
    }
    if (this.rig.doorFR) {
      this.rig.doorFR.rotation.y = this.doorAnim * 56 * DEG2RAD;
    }

    // 9. Headlights, Taillights, Brake Lights & Hazard Blinkers
    const isBraking = (input.brake > 0.05 && this.speed > 0.45) || input.handbrake;
    if (this.rig.headlightMat) {
      this.rig.headlightMat.emissiveIntensity = flags.headlightsOn ? 4.8 : 0.35;
    }
    const spotEnabled = flags.headlightsOn && !isSoftwareGl;
    if (this.headlightLeftSpot.isEnabled() !== spotEnabled) {
      this.headlightLeftSpot.setEnabled(spotEnabled);
      this.headlightRightSpot.setEnabled(spotEnabled);
    }

    if (this.rig.taillightMat) {
      this.rig.taillightMat.emissiveIntensity = isBraking ? 5.6 : flags.headlightsOn ? 2.75 : 0.45;
    }

    const tailReflectEnabled = !isSoftwareGl && (flags.headlightsOn || isBraking);
    if (this.taillightReflectLight.isEnabled() !== tailReflectEnabled) {
      this.taillightReflectLight.setEnabled(tailReflectEnabled);
    }
    if (tailReflectEnabled) {
      this.taillightReflectLight.intensity = isBraking ? 10.5 : 4.2;
    }

    const blinkOn = flags.hazardsOn && Math.floor(this.elapsed * 2.4) % 2 === 0;
    if (this.rig.markerMat) {
      this.rig.markerMat.emissiveIntensity = blinkOn ? 4.0 : flags.headlightsOn ? 1.4 : 0.3;
    }
    if (this.rig.rearMarkerMat) {
      this.rig.rearMarkerMat.emissiveIntensity = blinkOn ? 3.5 : flags.headlightsOn ? 1.2 : 0.3;
    }

    const isParked = absSpeed < 0.15 && input.throttle < 0.05 && input.brake < 0.05;
    const gearLabel = isManual
      ? this.gear === -1
        ? 'R'
        : this.gear === 0
          ? 'N'
          : String(this.gear)
      : this.gear === -1
        ? 'R'
        : isParked
          ? 'P'
          : 'D';

    return {
      speedKmh: Math.round(absSpeed * 3.6),
      rpm: Math.round(this.rpm),
      gear: this.gear,
      gearLabel,
      steerDeg: Math.round(centerSteerRad * RAD2DEG),
      pitchDeg: Number((this.pitchRad * RAD2DEG).toFixed(1)),
      rollDeg: Number((this.rollRad * RAD2DEG).toFixed(1)),
      suspTravelMm: [
        Math.round(this.suspOffsets[0]),
        Math.round(this.suspOffsets[1]),
        Math.round(this.suspOffsets[2]),
        Math.round(this.suspOffsets[3]),
      ],
      isBraking,
      throttle: input.throttle,
      brake: input.brake,
      posX: this.pos.x,
      posZ: this.pos.z,
      yawRad: this.yaw,
      impactSpeed: this.pendingImpactSpeed,
      lap: 1,
      totalLaps: 3,
      position: 1,
      totalRacers: 5,
      lapTimeMs: 0,
      bestLapMs: null,
      totalRaceMs: 0,
      raceStarted: false,
      raceFinished: false,
      isVictory: false,
      npcDots: [],
      standings: [],
    };
  }
}

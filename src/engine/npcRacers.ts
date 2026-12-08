import {
  AbstractMesh,
  AssetContainer,
  Color3,
  PBRMaterial,
  PhysicsBody,
  PhysicsMotionType,
  PhysicsShapeBox,
  Quaternion,
  Scene,
  TransformNode,
  Vector3,
} from '@babylonjs/core';
import {
  extractYawFromQuat,
  upgradeChallengerPaintAndGlass,
} from './carMechanics';
import type { ExhaustVehicleSource } from './exhaustSmoke';
import {
  findNearestWaypointIdx,
  FINISH_T,
  getCircuitLength,
  getTrackProgressFromXZ,
  groundHeightAt,
  TRACK_WAYPOINTS,
} from './mapLayout';

export interface NpcTelemetryDot {
  id: number;
  name: string;
  colorHex: string;
  posX: number;
  posZ: number;
  yawRad: number;
  totalProgress: number;
}

interface NpcSpec {
  id: number;
  name: string;
  cssHex: string;
  startX: number;
  startZ: number;
  baseTopSpeedMs: number;
  cornerSkill: number;
  preferredLane: number;
}

const NPC_SPECS: NpcSpec[] = [
  {
    id: 1,
    name: 'Vortex #17',
    cssHex: '#f97316',
    startX: -3.2,
    startZ: 7.5,
    baseTopSpeedMs: 47.5,
    cornerSkill: 0.96,
    preferredLane: -2.4,
  },
  {
    id: 2,
    name: 'Plum Fury #44',
    cssHex: '#a855f7',
    startX: 3.2,
    startZ: 5.0,
    baseTopSpeedMs: 45.2,
    cornerSkill: 0.93,
    preferredLane: 2.3,
  },
  {
    id: 3,
    name: 'Venom #08',
    cssHex: '#84cc16',
    startX: -3.2,
    startZ: -6.0,
    baseTopSpeedMs: 43.0,
    cornerSkill: 0.9,
    preferredLane: -1.8,
  },
  {
    id: 4,
    name: 'Cobalt #23',
    cssHex: '#3b82f6',
    startX: 3.2,
    startZ: -8.5,
    baseTopSpeedMs: 40.8,
    cornerSkill: 0.87,
    preferredLane: 2.0,
  },
];

const _tmpVel = new Vector3();

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function damp(current: number, target: number, lambda: number, dt: number): number {
  return current + (target - current) * (1 - Math.exp(-lambda * dt));
}

interface NpcCarInstance {
  spec: NpcSpec;
  root: TransformNode;
  bodyShell: TransformNode | null;
  physNode: TransformNode;
  physBody: PhysicsBody;
  steerFL: TransformNode | null;
  steerFR: TransformNode | null;
  wheelFL: TransformNode | null;
  wheelFR: TransformNode | null;
  wheelRL: TransformNode | null;
  wheelRR: TransformNode | null;
  pos: { x: number; y: number; z: number };
  yaw: number;
  speed: number;
  steerAngle: number;
  throttleEst: number;
  driftFactor: number;
  wheelSpin: number;
  trackIdx: number;
  laneOffset: number;
  avoidOffset: number;
  completedLaps: number;
  lapProgress: number;
  prevLapProgress: number;
  checkpointMask: number;
  pitchRad: number;
  rollRad: number;
  needsPreStepSync: boolean;
}

export class NpcRacerManager {
  private npcs: NpcCarInstance[] = [];
  private readonly totalLen = getCircuitLength();

  constructor(scene: Scene, container: AssetContainer) {
    this.spawnNpcs(scene, container);
  }

  public getProgressFromXZ(x: number, z: number, hintIdx?: number) {
    return getTrackProgressFromXZ(x, z, hintIdx);
  }

  public getShadowCasterMeshes(): AbstractMesh[] {
    const casters: AbstractMesh[] = [];
    for (const npc of this.npcs) {
      const prefix = `npc${npc.spec.id}_`;
      for (const mesh of npc.root.getChildMeshes(false)) {
        const clean = mesh.name.startsWith(prefix) ? mesh.name.slice(prefix.length) : mesh.name;
        if (clean.includes('Glass')) continue;
        casters.push(mesh);
      }
    }
    return casters;
  }

  private spawnNpcs(scene: Scene, container: AssetContainer) {
    for (const spec of NPC_SPECS) {
      const prefix = `npc${spec.id}_`;
      const inst = container.instantiateModelsToScene(
        (name) => `${prefix}${name}`,
        false,
        { doNotInstantiate: true },
      );

      const root = (inst.rootNodes[0] as TransformNode) ?? new TransformNode(`${prefix}root`, scene);
      root.rotationQuaternion = Quaternion.Identity();

      const allDescendants = [root, ...root.getDescendants(false)];
      const nodeByName = new Map<string, TransformNode>();

      // Clone only paint & lamp materials per NPC (share interior/chrome/rubber across all cars!)
      const customPaintCache = new Map<string, PBRMaterial>();

      for (const node of allDescendants) {
        const clean = node.name.startsWith(prefix) ? node.name.slice(prefix.length) : node.name;
        if (node instanceof TransformNode) {
          nodeByName.set(clean, node);
        }
        if (node instanceof AbstractMesh) {
          node.receiveShadows = true;
          const m = node.material;
          if (m && m instanceof PBRMaterial) {
            if (m.name === 'CarPaint_Crimson') {
              let painted = customPaintCache.get(m.name);
              if (!painted) {
                painted = m.clone(`${prefix}Paint`);
                painted.albedoColor = Color3.FromHexString(spec.cssHex);
                painted.environmentIntensity = 1.25;
                painted.clearCoat.isEnabled = true;
                painted.clearCoat.intensity = 0.85;
                painted.clearCoat.roughness = 0.08;
                customPaintCache.set(m.name, painted);
              }
              node.material = painted;
            } else if (m.name === 'Lamp_Headlight') {
              let hl = customPaintCache.get(m.name);
              if (!hl) {
                hl = m.clone(`${prefix}Headlight`);
                hl.emissiveColor = Color3.FromHexString('#fff1c9');
                hl.emissiveIntensity = 1.8;
                customPaintCache.set(m.name, hl);
              }
              node.material = hl;
            } else if (m.name === 'Lamp_Taillight') {
              let tl = customPaintCache.get(m.name);
              if (!tl) {
                tl = m.clone(`${prefix}Taillight`);
                tl.emissiveColor = Color3.FromHexString('#ef1919');
                tl.emissiveIntensity = 2.6;
                customPaintCache.set(m.name, tl);
              }
              node.material = tl;
            }
          }
        }
      }

      upgradeChallengerPaintAndGlass(root);

      const clearQuat = (n: TransformNode | null) => {
        if (!n) return;
        if (n.rotationQuaternion) {
          n.rotation = n.rotationQuaternion.toEulerAngles();
          n.rotationQuaternion = null;
        }
      };

      const bodyShell = nodeByName.get('BodyShell') ?? null;
      const steerFL = nodeByName.get('SteerKnuckle_FL') ?? null;
      const steerFR = nodeByName.get('SteerKnuckle_FR') ?? null;
      const wheelFL = nodeByName.get('Wheel_FL') ?? null;
      const wheelFR = nodeByName.get('Wheel_FR') ?? null;
      const wheelRL = nodeByName.get('Wheel_RL') ?? null;
      const wheelRR = nodeByName.get('Wheel_RR') ?? null;
      [steerFL, steerFR, wheelFL, wheelFR, wheelRL, wheelRR].forEach(clearQuat);

      const y = groundHeightAt(spec.startX, spec.startZ);
      const startInfo = this.getProgressFromXZ(spec.startX, spec.startZ);

      // Havok Dynamic Body for real multi-car & barrier physics
      const physNode = new TransformNode(`${prefix}phys`, scene);
      physNode.position.set(spec.startX, y, spec.startZ);
      physNode.rotationQuaternion = Quaternion.Identity();

      const physBody = new PhysicsBody(physNode, PhysicsMotionType.DYNAMIC, false, scene);
      const shape = new PhysicsShapeBox(
        new Vector3(0, 0.72, 0),
        Quaternion.Identity(),
        new Vector3(2.08, 1.15, 4.84),
        scene,
      );
      shape.material = { restitution: 0.25, friction: 0.1 };
      physBody.shape = shape;
      physBody.setMassProperties({
        mass: 1650,
        centerOfMass: new Vector3(0, 0.55, 0),
        inertia: new Vector3(1e9, 3800, 1e9),
      });
      physBody.setGravityFactor(0);
      physBody.setLinearDamping(0);
      physBody.setAngularDamping(2.0);
      physBody.disablePreStep = true;

      const npc: NpcCarInstance = {
        spec,
        root,
        bodyShell,
        physNode,
        physBody,
        steerFL,
        steerFR,
        wheelFL,
        wheelFR,
        wheelRL,
        wheelRR,
        pos: { x: spec.startX, y, z: spec.startZ },
        yaw: 0,
        speed: 0,
        steerAngle: 0,
        throttleEst: 0.12,
        driftFactor: 0,
        wheelSpin: 0,
        trackIdx: startInfo.wpIdx,
        laneOffset: spec.preferredLane,
        avoidOffset: 0,
        completedLaps: 0,
        lapProgress: startInfo.progress > 0.85 ? startInfo.progress - 1 : startInfo.progress,
        prevLapProgress: startInfo.progress,
        checkpointMask: 0,
        pitchRad: 0,
        rollRad: 0,
        needsPreStepSync: false,
      };
      this.syncNpcVisuals(npc);
      this.npcs.push(npc);
    }
  }

  public resetRace() {
    for (const npc of this.npcs) {
      const y = groundHeightAt(npc.spec.startX, npc.spec.startZ);
      npc.pos.x = npc.spec.startX;
      npc.pos.y = y;
      npc.pos.z = npc.spec.startZ;
      npc.yaw = 0;
      npc.speed = 0;
      npc.steerAngle = 0;
      npc.avoidOffset = 0;
      npc.completedLaps = 0;
      const startInfo = this.getProgressFromXZ(npc.spec.startX, npc.spec.startZ);
      npc.trackIdx = startInfo.wpIdx;
      npc.lapProgress = startInfo.progress > 0.85 ? startInfo.progress - 1 : startInfo.progress;
      npc.prevLapProgress = npc.lapProgress;
      npc.checkpointMask = 0;

      npc.physBody.disablePreStep = false;
      npc.needsPreStepSync = true;
      npc.physNode.position.set(npc.spec.startX, y, npc.spec.startZ);
      if (npc.physNode.rotationQuaternion) {
        npc.physNode.rotationQuaternion.copyFromFloats(0, 0, 0, 1);
      }
      npc.physBody.setLinearVelocity(Vector3.Zero());
      npc.physBody.setAngularVelocity(Vector3.Zero());
      this.syncNpcVisuals(npc);
    }
  }

  public prePhysicsStep(
    dt: number,
    playerPos: { x: number; z: number; speed: number },
    raceStarted: boolean,
  ) {
    const safeDt = Math.min(dt, 0.05);
    const n = TRACK_WAYPOINTS.length;
    const segLen = this.totalLen / n;

    for (let i = 0; i < this.npcs.length; i++) {
      const npc = this.npcs[i];
      if (npc.needsPreStepSync) {
        npc.needsPreStepSync = false;
      } else {
        npc.physBody.disablePreStep = true;
      }

      // Read post-Havok position & yaw from last physics step
      npc.pos.x = npc.physNode.position.x;
      npc.pos.z = npc.physNode.position.z;
      if (npc.physNode.rotationQuaternion) {
        npc.yaw = extractYawFromQuat(npc.physNode.rotationQuaternion);
      }

      npc.physBody.getLinearVelocityToRef(_tmpVel);
      if (raceStarted) {
        const fwdSpeed = _tmpVel.x * Math.sin(npc.yaw) + _tmpVel.z * Math.cos(npc.yaw);
        if (Math.hypot(_tmpVel.x, _tmpVel.z) > 0.2) {
          npc.speed = clamp(fwdSpeed, 0, npc.spec.baseTopSpeedMs);
        }
      }

      npc.trackIdx = findNearestWaypointIdx(npc.pos.x, npc.pos.z, npc.trackIdx);
      const currWp = TRACK_WAYPOINTS[npc.trackIdx];
      const currLat = (npc.pos.x - currWp.x) * currWp.rightX + (npc.pos.z - currWp.z) * currWp.rightZ;

      // Safety recovery if violently knocked far off-track
      if (Math.abs(currLat) > 6.3) {
        const clampedLat = clamp(currLat, -5.6, 5.6);
        npc.physBody.disablePreStep = false;
        npc.needsPreStepSync = true;
        npc.pos.x = currWp.x + currWp.rightX * clampedLat;
        npc.pos.z = currWp.z + currWp.rightZ * clampedLat;
        npc.physNode.position.x = npc.pos.x;
        npc.physNode.position.z = npc.pos.z;
        const wpYaw = Math.atan2(currWp.tanX, currWp.tanZ);
        let yDiff = wpYaw - npc.yaw;
        while (yDiff > Math.PI) yDiff -= Math.PI * 2;
        while (yDiff < -Math.PI) yDiff += Math.PI * 2;
        npc.yaw += yDiff * 0.35;
        if (npc.physNode.rotationQuaternion) {
          Quaternion.RotationYawPitchRollToRef(npc.yaw, 0, 0, npc.physNode.rotationQuaternion);
        }
      }

      const lookMeters = 10.0 + Math.min(14.0, npc.speed * 0.32);
      const lookSteps = Math.max(2, Math.round(lookMeters / segLen));
      const targetWp = TRACK_WAYPOINTS[(npc.trackIdx + lookSteps) % n];

      // Sample upcoming track curvature 12m..95m ahead for safe cornering speed
      let minCornerSpeed = npc.spec.baseTopSpeedMs;
      const maxCheckSteps = Math.round(95 / segLen);
      for (let k = 2; k <= maxCheckSteps; k += 2) {
        const w = TRACK_WAYPOINTS[(npc.trackIdx + k) % n];
        if (w.curvature > 0.0025) {
          const radius = 1 / w.curvature;
          const gripAccel = 9.2 + npc.spec.cornerSkill * 3.4;
          const safeV = Math.sqrt(gripAccel * radius);
          if (safeV < minCornerSpeed) minCornerSpeed = safeV;
        }
      }
      const targetSpeed = raceStarted
        ? Math.max(12.5, Math.min(npc.spec.baseTopSpeedMs, minCornerSpeed))
        : 0;

      // Check car directly ahead for smooth overtaking
      let targetAvoid = 0;
      const fwdX = Math.sin(npc.yaw);
      const fwdZ = Math.cos(npc.yaw);
      const rightX = Math.cos(npc.yaw);
      const rightZ = -Math.sin(npc.yaw);

      let nearestAheadDist = 999;
      const checkObstacleCar = (ox: number, oz: number, oSpeed: number) => {
        const dx = ox - npc.pos.x;
        const dz = oz - npc.pos.z;
        const ahead = dx * fwdX + dz * fwdZ;
        const lat = dx * rightX + dz * rightZ;
        if (ahead > 3.0 && ahead < 20.0 && Math.abs(lat) < 2.6 && ahead < nearestAheadDist) {
          nearestAheadDist = ahead;
          const desiredSide = currLat > 1.2 ? -3.0 : currLat < -1.2 ? 3.0 : lat >= 0 ? -3.0 : 3.0;
          targetAvoid = desiredSide;
          if (ahead < 8.5 && npc.speed > oSpeed) {
            targetAvoid *= 1.1;
          }
        }
      };

      checkObstacleCar(playerPos.x, playerPos.z, playerPos.speed);
      for (let j = 0; j < this.npcs.length; j++) {
        if (i !== j) {
          checkObstacleCar(this.npcs[j].pos.x, this.npcs[j].pos.z, this.npcs[j].speed);
        }
      }

      npc.avoidOffset = damp(npc.avoidOffset, targetAvoid, targetAvoid !== 0 ? 2.4 : 1.4, safeDt);
      const desiredLane =
        Math.abs(currLat) > 4.2
          ? clamp(currLat * 0.3, -2.0, 2.0)
          : clamp(npc.laneOffset + npc.avoidOffset, -4.2, 4.2);

      const aimX = targetWp.x + targetWp.rightX * desiredLane;
      const aimZ = targetWp.z + targetWp.rightZ * desiredLane;

      const dxAim = aimX - npc.pos.x;
      const dzAim = aimZ - npc.pos.z;
      const lookDist = Math.max(4.0, Math.hypot(dxAim, dzAim));
      const desiredYaw = Math.atan2(dxAim, dzAim);
      let alpha = desiredYaw - npc.yaw;
      while (alpha > Math.PI) alpha -= Math.PI * 2;
      while (alpha < -Math.PI) alpha += Math.PI * 2;

      const purePursuitSteer = Math.atan((2 * 2.8 * Math.sin(alpha)) / lookDist);
      const maxSteerAtSpeed = 0.09 + 0.37 * Math.exp(-npc.speed / 16.0);
      const clampedSteer = clamp(purePursuitSteer, -maxSteerAtSpeed, maxSteerAtSpeed);
      npc.steerAngle = damp(npc.steerAngle, clampedSteer, 8.0, safeDt);

      if (raceStarted) {
        const closingPenalty = nearestAheadDist < 7.5 ? 0.72 : 1.0;
        const offTrackPenalty = Math.abs(currLat) > 5.5 ? 0.65 : 1.0;
        const goalV = targetSpeed * closingPenalty * offTrackPenalty;
        const speedDiff = goalV - npc.speed;
        const accel =
          speedDiff >= 0 ? Math.min(12.5, speedDiff * 1.8) : Math.max(-20.0, speedDiff * 2.8);
        npc.speed = clamp(npc.speed + accel * safeDt, 0, npc.spec.baseTopSpeedMs);
        npc.throttleEst = clamp(
          accel > 0.2 ? 0.32 + accel / 14.0 : (npc.speed / npc.spec.baseTopSpeedMs) * 0.45,
          0.12,
          1.0,
        );
        npc.driftFactor =
          Math.abs(npc.steerAngle) > 0.14 && npc.speed > 24
            ? clamp((Math.abs(npc.steerAngle) - 0.14) * 3.2, 0, 0.42)
            : 0;
      } else {
        npc.speed = 0;
        npc.throttleEst = 0.12;
        npc.driftFactor = 0;
      }

      let yawRate = 0;
      if (Math.abs(npc.speed) > 0.1 && Math.abs(npc.steerAngle) > 0.0015) {
        yawRate = (npc.speed / 2.8) * Math.tan(npc.steerAngle);
      }

      const vy = (groundHeightAt(npc.pos.x, npc.pos.z) - npc.physNode.position.y) * 24.0;
      npc.physBody.setLinearVelocity(new Vector3(Math.sin(npc.yaw) * npc.speed, vy, Math.cos(npc.yaw) * npc.speed));
      npc.physBody.setAngularVelocity(new Vector3(0, yawRate, 0));
    }
  }

  public postPhysicsSync(dt: number) {
    const safeDt = Math.min(dt, 0.05);
    const n = TRACK_WAYPOINTS.length;

    for (let i = 0; i < this.npcs.length; i++) {
      const npc = this.npcs[i];
      npc.pos.x = npc.physNode.position.x;
      npc.pos.z = npc.physNode.position.z;
      npc.pos.y = groundHeightAt(npc.pos.x, npc.pos.z);
      if (npc.physNode.rotationQuaternion) {
        npc.yaw = extractYawFromQuat(npc.physNode.rotationQuaternion);
      }

      npc.trackIdx = findNearestWaypointIdx(npc.pos.x, npc.pos.z, npc.trackIdx);
      const rawU = (npc.trackIdx / n - FINISH_T + 1) % 1;
      if (npc.prevLapProgress > 0.9 && rawU < 0.15 && npc.checkpointMask === 0b111) {
        npc.completedLaps += 1;
        npc.checkpointMask = 0;
      } else if (npc.completedLaps === 0 && npc.prevLapProgress > 0.9 && rawU < 0.15) {
        npc.checkpointMask = 0;
      }
      if (rawU >= 0.2 && rawU < 0.45) npc.checkpointMask |= 0b001;
      if (rawU >= 0.45 && rawU < 0.7 && (npc.checkpointMask & 0b001)) npc.checkpointMask |= 0b010;
      if (rawU >= 0.7 && (npc.checkpointMask & 0b010)) npc.checkpointMask |= 0b100;

      npc.lapProgress =
        npc.completedLaps === 0 && npc.checkpointMask === 0 && rawU > 0.9 ? rawU - 1 : rawU;
      npc.prevLapProgress = rawU;

      npc.wheelSpin += (npc.speed * safeDt) / 0.35;
      const sinY = Math.sin(npc.yaw);
      const cosY = Math.cos(npc.yaw);
      const hFront = groundHeightAt(npc.pos.x + sinY * 1.4, npc.pos.z + cosY * 1.4);
      const hRear = groundHeightAt(npc.pos.x - sinY * 1.4, npc.pos.z - cosY * 1.4);
      const hLeft = groundHeightAt(npc.pos.x + cosY * 0.85, npc.pos.z - sinY * 0.85);
      const hRight = groundHeightAt(npc.pos.x - cosY * 0.85, npc.pos.z + sinY * 0.85);

      const targetPitch = -Math.atan2(hFront - hRear, 2.8);
      const targetRoll =
        Math.atan2(hLeft - hRight, 1.7) + npc.steerAngle * Math.min(1, npc.speed / 28) * 0.055;
      npc.pitchRad = damp(npc.pitchRad, targetPitch, 10, safeDt);
      npc.rollRad = damp(npc.rollRad, targetRoll, 10, safeDt);

      this.syncNpcVisuals(npc);
    }
  }

  private syncNpcVisuals(npc: NpcCarInstance) {
    npc.root.position.set(npc.pos.x, npc.pos.y, npc.pos.z);
    if (npc.root.rotationQuaternion) {
      Quaternion.RotationYawPitchRollToRef(
        npc.yaw,
        npc.pitchRad,
        npc.rollRad,
        npc.root.rotationQuaternion,
      );
    }

    if (npc.steerFL) npc.steerFL.rotation.y = npc.steerAngle;
    if (npc.steerFR) npc.steerFR.rotation.y = npc.steerAngle * 0.92;

    if (npc.wheelFL) npc.wheelFL.rotation.x = npc.wheelSpin;
    if (npc.wheelFR) npc.wheelFR.rotation.x = npc.wheelSpin;
    if (npc.wheelRL) npc.wheelRL.rotation.x = npc.wheelSpin;
    if (npc.wheelRR) npc.wheelRR.rotation.x = npc.wheelSpin;
  }

  public getExhaustSources(): ExhaustVehicleSource[] {
    return this.npcs.map((n) => ({
      id: `npc_${n.spec.id}`,
      bodyShell: n.bodyShell,
      root: n.root,
      speed: n.speed,
      rpmNorm: clamp((n.speed / n.spec.baseTopSpeedMs) * 0.85 + n.throttleEst * 0.25, 0.14, 1.0),
      throttle: n.throttleEst,
      driftFactor: n.driftFactor,
      heatBurst: n.throttleEst > 0.88 ? 0.35 : 0,
      isPlayer: false,
    }));
  }

  public getTelemetryDots(): NpcTelemetryDot[] {
    return this.npcs.map((n) => ({
      id: n.spec.id,
      name: n.spec.name,
      colorHex: n.spec.cssHex,
      posX: n.pos.x,
      posZ: n.pos.z,
      yawRad: n.yaw,
      totalProgress: n.completedLaps + n.lapProgress,
    }));
  }
}

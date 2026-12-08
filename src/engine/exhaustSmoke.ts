import {
  Camera,
  Color3,
  DynamicTexture,
  Effect,
  Engine,
  Matrix,
  Mesh,
  MeshBuilder,
  Quaternion,
  Scene,
  ShaderMaterial,
  Texture,
  TransformNode,
  Vector3,
} from '@babylonjs/core';
import { SUN_DIR } from './worldMap';

export interface ExhaustVehicleSource {
  id: string;
  bodyShell: TransformNode | null;
  root: TransformNode;
  speed: number;
  rpmNorm: number; // 0..1
  throttle: number; // 0..1
  driftFactor: number; // 0..1 (burnout / tire slip)
  heatBurst: number; // 0..1 (upshift / rev blip)
  isPlayer: boolean;
}

interface PuffParticle {
  active: boolean;
  pos: Vector3;
  vel: Vector3;
  age: number;
  life: number;
  startScale: number;
  endScale: number;
  roll: number;
  rollVel: number;
  r: number;
  g: number;
  b: number;
  peakAlpha: number;
  heat: number;
  seed: number;
  drag: number;
  buoyancy: number;
  distSq: number;
}

const MAX_PUFFS_DESKTOP = 360;
const MAX_PUFFS_LOW = 180;

// Exact 1970 Dodge Challenger R/T dual-twin rear exhaust tip bore coordinates in bodyShell space
const QUAD_TIP_OFFSETS: ReadonlyArray<readonly [number, number, number]> = [
  [-0.618, 0.235, -2.51],
  [-0.502, 0.235, -2.51],
  [0.502, 0.235, -2.51],
  [0.618, 0.235, -2.51],
];

// Rear tire contact patches in root space for drift / burnout plumes
const REAR_TIRE_OFFSETS: ReadonlyArray<readonly [number, number, number]> = [
  [-0.81, 0.11, -1.42],
  [0.81, 0.11, -1.42],
];

const _localPt = new Vector3();
const _localBack = new Vector3(0, 0.04, -1);
const _worldPt = new Vector3();
const _worldBack = new Vector3();
const _worldFwd = new Vector3();
const _worldRight = new Vector3();
const _mat4 = new Matrix();
const _quatIdent = Quaternion.Identity();
const _scaleVec = new Vector3();

function hash2D(ix: number, iy: number): number {
  const n = Math.sin(ix * 127.1 + iy * 311.7) * 43758.5453123;
  return n - Math.floor(n);
}

function valueNoise2D(x: number, y: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const a = hash2D(ix, iy);
  const b = hash2D(ix + 1, iy);
  const c = hash2D(ix, iy + 1);
  const d = hash2D(ix + 1, iy + 1);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}

function fbm2D(x: number, y: number): number {
  let sum = 0;
  let amp = 0.52;
  let freq = 1.0;
  for (let i = 0; i < 4; i++) {
    sum += amp * valueNoise2D(x * freq, y * freq);
    freq *= 2.08;
    amp *= 0.48;
  }
  return sum;
}

function smoothstep(e0: number, e1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
}

/**
 * Synthesizes a 256x256 multi-lobed volumetric smoke puff sprite:
 * R = normal X (0..1), G = normal Y (0..1), B = inner cloud thickness, A = zero-edge soft alpha
 */
function createVolumetricSmokeTexture(scene: Scene, maxAniso: number): DynamicTexture {
  const size = 256;
  const tex = new DynamicTexture('volumetricSmokeTex', { width: size, height: size }, scene, true);
  const ctx = tex.getContext() as unknown as CanvasRenderingContext2D;
  const img = ctx.createImageData(size, size);
  const data = img.data;

  // 5 organic cloud sub-lobes forming a natural cauliflower vapor puff with zero hard perimeter
  const lobes = [
    { x: 0.0, y: 0.02, rx: 0.29, w: 1.0 },
    { x: -0.14, y: 0.08, rx: 0.22, w: 0.78 },
    { x: 0.15, y: 0.06, rx: 0.22, w: 0.76 },
    { x: -0.07, y: -0.13, rx: 0.21, w: 0.72 },
    { x: 0.09, y: -0.12, rx: 0.20, w: 0.70 },
  ];

  const heightField = new Float32Array(size * size);
  const alphaField = new Float32Array(size * size);

  for (let py = 0; py < size; py++) {
    const ny = (py + 0.5) / size - 0.5;
    for (let px = 0; px < size; px++) {
      const nx = (px + 0.5) / size - 0.5;
      const radial = Math.hypot(nx, ny);
      const outerClip = 1.0 - smoothstep(0.35, 0.495, radial);

      if (outerClip <= 0.0001) {
        heightField[py * size + px] = 0;
        alphaField[py * size + px] = 0;
        continue;
      }

      // Domain-warped organic billow coordinates
      const warpX = (fbm2D(nx * 6.5 + 3.1, ny * 6.5 + 7.4) - 0.5) * 0.12;
      const warpY = (fbm2D(nx * 6.5 + 11.7, ny * 6.5 + 1.9) - 0.5) * 0.12;
      const wx = nx + warpX;
      const wy = ny + warpY;

      let lobeDensity = 0;
      for (let l = 0; l < lobes.length; l++) {
        const lb = lobes[l];
        const d = Math.hypot(wx - lb.x, wy - lb.y) / lb.rx;
        const fall = Math.max(0, 1.0 - smoothstep(0.05, 1.0, d));
        lobeDensity = Math.max(lobeDensity, Math.pow(fall, 1.25) * lb.w);
      }

      const detail = fbm2D((nx + 0.5) * 7.8 + 14.2, (ny + 0.5) * 7.8 + 8.6);
      const wisp = fbm2D((nx + 0.5) * 14.5 + 2.3, (ny + 0.5) * 14.5 + 19.1);

      const shaped = lobeDensity * (0.64 + 0.42 * detail + 0.16 * (wisp - 0.5));
      const alpha = Math.max(0, Math.min(1, shaped * outerClip * 1.42));
      const thickness = Math.pow(alpha, 0.68);

      const idx = py * size + px;
      alphaField[idx] = alpha;
      heightField[idx] = thickness;
    }
  }

  for (let py = 0; py < size; py++) {
    const ym = Math.max(0, py - 2);
    const yp = Math.min(size - 1, py + 2);
    for (let px = 0; px < size; px++) {
      const xm = Math.max(0, px - 2);
      const xp = Math.min(size - 1, px + 2);
      const idx = py * size + px;

      const dX = (heightField[py * size + xp] - heightField[py * size + xm]) * 3.4;
      const dY = (heightField[yp * size + px] - heightField[ym * size + px]) * 3.4;
      // Add subtle dome curvature across the puff sphere so sun wrap-lighting reads 3D
      const domeX = ((px + 0.5) / size - 0.5) * 1.45;
      const domeY = -((py + 0.5) / size - 0.5) * 1.45;
      const nx = Math.max(-1, Math.min(1, domeX - dX));
      const ny = Math.max(-1, Math.min(1, domeY + dY));

      const o = idx * 4;
      data[o] = Math.round((nx * 0.5 + 0.5) * 255);
      data[o + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      data[o + 2] = Math.round(Math.max(0, Math.min(1, heightField[idx])) * 255);
      data[o + 3] = Math.round(Math.max(0, Math.min(1, alphaField[idx])) * 255);
    }
  }

  ctx.putImageData(img, 0, 0);
  tex.hasAlpha = true;
  tex.wrapU = Texture.CLAMP_ADDRESSMODE;
  tex.wrapV = Texture.CLAMP_ADDRESSMODE;
  tex.anisotropicFilteringLevel = maxAniso;
  tex.update(true);
  return tex;
}

function registerVolumetricSmokeShaders() {
  if (Effect.ShadersStore['volumetricSmokeVertexShader']) return;

  Effect.ShadersStore['volumetricSmokeVertexShader'] = `
    precision highp float;

    attribute vec3 position;
    attribute vec2 uv;
    attribute vec4 world0;
    attribute vec4 world1;
    attribute vec4 world2;
    attribute vec4 world3;
    attribute vec4 aSmokeColor;
    attribute vec4 aSmokeParam;

    uniform mat4 view;
    uniform mat4 viewProjection;

    varying vec2 vUv;
    varying vec4 vSmokeColor;
    varying vec4 vSmokeParam;
    varying vec3 vWorldPos;
    varying vec3 vCamRight;
    varying vec3 vCamUp;

    void main(void) {
      vec3 centerW = world3.xyz;
      float radius = length(world0.xyz);

      vec3 camRight = normalize(vec3(view[0][0], view[1][0], view[2][0]));
      vec3 camUp = normalize(vec3(view[0][1], view[1][1], view[2][1]));

      float roll = aSmokeParam.y;
      float cs = cos(roll);
      float sn = sin(roll);
      vec2 rotated = vec2(
        position.x * cs - position.y * sn,
        position.x * sn + position.y * cs
      );

      vec3 worldPos = centerW + (camRight * rotated.x + camUp * rotated.y) * radius;

      vUv = uv;
      vSmokeColor = aSmokeColor;
      vSmokeParam = aSmokeParam;
      vWorldPos = worldPos;
      vCamRight = camRight;
      vCamUp = camUp;

      gl_Position = viewProjection * vec4(worldPos, 1.0);
    }
  `;

  Effect.ShadersStore['volumetricSmokeFragmentShader'] = `
    precision highp float;

    varying vec2 vUv;
    varying vec4 vSmokeColor;
    varying vec4 vSmokeParam;
    varying vec3 vWorldPos;
    varying vec3 vCamRight;
    varying vec3 vCamUp;

    uniform sampler2D uSmokeTex;
    uniform vec3 uSunDir;
    uniform vec3 uCameraPos;
    uniform vec3 uFogColor;
    uniform float uFogDensity;
    uniform float uHdrMode;

    vec2 rotateUv(vec2 uv, float angle) {
      vec2 p = uv - 0.5;
      float c = cos(angle);
      float s = sin(angle);
      return vec2(p.x * c - p.y * s, p.x * s + p.y * c) + 0.5;
    }

    vec3 acesApprox(vec3 x) {
      return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
    }

    void main(void) {
      float ageNorm = vSmokeParam.x;
      float roll = vSmokeParam.y;
      float heatGlow = vSmokeParam.z;
      float seed = vSmokeParam.w;

      // Blend two subtly counter-rotating octaves of the puff texture for organic curling vapor
      vec2 uvA = rotateUv(vUv, seed * 6.2831 + ageNorm * 0.45);
      vec2 uvB = rotateUv((vUv - 0.5) * 0.90 + 0.5, -seed * 4.17 - ageNorm * 0.55);

      vec4 texA = texture2D(uSmokeTex, clamp(uvA, 0.002, 0.998));
      vec4 texB = texture2D(uSmokeTex, clamp(uvB, 0.002, 0.998));

      float radialDist = length(vUv - 0.5);
      float softPerimeter = 1.0 - smoothstep(0.42, 0.50, radialDist);

      float rawAlpha = clamp((texA.a * 0.68 + texB.a * 0.54) * 1.18, 0.0, 1.0) * softPerimeter;
      float finalAlpha = clamp(rawAlpha * vSmokeColor.a, 0.0, 0.92);
      if (finalAlpha < 0.004) {
        discard;
      }

      float thickness = clamp(texA.b * 0.65 + texB.b * 0.42, 0.0, 1.0);

      // Reconstruct world-space volumetric puff normal aligned with billboard roll
      vec2 nLocal = mix(texA.rg, texB.rg, 0.42) * 2.0 - 1.0;
      float cr = cos(roll);
      float sr = sin(roll);
      vec2 nRot = vec2(
        nLocal.x * cr - nLocal.y * sr,
        nLocal.x * sr + nLocal.y * cr
      );

      vec3 viewDir = normalize(vWorldPos - uCameraPos);
      vec3 toCam = -viewDir;
      float nz = sqrt(max(0.08, 1.0 - clamp(dot(nRot, nRot), 0.0, 0.92)));
      vec3 normalW = normalize(vCamRight * nRot.x + vCamUp * nRot.y + toCam * nz);

      // Sunset volumetric wrap lighting + soft sky shadow core + backlit Mie translucency
      float sunWrap = clamp(dot(normalW, uSunDir) * 0.55 + 0.45, 0.0, 1.0);
      float skyBounce = clamp(normalW.y * 0.5 + 0.5, 0.0, 1.0);
      float mieBacklit = pow(max(0.0, dot(viewDir, uSunDir)), 4.2) * (1.0 - thickness * 0.52);

      vec3 shadowTint = vSmokeColor.rgb * vec3(0.66, 0.69, 0.76);
      vec3 sunTint = vSmokeColor.rgb * vec3(1.24, 1.08, 0.88);
      vec3 litColor = mix(shadowTint, sunTint, smoothstep(0.10, 0.90, sunWrap));
      litColor += vec3(0.22, 0.25, 0.33) * skyBounce * 0.28;
      litColor += vec3(1.00, 0.78, 0.48) * mieBacklit * 0.92;

      // Subtle hot combustion ember pulse right inside the pipe mouth on hard revs / upshifts
      float hotFactor = heatGlow * (1.0 - smoothstep(0.0, 0.24, ageNorm)) * thickness;
      litColor += vec3(1.55, 0.52, 0.14) * hotFactor;

      // Distance exponential fog integration matching the scene atmosphere
      float camDist = length(vWorldPos - uCameraPos);
      float fogFactor = exp(-pow(camDist * uFogDensity, 2.0));
      vec3 outColor = mix(uFogColor, litColor, fogFactor);

      if (uHdrMode < 0.5) {
        outColor = acesApprox(outColor * 1.04);
        outColor = pow(outColor, vec3(1.0 / 2.2));
      }

      gl_FragColor = vec4(outColor, finalAlpha);
    }
  `;
}

export class VolumetricExhaustSmokeSystem {
  private mesh: Mesh;
  private material: ShaderMaterial;
  private texture: DynamicTexture;
  private pool: PuffParticle[] = [];
  private activeScratch: PuffParticle[] = [];
  private maxPuffs: number;

  private matrices: Float32Array;
  private colors: Float32Array;
  private params: Float32Array;

  private emitAccumByVehicle = new Map<string, number>();
  private tireAccumByVehicle = new Map<string, number>();
  private seededVehicles = new Set<string>();

  constructor(scene: Scene, maxAniso: number, isMobile: boolean, isSoftwareGl: boolean) {
    this.maxPuffs = isMobile || isSoftwareGl ? MAX_PUFFS_LOW : MAX_PUFFS_DESKTOP;
    this.matrices = new Float32Array(this.maxPuffs * 16);
    this.colors = new Float32Array(this.maxPuffs * 4);
    this.params = new Float32Array(this.maxPuffs * 4);

    registerVolumetricSmokeShaders();
    this.texture = createVolumetricSmokeTexture(scene, maxAniso);

    this.material = new ShaderMaterial(
      'volumetricSmokeShaderMat',
      scene,
      { vertex: 'volumetricSmoke', fragment: 'volumetricSmoke' },
      {
        attributes: ['position', 'uv', 'world0', 'world1', 'world2', 'world3', 'aSmokeColor', 'aSmokeParam'],
        uniforms: ['view', 'viewProjection', 'uSunDir', 'uCameraPos', 'uFogColor', 'uFogDensity', 'uHdrMode'],
        samplers: ['uSmokeTex'],
        needAlphaBlending: true,
      },
    );
    this.material.setTexture('uSmokeTex', this.texture);
    this.material.setVector3('uSunDir', SUN_DIR);
    this.material.setVector3('uCameraPos', Vector3.Zero());
    this.material.setColor3('uFogColor', scene.fogColor.clone());
    this.material.setFloat('uFogDensity', scene.fogDensity);
    this.material.setFloat('uHdrMode', !isMobile && !isSoftwareGl ? 1.0 : 0.0);
    this.material.alphaMode = Engine.ALPHA_COMBINE;
    this.material.disableDepthWrite = true;
    this.material.backFaceCulling = false;

    this.mesh = MeshBuilder.CreatePlane(
      'volumetricSmokeParticles',
      { size: 1.0, sideOrientation: Mesh.DOUBLESIDE },
      scene,
    );
    this.mesh.isPickable = false;
    this.mesh.alwaysSelectAsActiveMesh = true;
    this.mesh.doNotSyncBoundingInfo = true;
    this.mesh.material = this.material;
    this.mesh.isVisible = false;

    for (let i = 0; i < this.maxPuffs; i++) {
      this.pool.push({
        active: false,
        pos: new Vector3(),
        vel: new Vector3(),
        age: 0,
        life: 0.9,
        startScale: 0.14,
        endScale: 0.72,
        roll: 0,
        rollVel: 0,
        r: 0.85,
        g: 0.87,
        b: 0.91,
        peakAlpha: 0.25,
        heat: 0,
        seed: Math.random(),
        drag: 2.2,
        buoyancy: 0.55,
        distSq: 0,
      });
    }

    this.mesh.thinInstanceSetBuffer('matrix', this.matrices, 16, false);
    this.mesh.thinInstanceSetBuffer('aSmokeColor', this.colors, 4, false);
    this.mesh.thinInstanceSetBuffer('aSmokeParam', this.params, 4, false);
    this.mesh.thinInstanceCount = 0;
  }

  private allocSlot(): PuffParticle | null {
    let oldest: PuffParticle | null = null;
    let oldestFrac = -1;
    for (let i = 0; i < this.pool.length; i++) {
      const p = this.pool[i];
      if (!p.active) return p;
      const frac = p.age / p.life;
      if (frac > oldestFrac) {
        oldestFrac = frac;
        oldest = p;
      }
    }
    return oldest;
  }

  public update(dt: number, camera: Camera, vehicles: ExhaustVehicleSource[]) {
    const camPos = camera.globalPosition;
    this.material.setVector3('uCameraPos', camPos);

    // 1. Emit exhaust plumes & rear tire drift smoke per active vehicle
    for (let v = 0; v < vehicles.length; v++) {
      const src = vehicles[v];
      src.root.computeWorldMatrix(true);
      const anchor = src.bodyShell ?? src.root;
      anchor.computeWorldMatrix(true);
      const bodyMat = anchor.getWorldMatrix();

      // Skip far-away NPC emitters (>145m) to preserve budget for visible cars
      const dxCam = anchor.absolutePosition.x - camPos.x;
      const dyCam = anchor.absolutePosition.y - camPos.y;
      const dzCam = anchor.absolutePosition.z - camPos.z;
      const carDistSq = dxCam * dxCam + dyCam * dyCam + dzCam * dzCam;
      if (!src.isPlayer && carDistSq > 145 * 145) {
        continue;
      }

      Vector3.TransformNormalToRef(_localBack, bodyMat, _worldBack);
      _worldBack.normalize();
      _worldFwd.set(-_worldBack.x, -_worldBack.y, -_worldBack.z);
      _worldRight.set(_worldFwd.z, 0, -_worldFwd.x).normalize();

      const load = Math.max(src.throttle, src.rpmNorm * 0.72, src.heatBurst);
      const isIdling = load < 0.25 && Math.abs(src.speed) < 2.5;

      const spawnExhaustPuff = (tipIdx: number, preAge = 0) => {
        const tip = QUAD_TIP_OFFSETS[tipIdx];
        const slot = this.allocSlot();
        if (!slot) return;

        _localPt.set(tip[0], tip[1], tip[2]);
        Vector3.TransformCoordinatesToRef(_localPt, bodyMat, _worldPt);

        const jetSpeed = isIdling
          ? 1.55 + Math.random() * 0.85
          : 3.6 + load * 7.2 + Math.random() * 1.6;
        const carInertia = Math.max(-4, src.speed) * 0.58;
        const spreadR = (Math.random() - 0.5) * (isIdling ? 0.42 : 0.48 + load * 0.55);
        const spreadY = isIdling ? 0.16 + Math.random() * 0.24 : 0.28 + Math.random() * 0.36 + load * 0.35;

        slot.active = true;
        slot.life = isIdling
          ? 0.95 + Math.random() * 0.45
          : 0.62 + Math.random() * 0.38;
        slot.age = Math.min(slot.life * 0.82, preAge);
        slot.startScale = 0.24 + load * 0.08;
        slot.endScale = isIdling
          ? 0.96 + Math.random() * 0.28
          : 0.88 + load * 0.68 + Math.random() * 0.25;
        slot.roll = Math.random() * Math.PI * 2;
        slot.rollVel = (Math.random() - 0.5) * (2.4 + load * 2.2);

        // Luminous warm-white condensate at idle vs rich V8 soot gray under full throttle
        const sootDarken = load * 0.24 + src.heatBurst * 0.14;
        slot.r = 0.94 - sootDarken;
        slot.g = 0.94 - sootDarken * 1.02;
        slot.b = 0.96 - sootDarken * 1.04;
        slot.peakAlpha = (0.34 + load * 0.26 + src.heatBurst * 0.12) * (src.isPlayer ? 1.0 : 0.92);
        slot.heat = src.heatBurst > 0.15 ? src.heatBurst : load > 0.82 && Math.random() < 0.35 ? 0.45 : 0;
        slot.seed = Math.random();
        slot.drag = isIdling ? 3.5 : 2.7 + load * 0.8;
        slot.buoyancy = isIdling ? 0.34 : 0.62 + load * 0.42;

        const driftDist = preAge * (jetSpeed * 0.42);
        slot.pos.set(
          _worldPt.x + _worldBack.x * driftDist + _worldRight.x * spreadR * preAge * 0.5,
          _worldPt.y + (_worldBack.y * driftDist) + preAge * 0.18,
          _worldPt.z + _worldBack.z * driftDist + _worldRight.z * spreadR * preAge * 0.5,
        );
        slot.vel.set(
          _worldBack.x * jetSpeed + _worldFwd.x * carInertia + _worldRight.x * spreadR,
          _worldBack.y * jetSpeed + spreadY,
          _worldBack.z * jetSpeed + _worldFwd.z * carInertia + _worldRight.z * spreadR,
        );
      };

      // Pre-warm idle exhaust clouds on first visible frame so starting grid looks alive immediately
      if (!this.seededVehicles.has(src.id)) {
        this.seededVehicles.add(src.id);
        for (const tIdx of [0, 1, 2, 3]) {
          spawnExhaustPuff(tIdx, 0.14 + Math.random() * 0.32);
          spawnExhaustPuff(tIdx, 0.46 + Math.random() * 0.32);
        }
      }

      const baseHz = src.isPlayer ? 8.5 + load * 22.0 : 6.0 + load * 13.0;
      const distScale = src.isPlayer ? 1.0 : carDistSq > 75 * 75 ? 0.65 : 0.90;

      const prevAcc = this.emitAccumByVehicle.get(src.id) ?? 0;
      let acc = prevAcc + dt * baseHz * distScale;

      while (acc >= 1.0) {
        acc -= 1.0;

        const emitIndices =
          src.isPlayer || load > 0.35 || Math.random() < 0.65
            ? [0, 1, 2, 3]
            : Math.random() < 0.5
              ? [0, 2]
              : [1, 3];

        for (let k = 0; k < emitIndices.length; k++) {
          spawnExhaustPuff(emitIndices[k], 0);
        }
      }
      this.emitAccumByVehicle.set(src.id, acc);

      // Rear tire drift / burnout plumes
      if (src.driftFactor > 0.18) {
        src.root.computeWorldMatrix(true);
        const rootMat = src.root.getWorldMatrix();
        const prevTireAcc = this.tireAccumByVehicle.get(src.id) ?? 0;
        let tireAcc = prevTireAcc + dt * (10 + src.driftFactor * 20);

        while (tireAcc >= 1.0) {
          tireAcc -= 1.0;
          for (let t = 0; t < REAR_TIRE_OFFSETS.length; t++) {
            const tp = REAR_TIRE_OFFSETS[t];
            const slot = this.allocSlot();
            if (!slot) break;

            _localPt.set(tp[0], tp[1], tp[2]);
            Vector3.TransformCoordinatesToRef(_localPt, rootMat, _worldPt);

            slot.active = true;
            slot.age = 0;
            slot.life = 0.78 + Math.random() * 0.45;
            slot.startScale = 0.32 + src.driftFactor * 0.14;
            slot.endScale = 1.45 + src.driftFactor * 0.95 + Math.random() * 0.35;
            slot.roll = Math.random() * Math.PI * 2;
            slot.rollVel = (Math.random() - 0.5) * 2.2;
            slot.r = 0.95;
            slot.g = 0.94;
            slot.b = 0.92;
            slot.peakAlpha = 0.24 + src.driftFactor * 0.22;
            slot.heat = 0;
            slot.seed = Math.random();
            slot.drag = 2.1;
            slot.buoyancy = 0.85;

            const sideSign = t === 0 ? -1 : 1;
            slot.pos.copyFrom(_worldPt);
            slot.vel.set(
              _worldBack.x * (1.8 + Math.random() * 1.5) + _worldRight.x * sideSign * (0.65 + Math.random() * 0.7),
              0.42 + Math.random() * 0.45,
              _worldBack.z * (1.8 + Math.random() * 1.5) + _worldRight.z * sideSign * (0.65 + Math.random() * 0.7),
            );
          }
        }
        this.tireAccumByVehicle.set(src.id, tireAcc);
      } else {
        this.tireAccumByVehicle.set(src.id, 0);
      }
    }

    // 2. Integrate physics, turbulence & collect active puffs
    this.activeScratch.length = 0;
    for (let i = 0; i < this.pool.length; i++) {
      const p = this.pool[i];
      if (!p.active) continue;

      p.age += dt;
      if (p.age >= p.life) {
        p.active = false;
        continue;
      }

      const dampFactor = Math.exp(-p.drag * dt);
      p.vel.x *= dampFactor;
      p.vel.z *= dampFactor;
      p.vel.y = p.vel.y * dampFactor + p.buoyancy * dt;

      // Subtle turbulent curl wander
      const curlPhase = p.age * 4.5 + p.seed * 19.0;
      p.pos.x += (p.vel.x + Math.sin(curlPhase) * 0.22) * dt;
      p.pos.y += p.vel.y * dt;
      p.pos.z += (p.vel.z + Math.cos(curlPhase * 0.85) * 0.22) * dt;
      p.roll += p.rollVel * dt;

      const dx = p.pos.x - camPos.x;
      const dy = p.pos.y - camPos.y;
      const dz = p.pos.z - camPos.z;
      p.distSq = dx * dx + dy * dy + dz * dz;

      this.activeScratch.push(p);
    }

    const activeCount = this.activeScratch.length;
    if (activeCount === 0) {
      this.mesh.isVisible = false;
      this.mesh.thinInstanceCount = 0;
      return;
    }

    // 3. Back-to-front depth sort for seamless translucent volumetric layering
    this.activeScratch.sort((a, b) => b.distSq - a.distSq);

    for (let i = 0; i < activeCount; i++) {
      const p = this.activeScratch[i];
      const t = p.age / p.life;

      // Rapid initial puff expansion out of the chrome pipe, then gradual atmospheric dispersion
      const growCurve = 1.0 - Math.pow(1.0 - t, 1.85);
      const scale = p.startScale + (p.endScale - p.startScale) * growCurve;

      // Smooth fade-in (first 7%) and rich lingering dissipation tail
      const fadeIn = smoothstep(0.0, 0.07, t);
      const fadeOut = Math.pow(1.0 - smoothstep(0.18, 1.0, t), 1.45);
      const alpha = p.peakAlpha * fadeIn * fadeOut;

      _scaleVec.set(scale, scale, scale);
      Matrix.ComposeToRef(_scaleVec, _quatIdent, p.pos, _mat4);
      _mat4.copyToArray(this.matrices, i * 16);

      const cIdx = i * 4;
      this.colors[cIdx] = p.r;
      this.colors[cIdx + 1] = p.g;
      this.colors[cIdx + 2] = p.b;
      this.colors[cIdx + 3] = alpha;

      this.params[cIdx] = t;
      this.params[cIdx + 1] = p.roll;
      this.params[cIdx + 2] = p.heat;
      this.params[cIdx + 3] = p.seed;
    }

    this.mesh.isVisible = true;
    this.mesh.thinInstanceCount = activeCount;
    this.mesh.thinInstanceBufferUpdated('matrix');
    this.mesh.thinInstanceBufferUpdated('aSmokeColor');
    this.mesh.thinInstanceBufferUpdated('aSmokeParam');
  }

  public reset() {
    for (let i = 0; i < this.pool.length; i++) {
      this.pool[i].active = false;
    }
    this.emitAccumByVehicle.clear();
    this.tireAccumByVehicle.clear();
    this.seededVehicles.clear();
    this.mesh.isVisible = false;
    this.mesh.thinInstanceCount = 0;
  }

  public dispose() {
    this.mesh.dispose();
    this.material.dispose();
    this.texture.dispose();
  }
}

import {
  Color3,
  Curve3,
  DynamicTexture,
  Effect,
  Engine,
  Matrix,
  Mesh,
  MeshBuilder,
  PBRMaterial,
  PhysicsBody,
  PhysicsMotionType,
  PhysicsShapeBox,
  PhysicsShapeCylinder,
  PointLight,
  Quaternion,
  RawCubeTexture,
  Scene,
  SceneLoader,
  ShaderMaterial,
  StandardMaterial,
  Texture,
  TransformNode,
  Vector3,
  VertexData,
} from '@babylonjs/core';
import {
  getBridgeSpineSamples,
  getCircuitLength,
  getCurvePointAt,
  getCurveTangentAt,
  getSpacedCurvePoints,
  groundHeightAt,
  isBridgeCorridor,
  ROAD_WIDTH,
  terrainBedHeightAt,
  TRACK_WAYPOINTS,
  WATER_LEVEL,
} from './mapLayout';

export interface WorldBuildResult {
  waterTex: DynamicTexture;
  waterBumpTex: DynamicTexture;
  skyMat: ShaderMaterial;
  hazeMats: ShaderMaterial[];
  shadowCasters: Mesh[];
  colliderCount: number;
}

/** Unified Golden-Hour Sunset Vector shared across Sky Shader, PBR IBL Cubemap, and Sun KeyLight */
export const SUN_DIR = new Vector3(0.40, 0.255, 0.880).normalize();

const SKY_NOISE_MASK = 4095;
const SKY_NOISE_LUT = (() => {
  const arr = new Float32Array(SKY_NOISE_MASK + 1);
  for (let i = 0; i <= SKY_NOISE_MASK; i++) {
    const s = Math.sin(i * 12.9898 + 78.233) * 43758.5453;
    arr[i] = s - Math.floor(s);
  }
  return arr;
})();

function hashNoise3(x: number, y: number, z: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fy = y - iy;
  const fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const uz = fz * fz * (3 - 2 * fz);

  const h = (px: number, py: number, pz: number) =>
    SKY_NOISE_LUT[(px * 73 + py * 179 + pz * 283) & SKY_NOISE_MASK];

  const c000 = h(ix, iy, iz);
  const c100 = h(ix + 1, iy, iz);
  const c010 = h(ix, iy + 1, iz);
  const c110 = h(ix + 1, iy + 1, iz);
  const c001 = h(ix, iy, iz + 1);
  const c101 = h(ix + 1, iy, iz + 1);
  const c011 = h(ix, iy + 1, iz + 1);
  const c111 = h(ix + 1, iy + 1, iz + 1);

  const x00 = c000 + (c100 - c000) * ux;
  const x10 = c010 + (c110 - c010) * ux;
  const x01 = c001 + (c101 - c001) * ux;
  const x11 = c011 + (c111 - c011) * ux;
  const y0 = x00 + (x10 - x00) * uy;
  const y1 = x01 + (x11 - x01) * uy;
  return y0 + (y1 - y0) * uz;
}

function fbm3(x: number, y: number, z: number, octaves = 4): number {
  let sum = 0;
  let amp = 0.5;
  let freq = 1.0;
  for (let o = 0; o < octaves; o++) {
    sum += amp * hashNoise3(x * freq, y * freq, z * freq);
    freq *= 2.04;
    amp *= 0.5;
  }
  return sum;
}

function sampleSunsetCloudDensity(dx: number, dy: number, dz: number): number {
  if (dy < 0.05 || dy > 0.88) return 0;
  const invE = 1.0 / (dy + 0.16);
  const cx = dx * invE * 0.62;
  const cy = dy * 3.4;
  const cz = dz * invE * 0.62;
  const warp = fbm3(cx * 0.55 + 3.1, cy * 0.45, cz * 0.55 - 1.7, 3);
  const base = fbm3(cx + warp * 1.45, cy + warp * 0.42, cz - warp * 1.35, 4);
  const detail = hashNoise3(cx * 5.2, cy * 2.8, cz * 5.2);
  const bandMask = Math.min(1, (dy - 0.05) * 6.5) * Math.max(0, 1 - Math.max(0, dy - 0.24) / 0.60);
  const raw = base * 0.78 + detail * 0.22 - (0.43 + Math.max(0, dy - 0.20) * 0.22);
  return Math.max(0, Math.min(1, raw * 3.8 * bandMask));
}

function registerSunsetSkyShaders() {
  if (Effect.ShadersStore.sunsetSkyVertexShader) return;

  Effect.ShadersStore.sunsetSkyVertexShader = `
    precision highp float;
    attribute vec3 position;
    uniform mat4 worldViewProjection;
    varying vec3 vSkyDir;
    void main(void) {
      vSkyDir = normalize(position);
      gl_Position = worldViewProjection * vec4(position, 1.0);
    }
  `;

  Effect.ShadersStore.sunsetSkyFragmentShader = `
    precision highp float;
    varying vec3 vSkyDir;
    uniform vec3 uSunDir;
    uniform vec3 uFogColor;
    uniform float uTime;
    uniform float uHdrMode;

    float hash21(vec2 p) {
      p = fract(p * vec2(123.34, 456.21));
      p += dot(p, p + 45.32);
      return fract(p.x * p.y);
    }

    float vnoise(vec2 p) {
      vec2 i = floor(p);
      vec2 f = fract(p);
      vec2 u = f * f * (3.0 - 2.0 * f);
      float a = hash21(i);
      float b = hash21(i + vec2(1.0, 0.0));
      float c = hash21(i + vec2(0.0, 1.0));
      float d = hash21(i + vec2(1.0, 1.0));
      return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
    }

    float fbmCloud(vec2 p) {
      float sum = 0.0;
      float amp = 0.5;
      mat2 rot = mat2(0.80, -0.60, 0.60, 0.80);
      for (int i = 0; i < 6; i++) {
        sum += amp * vnoise(p);
        p = rot * p * 2.04 + vec2(1.7, 9.2);
        amp *= 0.5;
      }
      return sum;
    }

    float sampleCumulus(vec3 d, float timeShift) {
      if (d.y < 0.045 || d.y > 0.90) return 0.0;
      // Perspective-projected altocumulus / stratocumulus bands with crisp wispy edges
      vec2 proj = d.xz / (d.y + 0.16);
      vec2 p = vec2(proj.x * 1.15, proj.y * 1.48) + vec2(timeShift * 0.010, timeShift * 0.004);
      float warp = fbmCloud(p * 0.48 + vec2(2.3, -1.4));
      float mainDeck = fbmCloud(p * 1.08 + vec2(warp * 1.35, -warp * 1.05));
      float fineWisp = fbmCloud(p * 3.15 + vec2(-warp * 0.85, warp * 1.15));
      float billow = 1.0 - abs(vnoise(p * 4.4 + warp * 1.5) * 2.0 - 1.0);
      float band = smoothstep(0.045, 0.155, d.y) * (1.0 - smoothstep(0.28, 0.86, d.y));
      float threshold = 0.45 + smoothstep(0.24, 0.78, d.y) * 0.14;
      float sculpted = mainDeck * 0.68 + fineWisp * 0.24 + billow * 0.14;
      float dens = smoothstep(threshold, threshold + 0.21, sculpted) * band;
      return clamp(dens, 0.0, 1.0);
    }

    vec3 acesApprox(vec3 x) {
      return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
    }

    void main(void) {
      vec3 d = normalize(vSkyDir);
      float dy = d.y;
      float sunDot = max(dot(d, uSunDir), 0.0);

      // Luminous golden-hour sky: clear soft slate-periwinkle zenith -> warm champagne mid-sky -> creamy apricot horizon
      vec3 zenithCol = vec3(0.14, 0.25, 0.48);
      vec3 midSkyCol = vec3(0.54, 0.46, 0.50);
      vec3 horizonCol = vec3(1.16, 0.84, 0.58);

      float elev = clamp(max(dy, 0.0), 0.0, 1.0);
      float tMid = pow(1.0 - elev, 1.35);
      float tHor = pow(1.0 - elev, 3.8);
      vec3 sky = mix(zenithCol, midSkyCol, tMid);
      sky = mix(sky, horizonCol, tHor);

      // Broad Creamy Golden Mie Scattering + Luminous Solar Corona + Crisp Sun Disc
      float mieBroad = pow(sunDot, 3.2);
      float mieWarm = pow(sunDot, 11.0);
      float mieTight = pow(sunDot, 42.0);
      float sunDisc = smoothstep(0.99925, 0.99980, sunDot);
      sky += vec3(0.68, 0.46, 0.24) * mieBroad;
      sky += vec3(0.86, 0.58, 0.30) * mieWarm;
      sky += vec3(1.55, 1.12, 0.65) * mieTight;
      sky += vec3(4.4, 3.4, 2.2) * sunDisc;

      // Subtle Crepuscular Sunbeams radiating softly behind high clouds
      vec3 sideAxis = normalize(cross(vec3(0.0, 1.0, 0.0), uSunDir));
      float beamAngle = atan(dy - uSunDir.y, dot(d, sideAxis));
      float rays = 0.5 + 0.5 * sin(beamAngle * 11.0 + 0.6) * cos(beamAngle * 5.0 - 0.3);
      float beamMask = pow(sunDot, 4.5) * smoothstep(0.02, 0.24, dy);
      sky += vec3(0.55, 0.38, 0.20) * rays * beamMask * 0.34;

      if (dy >= 0.0) {
        // High-altitude crisp streaky cirrus wisps
        if (dy > 0.12 && dy < 0.82) {
          vec2 cp = (d.xz / (dy + 0.18)) * 2.8 + vec2(uTime * 0.004, -uTime * 0.002);
          float cWarp = vnoise(cp * 0.9);
          float cirrus = fbmCloud(vec2(cp.x * 0.72 + cWarp, cp.y * 2.4 - cWarp * 0.65));
          float cAlpha = smoothstep(0.52, 0.76, cirrus) * 0.46 * smoothstep(0.12, 0.28, dy) * (1.0 - smoothstep(0.55, 0.82, dy));
          vec3 cirrusCol = mix(vec3(0.82, 0.76, 0.82), vec3(1.62, 1.26, 0.92), pow(sunDot, 1.25));
          sky = mix(sky, cirrusCol, cAlpha);
        }

        // Crisp Sculpted Cumulus / Altocumulus Deck with Cream-Gold Tops & Soft Dove-Slate Undersides
        float dens = sampleCumulus(d, uTime);
        if (dens > 0.005) {
          vec3 sampleTowardSun = normalize(d + uSunDir * 0.065);
          vec3 sampleUp = normalize(d + vec3(0.0, 0.05, 0.0));
          float sunDens = sampleCumulus(sampleTowardSun, uTime);
          float upDens = sampleCumulus(sampleUp, uTime);
          float transmittance = exp(-sunDens * 1.75);
          float topLight = clamp(0.52 + (dens - sunDens) * 2.2 + (dens - upDens) * 1.1, 0.0, 1.0);
          float silverLining = pow(sunDot, 5.0) * 1.10 + pow(sunDot, 1.6) * 0.42;

          // Brighter soft lavender-dove cloud bellies (avoid muddy dark brown)
          vec3 shadowBelly = mix(vec3(0.46, 0.45, 0.54), vec3(0.76, 0.58, 0.56), mieBroad);
          vec3 sunlitCream = vec3(1.52, 1.18, 0.86);
          vec3 goldenEdge = vec3(2.25, 1.72, 1.15);

          vec3 cloudCol = mix(shadowBelly, sunlitCream, clamp(transmittance * 0.72 + topLight * 0.48, 0.0, 1.0));
          cloudCol += goldenEdge * silverLining * (0.28 + 0.72 * transmittance);
          // Warm champagne horizon bounce along lower cloud shelves
          cloudCol += vec3(0.32, 0.21, 0.13) * (1.0 - smoothstep(0.05, 0.30, dy));

          float cloudAlpha = clamp(pow(dens, 0.88) * 1.05, 0.0, 0.94);
          sky = mix(sky, cloudCol, cloudAlpha);
        }
      } else {
        // Below horizon ground bounce color
        float gMix = clamp(-dy * 4.5, 0.0, 1.0);
        sky = mix(uFogColor, vec3(0.24, 0.21, 0.20), gMix);
      }

      // Luminous blue-lavender-to-gold horizon transition locked to valley haze & scene fog
      float horizonHaze = exp(-abs(dy) * 16.5);
      vec3 coolHorizon = uFogColor * 1.12;
      vec3 goldHorizon = vec3(1.20, 0.88, 0.62);
      vec3 brightHorizonHaze = mix(coolHorizon, goldHorizon, 0.25 + mieBroad * 0.68);
      sky = mix(sky, brightHorizonHaze, horizonHaze * (0.68 - mieBroad * 0.24));

      if (uHdrMode < 0.5) {
        sky = acesApprox(sky * 1.05);
        sky = pow(sky, vec3(1.0 / 2.2));
      }

      gl_FragColor = vec4(sky, 1.0);
    }
  `;
}

function createSunsetSkyMaterial(
  scene: Scene,
  fogColor: Color3,
  isHdrPipeline: boolean,
): ShaderMaterial {
  registerSunsetSkyShaders();
  const mat = new ShaderMaterial(
    'sunsetSkyShaderMat',
    scene,
    { vertex: 'sunsetSky', fragment: 'sunsetSky' },
    {
      attributes: ['position'],
      uniforms: ['worldViewProjection', 'uSunDir', 'uFogColor', 'uTime', 'uHdrMode'],
      needAlphaBlending: false,
    },
  );
  mat.setVector3('uSunDir', SUN_DIR);
  mat.setColor3('uFogColor', fogColor);
  mat.setFloat('uTime', 0);
  mat.setFloat('uHdrMode', isHdrPipeline ? 1.0 : 0.0);
  mat.backFaceCulling = false;
  mat.disableDepthWrite = true;
  return mat;
}

function registerValleyHazeShaders() {
  if (Effect.ShadersStore.valleyHazeVertexShader) return;

  Effect.ShadersStore.valleyHazeVertexShader = `
    precision highp float;
    attribute vec3 position;
    attribute vec2 uv;
    uniform mat4 world;
    uniform mat4 worldViewProjection;
    varying vec3 vWorldPos;
    varying vec2 vUv;
    void main(void) {
      vec4 wp = world * vec4(position, 1.0);
      vWorldPos = wp.xyz;
      vUv = uv;
      gl_Position = worldViewProjection * vec4(position, 1.0);
    }
  `;

  Effect.ShadersStore.valleyHazeFragmentShader = `
    precision highp float;
    varying vec3 vWorldPos;
    varying vec2 vUv;
    uniform vec3 uSunDir;
    uniform vec3 uCamPos;
    uniform float uTime;
    uniform float uLayerAlpha;
    uniform float uWarmBias;
    uniform float uPhaseOffset;

    float hHash(vec2 p) {
      p = fract(p * vec2(127.1, 311.7));
      p += dot(p, p + 34.23);
      return fract(p.x * p.y);
    }

    float hNoise(vec2 p) {
      vec2 i = floor(p);
      vec2 f = fract(p);
      vec2 u = f * f * (3.0 - 2.0 * f);
      return mix(
        mix(hHash(i), hHash(i + vec2(1.0, 0.0)), u.x),
        mix(hHash(i + vec2(0.0, 1.0)), hHash(i + vec2(1.0, 1.0)), u.x),
        u.y
      );
    }

    float fbmHaze(vec2 p) {
      float s = 0.0;
      float a = 0.5;
      for (int i = 0; i < 4; i++) {
        s += a * hNoise(p);
        p = p * 2.05 + vec2(3.1, 1.7);
        a *= 0.5;
      }
      return s;
    }

    void main(void) {
      vec3 viewDir = normalize(vWorldPos - uCamPos);
      float sunDot = max(dot(viewDir, uSunDir), 0.0);

      // Soft vertical valley mist envelope peaking in lower foothills, fading to zero at top & bottom
      float v = clamp(vUv.y, 0.0, 1.0);
      float bottomFade = smoothstep(0.0, 0.22, v);
      float topFade = 1.0 - smoothstep(0.32, 0.98, v);
      float heightProfile = bottomFade * topFade;

      // Drifting organic mist banks across horizontal angle (wrapping smoothly around ring)
      float ang = vUv.x * 6.2831853 + uPhaseOffset;
      vec2 ringCoord = vec2(cos(ang) * 3.4, sin(ang) * 3.4) + vec2(uTime * 0.008, v * 2.2);
      float wisp = fbmHaze(ringCoord * 1.45);
      float softBand = mix(0.62, 1.15, wisp);

      // Dual-tone blue-lavender valley shadow mist -> warm golden sunset Mie forward scatter
      vec3 coolValleyBlue = vec3(0.54, 0.64, 0.86);
      vec3 warmValleyGold = vec3(1.24, 0.88, 0.56);
      float sunScatter = clamp(pow(sunDot, 2.0) * 0.82 + uWarmBias * 0.22, 0.0, 1.0);
      vec3 mistCol = mix(coolValleyBlue, warmValleyGold, sunScatter);
      mistCol += vec3(0.45, 0.30, 0.14) * pow(sunDot, 6.0);

      // Soft top sheen so upper mist strata catch golden twilight
      mistCol += vec3(0.14, 0.11, 0.08) * smoothstep(0.25, 0.72, v);

      float alpha = clamp(heightProfile * softBand * uLayerAlpha, 0.0, 0.72);
      if (alpha < 0.004) discard;
      gl_FragColor = vec4(mistCol, alpha);
    }
  `;
}

function createValleyHazeMaterial(
  scene: Scene,
  name: string,
  layerAlpha: number,
  warmBias: number,
  phaseOffset: number,
): ShaderMaterial {
  registerValleyHazeShaders();
  const mat = new ShaderMaterial(
    name,
    scene,
    { vertex: 'valleyHaze', fragment: 'valleyHaze' },
    {
      attributes: ['position', 'uv'],
      uniforms: ['world', 'worldViewProjection', 'uSunDir', 'uCamPos', 'uTime', 'uLayerAlpha', 'uWarmBias', 'uPhaseOffset'],
      needAlphaBlending: true,
    },
  );
  mat.setVector3('uSunDir', SUN_DIR);
  mat.setVector3('uCamPos', new Vector3(0, 2, -5));
  mat.setFloat('uTime', 0);
  mat.setFloat('uLayerAlpha', layerAlpha);
  mat.setFloat('uWarmBias', warmBias);
  mat.setFloat('uPhaseOffset', phaseOffset);
  mat.backFaceCulling = false;
  mat.disableDepthWrite = true;
  mat.alphaMode = Engine.ALPHA_COMBINE;
  return mat;
}

export function createSunsetEnvironmentCube(scene: Scene, isLowRes = false): RawCubeTexture {
  const size = isLowRes ? 128 : 256;
  const faces: Uint8Array[] = [];

  const faceDir = (face: number, u: number, v: number): Vector3 => {
    switch (face) {
      case 0:
        return new Vector3(1, -v, -u);
      case 1:
        return new Vector3(-1, -v, u);
      case 2:
        return new Vector3(u, 1, v);
      case 3:
        return new Vector3(u, -1, -v);
      case 4:
        return new Vector3(u, -v, 1);
      default:
        return new Vector3(-u, -v, -1);
    }
  };

  for (let f = 0; f < 6; f++) {
    const buf = new Uint8Array(size * size * 4);
    for (let y = 0; y < size; y++) {
      const v = (2 * (y + 0.5)) / size - 1;
      for (let x = 0; x < size; x++) {
        const u = (2 * (x + 0.5)) / size - 1;
        const d = faceDir(f, u, v).normalize();
        const elev = d.y;
        const az = Math.atan2(d.z, d.x);
        const sunDot = Math.max(0, Vector3.Dot(d, SUN_DIR));

        let r: number;
        let g: number;
        let b: number;

        if (elev >= 0) {
          const horizon = Math.pow(1 - Math.min(1, elev), 3.0);
          const midWarm = Math.pow(1 - Math.min(1, elev), 1.3);
          r = 86 + midWarm * 82 + horizon * 96;
          g = 118 + midWarm * 54 + horizon * 68;
          b = 178 + midWarm * 26 - horizon * 34;

          const cDens = sampleSunsetCloudDensity(d.x, elev, d.z);
          if (cDens > 0.01) {
            const litEdge = Math.max(0.35, Math.min(1, 0.58 + Math.pow(sunDot, 1.5) * 0.72));
            const cloudR = 148 + (255 - 148) * litEdge;
            const cloudG = 136 + (228 - 136) * litEdge;
            const cloudB = 152 + (186 - 152) * litEdge;
            const ca = Math.min(0.88, cDens * 1.05);
            r = r * (1 - ca) + cloudR * ca;
            g = g * (1 - ca) + cloudG * ca;
            b = b * (1 - ca) + cloudB * ca;
          }

          const ridge =
            0.065 +
            0.038 * Math.abs(Math.sin(az * 4.5 + 0.6)) +
            0.018 * Math.cos(az * 11.0);
          if (elev < ridge) {
            const mMix = 0.68;
            r = r * (1 - mMix) + 124 * mMix;
            g = g * (1 - mMix) + 116 * mMix;
            b = b * (1 - mMix) + 114 * mMix;
          }
        } else {
          const gMix = Math.min(1, -elev * 2.4);
          r = 122 * (1 - gMix) + 64 * gMix;
          g = 108 * (1 - gMix) + 58 * gMix;
          b = 96 * (1 - gMix) + 52 * gMix;
        }

        const sunSpec = Math.pow(sunDot, 96) * 215 + Math.pow(sunDot, 7) * 72;
        const lampRing =
          d.y > 0.36 && d.y < 0.78 ? Math.pow(Math.max(0, Math.cos(az * 6.0)), 18) * 58 : 0;
        const studioRibbon = d.y > 0.74 && Math.abs(d.x) < 0.32 ? 46 : 0;

        const idx = (y * size + x) * 4;
        buf[idx] = Math.min(255, Math.round(r + sunSpec + lampRing + studioRibbon));
        buf[idx + 1] = Math.min(255, Math.round(g + sunSpec * 0.82 + lampRing * 0.92 + studioRibbon * 0.96));
        buf[idx + 2] = Math.min(255, Math.round(b + sunSpec * 0.52 + lampRing * 0.84 + studioRibbon * 0.94));
        buf[idx + 3] = 255;
      }
    }
    faces.push(buf);
  }

  return new RawCubeTexture(
    scene,
    faces,
    size,
    Engine.TEXTUREFORMAT_RGBA,
    Engine.TEXTURETYPE_UNSIGNED_BYTE,
    true,
    false,
    Texture.TRILINEAR_SAMPLINGMODE,
  );
}

function createTerrainTexture(scene: Scene, maxAniso: number): DynamicTexture {
  const size = 512;
  const tex = new DynamicTexture('terrainTex', { width: size, height: size }, scene, true);
  const ctx = tex.getContext();

  // Warm Mediterranean/California sunset soil base
  ctx.fillStyle = '#4e3f30';
  ctx.fillRect(0, 0, size, size);

  // Soft organic patches of sun-cured dry chaparral grass & red sediment
  for (let i = 0; i < 480; i++) {
    const x = (i * 97.3) % size;
    const y = (i * 149.7) % size;
    const r = 10 + (i % 28);
    const type = i % 4;
    if (type === 0) {
      // Golden dry grass patch
      ctx.fillStyle = 'rgba(92, 100, 64, 0.28)';
    } else if (type === 1) {
      // Warm terracotta silt
      ctx.fillStyle = 'rgba(128, 70, 50, 0.24)';
    } else if (type === 2) {
      // Dark moist soil
      ctx.fillStyle = 'rgba(48, 38, 28, 0.32)';
    } else {
      // Sunbaked dust
      ctx.fillStyle = 'rgba(148, 126, 96, 0.22)';
    }
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }

  // Multi-frequency pebble grit, rock flecks and dry grass needles
  for (let i = 0; i < 9500; i++) {
    const x = Math.random() * size;
    const y = Math.random() * size;
    const r = 85 + Math.floor(Math.random() * 85);
    const g = 75 + Math.floor(Math.random() * 70);
    const b = 55 + Math.floor(Math.random() * 55);
    ctx.fillStyle = `rgba(${r}, ${g}, ${b}, 0.55)`;
    ctx.fillRect(x, y, Math.random() < 0.8 ? 2 : 3, Math.random() < 0.8 ? 2 : 3);
  }

  tex.wrapU = Texture.WRAP_ADDRESSMODE;
  tex.wrapV = Texture.WRAP_ADDRESSMODE;
  tex.uScale = 72;
  tex.vScale = 72;
  tex.anisotropicFilteringLevel = maxAniso;
  tex.update(true);
  return tex;
}

/**
 * Coherent fBm terrain tangent-space normal map creating soil, dry grass, and scree relief.
 */
function createTerrainBumpTexture(scene: Scene, maxAniso: number): DynamicTexture {
  const size = 256;
  const tex = new DynamicTexture('terrainBumpTex', { width: size, height: size }, scene, true);
  const ctx = tex.getContext() as unknown as CanvasRenderingContext2D;
  const hMap = new Float32Array(size * size);

  for (let y = 0; y < size; y++) {
    const ay = (y / size) * Math.PI * 2;
    const cy = Math.cos(ay);
    const sy = Math.sin(ay);
    for (let x = 0; x < size; x++) {
      const ax = (x / size) * Math.PI * 2;
      const cx = Math.cos(ax);
      const sx = Math.sin(ax);
      const n1 = fbm3(cx * 3.5, sx * 3.5 + cy * 3.5, sy * 3.5, 4);
      const n2 = hashNoise3(cx * 14.0 + cy * 7.0, sx * 14.0, sy * 14.0);
      hMap[y * size + x] = n1 * 0.75 + n2 * 0.25;
    }
  }

  const img = ctx.createImageData(size, size);
  const data = img.data;
  for (let y = 0; y < size; y++) {
    const ym = (y - 1 + size) % size;
    const yp = (y + 1) % size;
    for (let x = 0; x < size; x++) {
      const xm = (x - 1 + size) % size;
      const xp = (x + 1) % size;
      const dx = (hMap[y * size + xm] - hMap[y * size + xp]) * 5.2;
      const dy = (hMap[ym * size + x] - hMap[yp * size + x]) * 5.2;
      const invLen = 1 / Math.sqrt(dx * dx + dy * dy + 1);
      const idx = (y * size + x) * 4;
      data[idx] = Math.round((dx * invLen * 0.5 + 0.5) * 255);
      data[idx + 1] = Math.round((dy * invLen * 0.5 + 0.5) * 255);
      data[idx + 2] = Math.round((invLen * 0.5 + 0.5) * 255);
      data[idx + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);

  tex.wrapU = Texture.WRAP_ADDRESSMODE;
  tex.wrapV = Texture.WRAP_ADDRESSMODE;
  tex.uScale = 72;
  tex.vScale = 72;
  tex.anisotropicFilteringLevel = maxAniso;
  tex.update(true);
  return tex;
}

/**
 * Babylon PBR DetailMap texture (R = diffuse micro-contrast, G = normal Y, B = roughness micro-contrast, A = normal X).
 */
function createMicroDetailTexture(
  scene: Scene,
  maxAniso: number,
  name: string,
  uScale: number,
  vScale: number,
  mode: 'earth' | 'rock',
): DynamicTexture {
  const size = 256;
  const tex = new DynamicTexture(name, { width: size, height: size }, scene, true);
  const ctx = tex.getContext() as unknown as CanvasRenderingContext2D;
  const hMap = new Float32Array(size * size);

  for (let y = 0; y < size; y++) {
    const ay = (y / size) * Math.PI * 2;
    const cy = Math.cos(ay);
    const sy = Math.sin(ay);
    for (let x = 0; x < size; x++) {
      const ax = (x / size) * Math.PI * 2;
      const cx = Math.cos(ax);
      const sx = Math.sin(ax);
      const n1 = fbm3(cx * 3.0 + 1.1, sx * 3.0 + sy * 2.2, cy * 3.0, 3);
      const n2 = hashNoise3(cx * 16.0, sx * 16.0 + cy * 12.0, sy * 16.0);
      const sharp = mode === 'rock' ? 1 - Math.abs(n1 * 2 - 1) : n1;
      hMap[y * size + x] = sharp * 0.65 + n2 * 0.35;
    }
  }

  const img = ctx.createImageData(size, size);
  const data = img.data;
  const slopeGain = mode === 'rock' ? 6.2 : 4.4;
  for (let y = 0; y < size; y++) {
    const ym = (y - 1 + size) % size;
    const yp = (y + 1) % size;
    for (let x = 0; x < size; x++) {
      const xm = (x - 1 + size) % size;
      const xp = (x + 1) % size;
      const dx = (hMap[y * size + xm] - hMap[y * size + xp]) * slopeGain;
      const dy = (hMap[ym * size + x] - hMap[yp * size + x]) * slopeGain;
      const invLen = 1 / Math.sqrt(dx * dx + dy * dy + 1);
      const nx = Math.max(-1, Math.min(1, dx * invLen));
      const ny = Math.max(-1, Math.min(1, dy * invLen));

      const h = hMap[y * size + x];
      const diff = Math.round((0.36 + h * 0.30) * 255);
      const rough = Math.round((0.42 + (1 - h) * 0.24) * 255);

      const idx = (y * size + x) * 4;
      data[idx] = diff;
      data[idx + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      data[idx + 2] = rough;
      data[idx + 3] = Math.round((nx * 0.5 + 0.5) * 255);
    }
  }
  ctx.putImageData(img, 0, 0);

  tex.wrapU = Texture.WRAP_ADDRESSMODE;
  tex.wrapV = Texture.WRAP_ADDRESSMODE;
  tex.uScale = uScale;
  tex.vScale = vScale;
  tex.anisotropicFilteringLevel = maxAniso;
  tex.update(true);
  return tex;
}


/**
 * Furrowed ponderosa/redwood pine bark texture + vertical fissure normal map.
 */
function createPineBarkTextures(scene: Scene, maxAniso: number): { albedo: DynamicTexture; bump: DynamicTexture } {
  const size = 256;
  const albedo = new DynamicTexture('pineBarkTex', { width: size, height: size }, scene, true);
  const bump = new DynamicTexture('pineBarkBumpTex', { width: size, height: size }, scene, true);
  const aCtx = albedo.getContext() as unknown as CanvasRenderingContext2D;
  const bCtx = bump.getContext() as unknown as CanvasRenderingContext2D;

  aCtx.fillStyle = '#472c1e';
  aCtx.fillRect(0, 0, size, size);

  bCtx.fillStyle = '#8080ff';
  bCtx.fillRect(0, 0, size, size);

  for (let i = 0; i < 480; i++) {
    const x = (i * 37) % size;
    const y = (i * 61) % size;
    const w = 3 + (i % 7);
    const h = 24 + (i % 48);
    const isFissure = i % 3 === 0;
    aCtx.fillStyle = isFissure ? 'rgba(20, 13, 10, 0.78)' : 'rgba(116, 74, 50, 0.54)';
    aCtx.fillRect(x, y, w, h);
    aCtx.fillRect(x, y - size, w, h);

    bCtx.fillStyle = isFissure ? 'rgb(90, 128, 228)' : 'rgb(162, 136, 245)';
    bCtx.fillRect(x, y, w, h);
    bCtx.fillRect(x, y - size, w, h);
  }

  for (const t of [albedo, bump]) {
    t.wrapU = Texture.WRAP_ADDRESSMODE;
    t.wrapV = Texture.WRAP_ADDRESSMODE;
    t.uScale = 2;
    t.vScale = 3;
    t.anisotropicFilteringLevel = maxAniso;
    t.update(true);
  }
  return { albedo, bump };
}



/**
 * Tileable ocean ripple normal map for coastal bay sunset sun-path shimmer.
 */
function createWaterBumpTexture(scene: Scene, maxAniso: number): DynamicTexture {
  const size = 256;
  const tex = new DynamicTexture('waterBumpTex', { width: size, height: size }, scene, true);
  const ctx = tex.getContext() as unknown as CanvasRenderingContext2D;
  const hMap = new Float32Array(size * size);

  for (let y = 0; y < size; y++) {
    const ay = (y / size) * Math.PI * 2;
    const cy = Math.cos(ay);
    const sy = Math.sin(ay);
    for (let x = 0; x < size; x++) {
      const ax = (x / size) * Math.PI * 2;
      const cx = Math.cos(ax);
      const sx = Math.sin(ax);
      const w1 = fbm3(cx * 3.8 + 0.5, sx * 3.8 + cy * 2.2, sy * 3.8, 3);
      const w2 = Math.sin(ax * 4 + ay * 3) * 0.25 + Math.cos(ax * 7 - ay * 5) * 0.15;
      hMap[y * size + x] = w1 * 0.72 + w2 * 0.28;
    }
  }

  const img = ctx.createImageData(size, size);
  const data = img.data;
  for (let y = 0; y < size; y++) {
    const ym = (y - 1 + size) % size;
    const yp = (y + 1) % size;
    for (let x = 0; x < size; x++) {
      const xm = (x - 1 + size) % size;
      const xp = (x + 1) % size;
      const dx = (hMap[y * size + xm] - hMap[y * size + xp]) * 3.8;
      const dy = (hMap[ym * size + x] - hMap[yp * size + x]) * 3.8;
      const inv = 1 / Math.sqrt(dx * dx + dy * dy + 1);
      const idx = (y * size + x) * 4;
      data[idx] = Math.round((dx * inv * 0.5 + 0.5) * 255);
      data[idx + 1] = Math.round((dy * inv * 0.5 + 0.5) * 255);
      data[idx + 2] = Math.round((inv * 0.5 + 0.5) * 255);
      data[idx + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);

  tex.wrapU = Texture.WRAP_ADDRESSMODE;
  tex.wrapV = Texture.WRAP_ADDRESSMODE;
  tex.uScale = 22;
  tex.vScale = 16;
  tex.anisotropicFilteringLevel = maxAniso;
  tex.update(true);
  return tex;
}

/**
 * Feathered coastal palm-frond leaf texture with alpha cutout ribs.
 */
function createPalmFrondTexture(scene: Scene, maxAniso: number): DynamicTexture {
  const size = 256;
  const tex = new DynamicTexture('palmFrondTex', { width: size, height: size }, scene, true);
  const ctx = tex.getContext() as unknown as CanvasRenderingContext2D;
  ctx.clearRect(0, 0, size, size);

  ctx.strokeStyle = '#7ea64e';
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.moveTo(size * 0.5, size);
  ctx.lineTo(size * 0.5, 10);
  ctx.stroke();

  for (let y = 20; y < size - 14; y += 7) {
    const t = y / size;
    const spread = Math.sin(t * Math.PI) * (size * 0.45) + 12;
    ctx.strokeStyle = t < 0.4 ? '#6ea64c' : '#52873a';
    ctx.lineWidth = 3.4;
    ctx.beginPath();
    ctx.moveTo(size * 0.5, y);
    ctx.quadraticCurveTo(size * 0.5 - spread * 0.55, y - 10, size * 0.5 - spread, y + 6);
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(size * 0.5, y);
    ctx.quadraticCurveTo(size * 0.5 + spread * 0.55, y - 10, size * 0.5 + spread, y + 6);
    ctx.stroke();
  }

  tex.hasAlpha = true;
  tex.anisotropicFilteringLevel = maxAniso;
  tex.update(true);
  return tex;
}

function hash2Periodic(ix: number, iy: number, periodX: number, periodY: number, seed: number): number {
  const wx = ((ix % periodX) + periodX) % periodX;
  const wy = ((iy % periodY) + periodY) % periodY;
  let n = (Math.imul(wx, 374761393) + Math.imul(wy, 668265263) + Math.imul(seed, 1442695041)) | 0;
  n = Math.imul(n ^ (n >>> 13), 1274126177);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}

function periodicValueNoise(u: number, v: number, freqX: number, freqY: number, seed: number): number {
  const x = u * freqX;
  const y = v * freqY;
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);

  const v00 = hash2Periodic(ix, iy, freqX, freqY, seed);
  const v10 = hash2Periodic(ix + 1, iy, freqX, freqY, seed);
  const v01 = hash2Periodic(ix, iy + 1, freqX, freqY, seed);
  const v11 = hash2Periodic(ix + 1, iy + 1, freqX, freqY, seed);

  const a = v00 + (v10 - v00) * sx;
  const b = v01 + (v11 - v01) * sx;
  return a + (b - a) * sy;
}

interface AsphaltPbrMaps {
  albedo: DynamicTexture;
  bump: DynamicTexture;
  metallicRoughness: DynamicTexture;
}

/**
 * Synchronized PBR Racing Asphalt generator:
 * - Multi-octave mineral aggregate grain & subtle roller-pass tonal variation
 * - Longitudinal paving joint & transverse tar-sealed expansion cracks (glossy bitumen)
 * - Dual-lane worn rubberized tire tracks (smoother micro-roughness catching sunset & taillight reflections)
 * - Weathered painted boundary & center dashed lines with glass-bead sheen
 */
function createAsphaltPbrMaps(
  scene: Scene,
  maxAniso: number,
  lowRes: boolean,
): AsphaltPbrMaps {
  const size = lowRes ? 512 : 1024;
  const albedo = new DynamicTexture('asphaltTex', { width: size, height: size }, scene, true);
  const bump = new DynamicTexture('asphaltBumpTex', { width: size, height: size }, scene, true);
  const metallicRoughness = new DynamicTexture('asphaltRoughTex', { width: size, height: size }, scene, true);

  const aCtx = albedo.getContext() as unknown as CanvasRenderingContext2D;
  const bCtx = bump.getContext() as unknown as CanvasRenderingContext2D;
  const rCtx = metallicRoughness.getContext() as unknown as CanvasRenderingContext2D;

  const aImg = aCtx.createImageData(size, size);
  const bImg = bCtx.createImageData(size, size);
  const rImg = rCtx.createImageData(size, size);

  const heightField = new Float32Array(size * size);
  const tarField = new Float32Array(size * size);
  const grooveField = new Float32Array(size * size);

  const twoPi = Math.PI * 2;

  for (let py = 0; py < size; py++) {
    const v = py / size;
    const centerSeamU =
      0.5 + 0.0028 * Math.sin(v * twoPi) + 0.0014 * Math.sin(v * twoPi * 3 + 0.9);
    const leftShoulderJointU = 0.095 + 0.002 * Math.sin(v * twoPi * 2 + 1.3);
    const rightShoulderJointU = 0.905 - 0.002 * Math.sin(v * twoPi * 2 + 0.4);

    for (let px = 0; px < size; px++) {
      const u = px / size;
      const idx = py * size + px;

      // Multi-scale tileable tarmac noise
      const macro = periodicValueNoise(u, v, 6, 6, 11);
      const mid = periodicValueNoise(u, v, 24, 24, 29);
      const coarse = periodicValueNoise(u, v, 96, 96, 53);
      const fine = hash2Periodic(px, py, size, size, 97);
      const pebble = fine > 0.86 ? (fine - 0.86) * 5.2 : 0;

      // Worn rubberized wheel paths + subtle longitudinal racing-line weave
      const weaveA = Math.sin(v * twoPi + 0.4) * 0.016;
      const weaveB = Math.sin(v * twoPi * 2.0 + 1.9) * 0.011;
      const dynamicGrooves = [
        0.19 + weaveA,
        0.34 + weaveA * 0.85,
        0.66 - weaveB,
        0.81 - weaveB * 0.85,
      ];
      let groove = 0;
      for (let g = 0; g < dynamicGrooves.length; g++) {
        const du = (u - dynamicGrooves[g]) / 0.062;
        const val = Math.exp(-du * du);
        if (val > groove) groove = val;
      }
      // Subtle center-lane crossover rubber scrub
      const crossU = u - (0.48 + 0.08 * Math.sin(v * twoPi + 0.7));
      const crossGroove = Math.exp(-(crossU * crossU) / (0.048 * 0.048)) * 0.42;
      groove = Math.max(groove, crossGroove);
      const streakNoise = periodicValueNoise(u, v, 72, 10, 71);
      groove *= 0.72 + 0.28 * streakNoise;
      grooveField[idx] = groove;

      // Rubber tire marbling crumb zone along outer shoulders
      const marbleBand =
        (Math.exp(-Math.pow((u - 0.105) / 0.036, 2)) +
          Math.exp(-Math.pow((u - 0.895) / 0.036, 2))) *
        (coarse > 0.62 ? (coarse - 0.62) * 1.4 : 0);

      // Longitudinal paving seams + transverse tar-sealed cracks
      let tar = 0;
      const distCenterSeam = Math.abs(u - centerSeamU);
      if (distCenterSeam < 0.0052) {
        tar = Math.max(tar, 1 - distCenterSeam / 0.0052);
      }
      const distLJoint = Math.abs(u - leftShoulderJointU);
      if (distLJoint < 0.0036) {
        tar = Math.max(tar, 0.72 * (1 - distLJoint / 0.0036));
      }
      const distRJoint = Math.abs(u - rightShoulderJointU);
      if (distRJoint < 0.0036) {
        tar = Math.max(tar, 0.72 * (1 - distRJoint / 0.0036));
      }

      // Organic transverse repaving seams & hairline fissures
      const crackNoise = (periodicValueNoise(u, v, 18, 18, 131) - 0.5) * 0.026;
      const fineJagged = (periodicValueNoise(u, v, 56, 56, 173) - 0.5) * 0.009;
      const crackV1 = 0.14 + 0.012 * Math.sin(u * Math.PI * 3.1) + crackNoise + fineJagged;
      const crackV2 = 0.37 + 0.010 * Math.cos(u * Math.PI * 2.2 + 0.4) - crackNoise * 0.75 + fineJagged;
      const crackV3 = 0.58 + 0.014 * Math.cos(u * Math.PI * 2.5 + 0.8) - crackNoise * 0.85 - fineJagged;
      const crackV4 = 0.79 + 0.011 * Math.sin(u * Math.PI * 4.4 + 1.2) + crackNoise * 0.65 + fineJagged;
      const crackV5 = 0.91 + 0.009 * Math.sin(u * Math.PI * 3.6 + 2.1) + crackNoise * 0.55;

      const dC1 = Math.abs(v - crackV1);
      if (dC1 < 0.0038 && u > 0.06 && u < 0.94) tar = Math.max(tar, 0.92 * (1 - dC1 / 0.0038));
      const dC2 = Math.abs(v - crackV2);
      if (dC2 < 0.0028 && u > 0.12 && u < 0.55) tar = Math.max(tar, 0.76 * (1 - dC2 / 0.0028));
      const dC3 = Math.abs(v - crackV3);
      if (dC3 < 0.0036 && u > 0.44 && u < 0.95) tar = Math.max(tar, 0.88 * (1 - dC3 / 0.0036));
      const dC4 = Math.abs(v - crackV4);
      if (dC4 < 0.0032 && u > 0.05 && u < 0.62) tar = Math.max(tar, 0.82 * (1 - dC4 / 0.0032));
      const dC5 = Math.abs(v - crackV5);
      if (dC5 < 0.0028 && u > 0.58 && u < 0.92) tar = Math.max(tar, 0.78 * (1 - dC5 / 0.0028));
      tarField[idx] = tar;

      // Heightfield: crisp mineral aggregate + polished rubber tracks + recessed tar seams
      const aggregateH = coarse * 0.45 + fine * 0.35 + pebble * 0.42;
      const polishScale = 1 - groove * 0.32;
      const seamIndent = tar > 0.25 ? -0.32 * tar : 0;
      const h = macro * 0.12 + mid * 0.16 + aggregateH * polishScale + seamIndent;
      heightField[idx] = h;

      // Albedo RGB: sunlit weathered grey mineral asphalt with bright quartz flecks & dark rubber racing lines
      const repavePatch = u > 0.505 && v > 0.14 && v < 0.58 ? 0.92 : 1.0;
      const quartzSpeck = fine > 0.91 ? (fine - 0.91) * 260 : 0;
      let lum = (56 + macro * 15 + mid * 11 + coarse * 18 + fine * 16 + pebble * 26 + quartzSpeck) * repavePatch;
      // Darken worn rubber grooves & shoulder rubber marbling
      lum *= 1 - groove * 0.44 - Math.min(0.28, marbleBand * 0.28);
      // Dark bitumen tar seams with subtle light aggregate chip halo
      lum = lum * (1 - tar * 0.64) + 18 * tar;

      const r = Math.min(255, Math.max(0, lum * 1.02 + pebble * 4));
      const g = Math.min(255, Math.max(0, lum * 1.01));
      const b = Math.min(255, Math.max(0, lum * 1.04));

      const p4 = idx * 4;
      aImg.data[p4] = r;
      aImg.data[p4 + 1] = g;
      aImg.data[p4 + 2] = b;
      aImg.data[p4 + 3] = 255;

      // Roughness / AO / Metallic map (Babylon convention: R=AO, G=Roughness, B=Metallic)
      const ao = Math.min(255, Math.max(95, Math.round(190 + (h - 0.5) * 90 - tar * 50)));
      // Dry mineral asphalt ~0.91 roughness, tire-polished grooves ~0.70, tar seams ~0.52 (non-metallic dielectric)
      let rough = 0.91 - groove * 0.21 - coarse * 0.05;
      rough = rough * (1 - tar * 0.65) + 0.52 * tar;
      rough = Math.min(0.96, Math.max(0.48, rough));
      const metal = 0.0;

      rImg.data[p4] = ao;
      rImg.data[p4 + 1] = Math.round(rough * 255);
      rImg.data[p4 + 2] = Math.round(metal * 255);
      rImg.data[p4 + 3] = 255;
    }
  }

  aCtx.putImageData(aImg, 0, 0);
  rCtx.putImageData(rImg, 0, 0);

  // Canvas 2D weathered road markings & roadside dust overlays (synced to albedo + roughness)
  const dustW = size * 0.048;
  const leftDust = aCtx.createLinearGradient(0, 0, dustW, 0);
  leftDust.addColorStop(0, 'rgba(146, 122, 96, 0.58)');
  leftDust.addColorStop(0.55, 'rgba(130, 108, 84, 0.22)');
  leftDust.addColorStop(1, 'rgba(130, 108, 84, 0)');
  aCtx.fillStyle = leftDust;
  aCtx.fillRect(0, 0, dustW, size);

  const rightDust = aCtx.createLinearGradient(size - dustW, 0, size, 0);
  rightDust.addColorStop(0, 'rgba(130, 108, 84, 0)');
  rightDust.addColorStop(0.45, 'rgba(130, 108, 84, 0.22)');
  rightDust.addColorStop(1, 'rgba(146, 122, 96, 0.58)');
  aCtx.fillStyle = rightDust;
  aCtx.fillRect(size - dustW, 0, dustW, size);

  // Matte dust roughness on extreme shoulders
  const leftDustR = rCtx.createLinearGradient(0, 0, dustW, 0);
  leftDustR.addColorStop(0, 'rgba(215, 232, 0, 0.72)');
  leftDustR.addColorStop(1, 'rgba(215, 232, 0, 0)');
  rCtx.fillStyle = leftDustR;
  rCtx.fillRect(0, 0, dustW, size);

  const rightDustR = rCtx.createLinearGradient(size - dustW, 0, size, 0);
  rightDustR.addColorStop(0, 'rgba(215, 232, 0, 0)');
  rightDustR.addColorStop(1, 'rgba(215, 232, 0, 0.72)');
  rCtx.fillStyle = rightDustR;
  rCtx.fillRect(size - dustW, 0, dustW, size);

  // Embedded continuous rubber tire streaks along the racing paths
  for (const sx of [0.19, 0.34, 0.66, 0.81]) {
    const xPos = sx * size;
    const gStreak = aCtx.createLinearGradient(0, 0, 0, size);
    gStreak.addColorStop(0, 'rgba(14, 14, 18, 0.20)');
    gStreak.addColorStop(0.32, 'rgba(12, 12, 16, 0.34)');
    gStreak.addColorStop(0.68, 'rgba(12, 12, 16, 0.26)');
    gStreak.addColorStop(1, 'rgba(14, 14, 18, 0.20)');
    aCtx.fillStyle = gStreak;
    aCtx.fillRect(xPos - size * 0.015, 0, size * 0.030, size);
  }

  // Outer crisp white boundary lines with subtle stone-chip weathering
  const edgeOffset = Math.round(size * 0.02);
  const edgeThick = Math.max(4, Math.round(size * 0.013));
  aCtx.fillStyle = 'rgba(228, 232, 236, 0.84)';
  aCtx.fillRect(edgeOffset, 0, edgeThick, size);
  aCtx.fillRect(size - edgeOffset - edgeThick, 0, edgeThick, size);

  // Center dashed white highway line matching low-poly road segment
  const dashW = Math.max(3, Math.round(size * 0.012));
  const dashH = Math.round(size * 0.25);
  aCtx.fillStyle = 'rgba(232, 236, 240, 0.90)';
  aCtx.fillRect(size * 0.5 - dashW * 0.5, Math.round(size * 0.08), dashW, dashH);
  aCtx.fillRect(size * 0.5 - dashW * 0.5, Math.round(size * 0.58), dashW, dashH);

  // Subtle aggregate chip wear along painted lane lines
  aCtx.fillStyle = 'rgba(72, 74, 80, 0.42)';
  for (let w = 0; w < 220; w++) {
    const wy = ((w * 79) % size);
    const wxCenter = size * 0.5 - dashW * 0.5 + ((w * 13) % dashW);
    aCtx.fillRect(wxCenter, wy, 2, 2);
    if (w % 2 === 0) {
      aCtx.fillRect(edgeOffset + ((w * 11) % edgeThick), wy, 2, 2);
      aCtx.fillRect(size - edgeOffset - edgeThick + ((w * 17) % edgeThick), wy, 2, 2);
    }
  }

  // Subtle satin matte paint response on road lines (zero metallic glare)
  rCtx.fillStyle = 'rgba(220, 170, 0, 0.85)';
  rCtx.fillRect(edgeOffset, 0, edgeThick, size);
  rCtx.fillRect(size - edgeOffset - edgeThick, 0, edgeThick, size);
  rCtx.fillRect(size * 0.5 - dashW * 0.5, Math.round(size * 0.08), dashW, dashH);
  rCtx.fillRect(size * 0.5 - dashW * 0.5, Math.round(size * 0.58), dashW, dashH);

  // Compute Tangent-Space Normal Map via central differences over heightField
  const strength = 3.6;
  for (let py = 0; py < size; py++) {
    const pyUp = (py - 1 + size) % size;
    const pyDn = (py + 1) % size;
    for (let px = 0; px < size; px++) {
      const pxLt = Math.max(0, px - 1);
      const pxRt = Math.min(size - 1, px + 1);
      const idx = py * size + px;

      const dX = (heightField[py * size + pxLt] - heightField[py * size + pxRt]) * strength;
      const dY = (heightField[pyUp * size + px] - heightField[pyDn * size + px]) * strength;
      const dz = 1.0;
      const invLen = 1 / Math.sqrt(dX * dX + dY * dY + dz * dz);

      const p4 = idx * 4;
      bImg.data[p4] = Math.round((dX * invLen * 0.5 + 0.5) * 255);
      bImg.data[p4 + 1] = Math.round((dY * invLen * 0.5 + 0.5) * 255);
      bImg.data[p4 + 2] = Math.round((dz * invLen * 0.5 + 0.5) * 255);
      bImg.data[p4 + 3] = 255;
    }
  }
  bCtx.putImageData(bImg, 0, 0);

  for (const tex of [albedo, bump, metallicRoughness]) {
    tex.wrapU = Texture.CLAMP_ADDRESSMODE;
    tex.wrapV = Texture.WRAP_ADDRESSMODE;
    tex.anisotropicFilteringLevel = maxAniso;
    tex.update(true);
  }

  return { albedo, bump, metallicRoughness };
}

/**
 * Dual-tire feathered rubber skid-mark texture for braking zones and cornering apexes.
 */
function createSkidMarkTexture(scene: Scene, maxAniso: number): DynamicTexture {
  const tex = new DynamicTexture('skidMarkTex', { width: 256, height: 256 }, scene, true);
  const ctx = tex.getContext();
  ctx.clearRect(0, 0, 256, 256);

  // Dual tire contact patches (left & right wheel pair) with subtle longitudinal tread ribs
  for (const cx of [52, 204]) {
    const g = ctx.createLinearGradient(cx - 38, 0, cx + 38, 0);
    g.addColorStop(0, 'rgba(8, 8, 10, 0)');
    g.addColorStop(0.22, 'rgba(10, 10, 13, 0.72)');
    g.addColorStop(0.5, 'rgba(8, 8, 11, 0.92)');
    g.addColorStop(0.78, 'rgba(10, 10, 13, 0.72)');
    g.addColorStop(1, 'rgba(8, 8, 10, 0)');
    ctx.fillStyle = g;
    ctx.fillRect(cx - 38, 0, 76, 256);

    // Subtle tire tread rib streaks
    ctx.fillStyle = 'rgba(28, 28, 34, 0.25)';
    for (const off of [-16, 0, 16]) {
      ctx.fillRect(cx + off - 2, 0, 4, 256);
    }
  }

  // Slight organic break-up along V so tire marks look scrubbed onto rough aggregate
  for (let i = 0; i < 420; i++) {
    const x = Math.random() * 256;
    const y = Math.random() * 256;
    ctx.clearRect(x, y, 2, 3);
  }

  tex.hasAlpha = true;
  tex.wrapU = Texture.CLAMP_ADDRESSMODE;
  tex.wrapV = Texture.WRAP_ADDRESSMODE;
  tex.anisotropicFilteringLevel = maxAniso;
  tex.update(true);
  return tex;
}

/**
 * High-contrast FIA-style racing curbs (zebras mais marcadas) with vivid crimson/limestone blocks,
 * inner track-edge border, crisp block chamfer grooves, and realistic tire apex rubber scuffs.
 */
function createCurbTexture(scene: Scene, maxAniso: number): DynamicTexture {
  const tex = new DynamicTexture('curbTex', { width: 256, height: 512 }, scene, true);
  const ctx = tex.getContext();

  // Vivid high-contrast racing crimson & bright limestone white blocks
  ctx.fillStyle = '#cf1e1e';
  ctx.fillRect(0, 0, 256, 256);
  ctx.fillStyle = '#f3efe2';
  ctx.fillRect(0, 256, 256, 256);

  // Inner edge contrast trim (separates asphalt clearly from curb)
  ctx.fillStyle = '#18181b';
  ctx.fillRect(0, 0, 12, 512);
  ctx.fillStyle = '#eab308';
  ctx.fillRect(12, 0, 10, 512);

  // Inner bevel highlight & outer edge shadow for 3D block definition
  const innerShadow = ctx.createLinearGradient(22, 0, 62, 0);
  innerShadow.addColorStop(0, 'rgba(0, 0, 0, 0.32)');
  innerShadow.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = innerShadow;
  ctx.fillRect(22, 0, 40, 512);

  const outerShadow = ctx.createLinearGradient(204, 0, 256, 0);
  outerShadow.addColorStop(0, 'rgba(0, 0, 0, 0)');
  outerShadow.addColorStop(1, 'rgba(0, 0, 0, 0.58)');
  ctx.fillStyle = outerShadow;
  ctx.fillRect(204, 0, 52, 512);

  // Subtle painted concrete grain
  for (let i = 0; i < 1600; i++) {
    const gx = 22 + ((i * 73) % 230);
    const gy = (i * 139) % 512;
    ctx.fillStyle = i % 2 === 0 ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.09)';
    ctx.fillRect(gx, gy, 2, 2);
  }

  // Heavy tire rubber marks from cars clipping the apex
  for (let i = 0; i < 42; i++) {
    const y = (i * 19) % 512;
    const w = 22 + (i % 6) * 14;
    ctx.fillStyle = `rgba(14, 12, 16, ${0.32 + (i % 4) * 0.14})`;
    ctx.fillRect(22, y, w, 5 + (i % 3) * 3);
  }

  // Crisp recessed concrete joints between red & white curb blocks
  ctx.fillStyle = 'rgba(12, 10, 14, 0.85)';
  ctx.fillRect(0, 250, 256, 12);
  ctx.fillRect(0, 0, 256, 10);

  tex.wrapU = Texture.WRAP_ADDRESSMODE;
  tex.wrapV = Texture.WRAP_ADDRESSMODE;
  tex.vScale = 150;
  tex.anisotropicFilteringLevel = maxAniso;
  tex.update(true);
  return tex;
}

/**
 * Normal map for curbs creating pronounced sawtooth rumble-strip ridges & block bevels.
 */
function createCurbBumpTexture(scene: Scene, maxAniso: number): DynamicTexture {
  const tex = new DynamicTexture('curbBumpTex', { width: 128, height: 256 }, scene, true);
  const ctx = tex.getContext();

  ctx.fillStyle = '#8080ff';
  ctx.fillRect(0, 0, 128, 256);

  // Pronounced sawtooth rumble grooves across curb width
  for (let y = 0; y < 256; y += 16) {
    ctx.fillStyle = '#80c8e8';
    ctx.fillRect(10, y, 114, 5);
    ctx.fillStyle = '#8038d8';
    ctx.fillRect(10, y + 5, 114, 5);
  }

  // Deep block divider joints at 0 and 128
  ctx.fillStyle = '#8020c0';
  ctx.fillRect(0, 124, 128, 8);
  ctx.fillRect(0, 0, 128, 6);

  tex.wrapU = Texture.WRAP_ADDRESSMODE;
  tex.wrapV = Texture.WRAP_ADDRESSMODE;
  tex.vScale = 150;
  tex.anisotropicFilteringLevel = maxAniso;
  tex.update(true);
  return tex;
}

/**
 * Gravel runoff trap texture placed outside the curbs along fast sweeping corners,
 * composed of warm crushed quarry stone, sand, and pebbles matching the terrain.
 */
function createGravelTexture(scene: Scene, maxAniso: number): DynamicTexture {
  const size = 512;
  const tex = new DynamicTexture('gravelTex', { width: size, height: size }, scene, true);
  const ctx = tex.getContext();

  ctx.fillStyle = '#5a4e3f';
  ctx.fillRect(0, 0, size, size);

  for (let i = 0; i < 11000; i++) {
    const x = Math.random() * size;
    const y = Math.random() * size;
    const r = 95 + Math.floor(Math.random() * 60);
    const g = 82 + Math.floor(Math.random() * 55);
    const b = 64 + Math.floor(Math.random() * 48);
    const s = Math.random() < 0.75 ? 2.0 : 3.5;
    ctx.fillStyle = `rgba(${r}, ${g}, ${b}, 0.72)`;
    ctx.fillRect(x, y, s, s);
  }

  tex.wrapU = Texture.WRAP_ADDRESSMODE;
  tex.wrapV = Texture.WRAP_ADDRESSMODE;
  tex.uScale = 12;
  tex.vScale = 120;
  tex.anisotropicFilteringLevel = maxAniso;
  tex.update(true);
  return tex;
}

/**
 * Soft roadside verge texture (compacted dirt, fine gravel, dust and dry grass patches)
 * providing an organic bridge between the shoulder and the wild landscape.
 */
function createVergeTexture(scene: Scene, maxAniso: number): DynamicTexture {
  const size = 512;
  const tex = new DynamicTexture('vergeTex', { width: size, height: size }, scene, true);
  const ctx = tex.getContext();

  // Gradient transition: Left (inner near gravel) = stone & earth; Right (outer near wild terrain) = dry chaparral grass
  const g = ctx.createLinearGradient(0, 0, size, 0);
  g.addColorStop(0, '#534638');
  g.addColorStop(0.45, '#4f4433');
  g.addColorStop(0.85, '#464930');
  g.addColorStop(1.0, '#3e442c');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);

  // Weed tufts and loose dirt scatter
  for (let i = 0; i < 7000; i++) {
    const x = Math.random() * size;
    const y = Math.random() * size;
    const isGrass = x > size * 0.45 && Math.random() < 0.65;
    if (isGrass) {
      const gLum = 85 + Math.floor(Math.random() * 50);
      ctx.fillStyle = `rgba(${gLum - 20}, ${gLum + 10}, ${gLum - 35}, 0.6)`;
      ctx.fillRect(x, y, 2.0, 4.0);
    } else {
      const eLum = 70 + Math.floor(Math.random() * 50);
      ctx.fillStyle = `rgba(${eLum + 15}, ${eLum + 5}, ${eLum - 10}, 0.55)`;
      ctx.fillRect(x, y, 2.0, 2.0);
    }
  }

  tex.wrapU = Texture.CLAMP_ADDRESSMODE;
  tex.wrapV = Texture.WRAP_ADDRESSMODE;
  tex.vScale = 120;
  tex.anisotropicFilteringLevel = maxAniso;
  tex.update(true);
  return tex;
}

/**
 * Paved pit lane plaza floor with concrete expansion seams, yellow hazard zones,
 * 4 illuminated pit-stop bay boxes, red pit-lane lane divider, and realistic oil/tire wear.
 */
function createPlazaTexture(scene: Scene, maxAniso: number): DynamicTexture {
  const size = 512;
  const tex = new DynamicTexture('plazaTex', { width: size, height: size }, scene, true);
  const ctx = tex.getContext() as unknown as CanvasRenderingContext2D;

  // Industrial concrete slab color
  ctx.fillStyle = '#252a34';
  ctx.fillRect(0, 0, size, size);

  // Concrete slabs expansion grid with black bitumen joints
  ctx.strokeStyle = '#101319';
  ctx.lineWidth = 3;
  const grid = 64;
  for (let p = 0; p <= size; p += grid) {
    ctx.beginPath();
    ctx.moveTo(p, 0);
    ctx.lineTo(p, size);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, p);
    ctx.lineTo(size, p);
    ctx.stroke();
  }

  // Concrete micro-speckle
  for (let i = 0; i < 4500; i++) {
    const x = Math.random() * size;
    const y = Math.random() * size;
    const v = 46 + Math.floor(Math.random() * 44);
    ctx.fillStyle = `rgba(${v}, ${v + 3}, ${v + 6}, 0.35)`;
    ctx.fillRect(x, y, 2, 2);
  }

  // Red & white FIA pit lane fast-lane boundary line
  ctx.fillStyle = '#dc2626';
  ctx.fillRect(size - 52, 0, 10, size);
  ctx.fillStyle = '#f8fafc';
  for (let y = 0; y < size; y += 36) {
    ctx.fillRect(size - 52, y, 10, 18);
  }

  // Yellow & black hazard stripes along pit entrance edge
  ctx.fillStyle = '#eab308';
  ctx.fillRect(size - 28, 0, 24, size);
  ctx.fillStyle = '#111827';
  for (let y = -20; y < size + 40; y += 32) {
    ctx.beginPath();
    ctx.moveTo(size - 28, y);
    ctx.lineTo(size - 4, y + 24);
    ctx.lineTo(size - 4, y + 36);
    ctx.lineTo(size - 28, y + 12);
    ctx.closePath();
    ctx.fill();
  }

  // 4 Pit Stop Bays aligned with the illuminated 4-bay Pit Complex
  const boxLabels = ['BOX 01', 'BOX 02', 'BOX 03', 'BOX 04'];
  for (let i = 0; i < 4; i++) {
    const by = 48 + i * 108;
    ctx.fillStyle = 'rgba(245, 186, 38, 0.08)';
    ctx.fillRect(28, by, 195, 84);
    ctx.strokeStyle = 'rgba(245, 186, 38, 0.88)';
    ctx.lineWidth = 4;
    ctx.strokeRect(28, by, 195, 84);

    ctx.fillStyle = '#fbbf24';
    ctx.font = 'bold 30px monospace';
    ctx.textAlign = 'center';
    ctx.fillText(boxLabels[i], 126, by + 52);
  }

  // Black oil leaks & tire burnout stains near garage aprons
  ctx.fillStyle = 'rgba(8, 10, 14, 0.62)';
  for (let b = 0; b < 14; b++) {
    const bx = 230 + ((b * 37) % 180);
    const by = 40 + ((b * 53) % 430);
    ctx.beginPath();
    ctx.ellipse(bx, by, 16 + (b % 4) * 8, 8 + (b % 3) * 6, b * 0.4, 0, Math.PI * 2);
    ctx.fill();
  }

  tex.wrapU = Texture.CLAMP_ADDRESSMODE;
  tex.wrapV = Texture.CLAMP_ADDRESSMODE;
  tex.anisotropicFilteringLevel = maxAniso;
  tex.update(true);
  return tex;
}


/**
 * Continuous trackside concrete barrier sponsor strip texture (alternating brand bays + chevrons).
 */
function createCircuitSponsorStripTexture(
  scene: Scene,
  name: string,
  maxAniso: number,
  uScale = 1,
): DynamicTexture {
  const width = 1024;
  const height = 128;
  const tex = new DynamicTexture(name, { width, height }, scene, true);
  const ctx = tex.getContext() as unknown as CanvasRenderingContext2D;

  ctx.fillStyle = '#0f172a';
  ctx.fillRect(0, 0, width, height);

  const panels = [
    { brand: 'MOPAR', sub: 'HEMI 426', bg: '#0b1325', fg: '#38bdf8', stripe: '#dc2626' },
    { brand: 'GOODYEAR', sub: 'RACING EAGLE', bg: '#111827', fg: '#facc15', stripe: '#2563eb' },
    { brand: 'DODGE R/T', sub: 'MUSCLE DIVISION', bg: '#1a0b0e', fg: '#f8fafc', stripe: '#ef4444' },
    { brand: 'PENNZOIL', sub: 'SYNTHETIC PRO', bg: '#1e1b08', fg: '#fde047', stripe: '#dc2626' },
  ];

  const pw = width / panels.length;
  for (let i = 0; i < panels.length; i++) {
    const p = panels[i];
    const x0 = i * pw;
    ctx.fillStyle = p.bg;
    ctx.fillRect(x0, 0, pw, height);

    // Top & bottom red/white FIA safety kerbing band
    ctx.fillStyle = i % 2 === 0 ? '#dc2626' : '#f1f5f9';
    ctx.fillRect(x0, 0, pw, 12);
    ctx.fillStyle = i % 2 === 0 ? '#f1f5f9' : '#dc2626';
    ctx.fillRect(x0, height - 10, pw, 10);

    // Diagonal racing accent slash
    ctx.fillStyle = p.stripe;
    ctx.beginPath();
    ctx.moveTo(x0 + 8, 12);
    ctx.lineTo(x0 + 26, 12);
    ctx.lineTo(x0 + 16, height - 10);
    ctx.lineTo(x0, height - 10);
    ctx.closePath();
    ctx.fill();

    // Panel divider seam
    ctx.fillStyle = '#020617';
    ctx.fillRect(x0, 0, 3, height);

    ctx.fillStyle = p.fg;
    ctx.font = '900 34px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(p.brand, x0 + pw * 0.54, 68);

    ctx.fillStyle = '#cbd5e1';
    ctx.font = 'bold 15px sans-serif';
    ctx.fillText(p.sub, x0 + pw * 0.54, 98);
  }

  tex.wrapU = Texture.WRAP_ADDRESSMODE;
  tex.wrapV = Texture.CLAMP_ADDRESSMODE;
  tex.uScale = uScale;
  tex.anisotropicFilteringLevel = maxAniso;
  tex.update(true);
  return tex;
}

/**
 * Illuminated pit garage interior back-wall graphics with bay numbers, checkered dado & sponsor badge.
 */
function createPitBoxWallTexture(
  scene: Scene,
  bayLabel: string,
  teamName: string,
  accentHex: string,
  maxAniso: number,
): DynamicTexture {
  const tex = new DynamicTexture(`pitWallTex_${bayLabel}`, { width: 512, height: 256 }, scene, true);
  const ctx = tex.getContext() as unknown as CanvasRenderingContext2D;

  // Bright clean motorsport garage wall
  ctx.fillStyle = '#cbd5e1';
  ctx.fillRect(0, 0, 512, 256);

  // Upper shadow & lower dark epoxy dado wainscoting
  ctx.fillStyle = '#1e293b';
  ctx.fillRect(0, 176, 512, 80);

  // Checkered racing trim stripe separating wall & dado
  const sq = 16;
  for (let x = 0; x < 512; x += sq) {
    ctx.fillStyle = (x / sq) % 2 === 0 ? '#0f172a' : '#f8fafc';
    ctx.fillRect(x, 162, sq, 14);
  }

  // Team color racing stripe
  ctx.fillStyle = accentHex;
  ctx.fillRect(0, 34, 512, 22);

  // Large Pit Box Number & Team Banner
  ctx.fillStyle = '#0f172a';
  ctx.font = '900 68px monospace';
  ctx.textAlign = 'left';
  ctx.fillText(bayLabel, 28, 128);

  ctx.fillStyle = accentHex;
  ctx.font = '900 32px sans-serif';
  ctx.textAlign = 'right';
  ctx.fillText(teamName, 484, 114);

  ctx.fillStyle = '#334155';
  ctx.font = 'bold 18px sans-serif';
  ctx.fillText('PIT STOP & TELEMETRIA', 484, 144);

  tex.anisotropicFilteringLevel = maxAniso;
  tex.update(true);
  return tex;
}

/**
 * Professional motorsport sponsor banners for trackside barriers and hoardings.
 */
function createSponsorBannerTexture(
  scene: Scene,
  name: string,
  brand: string,
  sub: string,
  mainColor: string,
  accentColor: string,
  bgColor = '#111827',
  maxAniso = 4,
): DynamicTexture {
  const tex = new DynamicTexture(name, { width: 512, height: 128 }, scene, true);
  const ctx = tex.getContext() as unknown as CanvasRenderingContext2D;

  ctx.fillStyle = bgColor;
  ctx.fillRect(0, 0, 512, 128);

  // Racing colored slash stripes
  ctx.fillStyle = accentColor;
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.lineTo(28, 0);
  ctx.lineTo(8, 128);
  ctx.lineTo(0, 128);
  ctx.closePath();
  ctx.fill();

  ctx.fillStyle = mainColor;
  ctx.beginPath();
  ctx.moveTo(24, 0);
  ctx.lineTo(44, 0);
  ctx.lineTo(24, 128);
  ctx.lineTo(4, 128);
  ctx.closePath();
  ctx.fill();

  ctx.fillStyle = mainColor;
  ctx.font = '900 48px sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(brand, 268, 68);

  ctx.fillStyle = '#94a3b8';
  ctx.font = 'bold 20px sans-serif';
  ctx.fillText(sub, 268, 104);

  tex.anisotropicFilteringLevel = maxAniso;
  tex.update(true);
  return tex;
}

/**
 * Active LED Timing & Speed Trap Screen for the Start Gantry.
 */
function createLedScreenTexture(scene: Scene, maxAniso: number): DynamicTexture {
  const tex = new DynamicTexture('gantryLedTex', { width: 512, height: 160 }, scene, true);
  const ctx = tex.getContext() as unknown as CanvasRenderingContext2D;

  // LED matrix dark background with micro dots
  ctx.fillStyle = '#070b14';
  ctx.fillRect(0, 0, 512, 160);

  ctx.fillStyle = 'rgba(15, 23, 42, 0.8)';
  for (let x = 4; x < 512; x += 8) {
    for (let y = 4; y < 160; y += 8) {
      ctx.fillRect(x, y, 4, 4);
    }
  }

  // Outer border
  ctx.strokeStyle = '#ef4444';
  ctx.lineWidth = 6;
  ctx.strokeRect(6, 6, 500, 148);

  // Glowing amber / cyan typography
  ctx.fillStyle = '#f59e0b';
  ctx.font = 'bold 36px monospace';
  ctx.textAlign = 'center';
  ctx.fillText('CIRCUITO GP · 3.7 KM', 256, 54);

  ctx.fillStyle = '#38bdf8';
  ctx.font = 'bold 28px monospace';
  ctx.fillText('1970 CHALLENGER R/T 426', 256, 96);

  ctx.fillStyle = '#22c55e';
  ctx.font = 'bold 22px monospace';
  ctx.fillText('SPEED TRAP: 242 KM/H · VOLTA 01', 256, 134);

  tex.anisotropicFilteringLevel = maxAniso;
  tex.update(true);
  return tex;
}

function createWaterTexture(scene: Scene, maxAniso: number): DynamicTexture {
  const size = 256;
  const tex = new DynamicTexture('waterTex', { width: size, height: size }, scene, true);
  const ctx = tex.getContext();
  ctx.fillStyle = '#144462';
  ctx.fillRect(0, 0, size, size);
  for (let i = 0; i < 1100; i++) {
    const x = Math.random() * size;
    const y = Math.random() * size;
    const w = 14 + Math.random() * 28;
    ctx.fillStyle = i % 3 === 0 ? 'rgba(110, 185, 220, 0.18)' : 'rgba(255, 192, 128, 0.14)';
    ctx.fillRect(x, y, w, 1.5);
  }
  tex.wrapU = Texture.WRAP_ADDRESSMODE;
  tex.wrapV = Texture.WRAP_ADDRESSMODE;
  tex.uScale = 18;
  tex.vScale = 14;
  tex.anisotropicFilteringLevel = maxAniso;
  tex.update(true);
  return tex;
}

function createSignTexture(
  scene: Scene,
  name: string,
  title: string,
  subtitle: string,
  bg = '#14532d',
  maxAniso = 4,
): DynamicTexture {
  const tex = new DynamicTexture(name, { width: 512, height: 160 }, scene, true);
  const ctx = tex.getContext() as unknown as CanvasRenderingContext2D;
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, 512, 160);
  ctx.strokeStyle = '#e2e8f0';
  ctx.lineWidth = 8;
  ctx.strokeRect(10, 10, 492, 140);
  ctx.fillStyle = '#f8fafc';
  ctx.font = 'bold 44px sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(title, 256, 76);
  ctx.fillStyle = '#fcd34d';
  ctx.font = 'bold 26px sans-serif';
  ctx.fillText(subtitle, 256, 122);
  tex.anisotropicFilteringLevel = maxAniso;
  tex.update(true);
  return tex;
}

function createCheckeredLineTexture(scene: Scene, maxAniso: number): DynamicTexture {
  const tex = new DynamicTexture('checkerTex', { width: 512, height: 128 }, scene, true);
  const ctx = tex.getContext();
  const cols = 16;
  const rows = 4;
  const cw = 512 / cols;
  const ch = 128 / rows;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      ctx.fillStyle = (r + c) % 2 === 0 ? '#f1f5f9' : '#111827';
      ctx.fillRect(c * cw, r * ch, cw, ch);
    }
  }
  tex.anisotropicFilteringLevel = maxAniso;
  tex.update(true);
  return tex;
}

function createChevronTexture(scene: Scene, maxAniso: number): DynamicTexture {
  const tex = new DynamicTexture('chevronTex', { width: 256, height: 192 }, scene, true);
  const ctx = tex.getContext();
  ctx.fillStyle = '#eab308';
  ctx.fillRect(0, 0, 256, 192);
  ctx.strokeStyle = '#111827';
  ctx.lineWidth = 10;
  ctx.strokeRect(5, 5, 246, 182);

  ctx.fillStyle = '#111827';
  for (const ox of [52, 138]) {
    ctx.beginPath();
    ctx.moveTo(ox, 28);
    ctx.lineTo(ox + 44, 28);
    ctx.lineTo(ox + 82, 96);
    ctx.lineTo(ox + 44, 164);
    ctx.lineTo(ox, 164);
    ctx.lineTo(ox + 38, 96);
    ctx.closePath();
    ctx.fill();
  }
  tex.anisotropicFilteringLevel = maxAniso;
  tex.update(true);
  return tex;
}

function createDistanceBoardTexture(scene: Scene, label: string, maxAniso: number): DynamicTexture {
  const tex = new DynamicTexture(`distTex_${label}`, { width: 160, height: 220 }, scene, true);
  const ctx = tex.getContext() as unknown as CanvasRenderingContext2D;
  ctx.fillStyle = '#f8fafc';
  ctx.fillRect(0, 0, 160, 220);
  ctx.strokeStyle = '#b91c1c';
  ctx.lineWidth = 12;
  ctx.strokeRect(6, 6, 148, 208);
  ctx.fillStyle = '#b91c1c';
  ctx.fillRect(16, 168, 128, 14);
  ctx.fillStyle = '#0f172a';
  ctx.font = 'bold 64px sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(label, 80, 108);
  ctx.font = 'bold 26px sans-serif';
  ctx.fillText('METROS', 80, 145);
  tex.anisotropicFilteringLevel = maxAniso;
  tex.update(true);
  return tex;
}

function composeThinBuffer(
  transforms: Array<{ pos: Vector3; yaw?: number; scale?: Vector3; color?: [number, number, number] }>,
): { matrices: Float32Array; colors: Float32Array | null } {
  const n = transforms.length;
  const matrices = new Float32Array(n * 16);
  const hasColors = n > 0 && Boolean(transforms[0].color);
  const colors = hasColors ? new Float32Array(n * 4) : null;
  const q = new Quaternion();
  const s = new Vector3(1, 1, 1);
  const m = new Matrix();

  for (let i = 0; i < n; i++) {
    const t = transforms[i];
    Quaternion.RotationYawPitchRollToRef(t.yaw ?? 0, 0, 0, q);
    if (t.scale) {
      s.copyFrom(t.scale);
    } else {
      s.set(1, 1, 1);
    }
    Matrix.ComposeToRef(s, q, t.pos, m);
    m.copyToArray(matrices, i * 16);
    if (colors && t.color) {
      colors[i * 4] = t.color[0];
      colors[i * 4 + 1] = t.color[1];
      colors[i * 4 + 2] = t.color[2];
      colors[i * 4 + 3] = 1;
    }
  }
  return { matrices, colors };
}

function applyThinInstances(
  mesh: Mesh,
  transforms: Array<{ pos: Vector3; yaw?: number; scale?: Vector3; color?: [number, number, number] }>,
  alwaysActive = false,
) {
  if (transforms.length === 0) {
    mesh.isVisible = false;
    return;
  }
  const { matrices, colors } = composeThinBuffer(transforms);
  mesh.thinInstanceSetBuffer('matrix', matrices, 16, true);
  if (colors) {
    mesh.thinInstanceSetBuffer('color', colors, 4, true);
  }
  mesh.thinInstanceRefreshBoundingInfo(false);
  mesh.alwaysSelectAsActiveMesh = alwaysActive;
}

function loadThinInstancedGlb(
  scene: Scene,
  parent: TransformNode,
  fileName: string,
  selectTransforms: (
    meshName: string,
  ) => Array<{ pos: Vector3; yaw?: number; scale?: Vector3; color?: [number, number, number] }> | null,
  options?: { receiveShadows?: boolean; alwaysActive?: boolean },
) {
  const receiveShadows = options?.receiveShadows ?? true;
  const alwaysActive = options?.alwaysActive ?? false;
  SceneLoader.ImportMeshAsync('', '/assets/models/', fileName, scene)
    .then((result) => {
      for (const m of result.meshes) {
        if (!(m instanceof Mesh) || m.getTotalVertices() === 0) continue;
        const transforms = selectTransforms(m.name);
        if (!transforms) continue;
        m.computeWorldMatrix(true);
        m.bakeTransformIntoVertices(m.computeWorldMatrix(true));
        m.parent = parent;
        m.position.set(0, 0, 0);
        m.rotationQuaternion = null;
        m.rotation.set(0, 0, 0);
        m.scaling.set(1, 1, 1);
        m.receiveShadows = receiveShadows;
        if (m.material && 'maxSimultaneousLights' in m.material) {
          (m.material as { maxSimultaneousLights: number }).maxSimultaneousLights = 4;
        }
        applyThinInstances(m, transforms, alwaysActive);
      }
    })
    .catch((err) => {
      console.error(`Failed to load ${fileName} from Blender:`, err);
    });
}

function createStaticBoxBody(
  scene: Scene,
  parent: TransformNode,
  name: string,
  x: number,
  y: number,
  z: number,
  width: number,
  height: number,
  depth: number,
  yaw = 0,
): PhysicsBody {
  const node = new TransformNode(name, scene);
  node.parent = parent;
  node.position.set(x, y, z);
  node.rotationQuaternion = Quaternion.RotationYawPitchRoll(yaw, 0, 0);
  const body = new PhysicsBody(node, PhysicsMotionType.STATIC, false, scene);
  const shape = new PhysicsShapeBox(
    Vector3.Zero(),
    Quaternion.Identity(),
    new Vector3(width, height, depth),
    scene,
  );
  shape.material = { restitution: 0.22, friction: 0.14 };
  body.shape = shape;
  return body;
}

function createStaticCylinderBody(
  scene: Scene,
  parent: TransformNode,
  name: string,
  x: number,
  y: number,
  z: number,
  radius: number,
  height: number,
): PhysicsBody {
  const node = new TransformNode(name, scene);
  node.parent = parent;
  node.position.set(x, y, z);
  node.rotationQuaternion = Quaternion.Identity();
  const body = new PhysicsBody(node, PhysicsMotionType.STATIC, false, scene);
  const shape = new PhysicsShapeCylinder(
    new Vector3(0, -height * 0.5, 0),
    new Vector3(0, height * 0.5, 0),
    radius,
    scene,
  );
  shape.material = { restitution: 0.25, friction: 0.14 };
  body.shape = shape;
  return body;
}

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  const c = new Color3();
  const a = s * Math.min(l, 1 - l);
  const f = (n: number) => {
    const k = (n + h * 12) % 12;
    return l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));
  };
  c.set(f(0), f(8), f(4));
  return [c.r, c.g, c.b];
}

export function buildDrivingWorld(
  scene: Scene,
  maxAniso: number,
  isMobile: boolean,
  isSoftwareGl: boolean,
): WorldBuildResult {
  const worldRoot = new TransformNode('DrivingWorld', scene);
  const colliderRoot = new TransformNode('StaticColliders', scene);
  const shadowCasters: Mesh[] = [];
  let colliderCount = 0;

  const addBoxCol = (
    name: string,
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    yaw = 0,
  ) => {
    createStaticBoxBody(scene, colliderRoot, name, x, y, z, w, h, d, yaw);
    colliderCount++;
  };

  const addCylCol = (name: string, x: number, y: number, z: number, radius: number, height: number) => {
    createStaticCylinderBody(scene, colliderRoot, name, x, y, z, radius, height);
    colliderCount++;
  };

  // 1. Real-Time GLSL Sunset-to-Twilight Sky Dome with Rayleigh/Mie Scattering, God Rays & Volumetric Clouds
  const skyDome = MeshBuilder.CreateSphere(
    'skyDome',
    { diameter: 2800, segments: 36, sideOrientation: Mesh.BACKSIDE },
    scene,
  );
  skyDome.parent = worldRoot;
  skyDome.position.set(165, 0, 45);
  skyDome.infiniteDistance = true;
  const skyMat = createSunsetSkyMaterial(
    scene,
    scene.fogColor.clone(),
    !isMobile && !isSoftwareGl,
  );
  skyDome.material = skyMat;
  skyDome.isPickable = false;

  // Dense road centerline lookup for terrain recessing & off-road placement
  const roadSamples = getSpacedCurvePoints(700);
  const distToRoadFast = (px: number, pz: number): number => {
    let minSq = Infinity;
    for (let s = 0; s < roadSamples.length; s++) {
      const rp = roadSamples[s];
      const dx = px - rp.x;
      if (dx > 44 || dx < -44) continue;
      const dz = pz - rp.z;
      if (dz > 44 || dz < -44) continue;
      const dSq = dx * dx + dz * dz;
      if (dSq < minSq) minSq = dSq;
    }
    return Math.sqrt(minSq);
  };

  // Unified terrain surface height helper matching terrainMesh vertices for grounded prop placement
  const terrainSurfaceHeightAt = (px: number, pz: number): number => {
    let y = terrainBedHeightAt(px, pz);
    const dRoad = distToRoadFast(px, pz);
    if (!isBridgeCorridor(px, pz) && dRoad < 15.0) {
      const roadH = groundHeightAt(px, pz);
      const roadBlend = Math.min(1, Math.max(0, (15.0 - dRoad) / 8.0));
      y = y * (1 - roadBlend) + roadH * roadBlend;
    }
    return y;
  };

  // 2. Vast Multi-Biome Terrain (1260m x 1360m) with Micro-Detail PBR & Forest Floor Shading
  const terrainW = 1260;
  const terrainD = 1360;
  const segX = isMobile ? 168 : 220;
  const segZ = isMobile ? 168 : 220;
  const terrainMesh = new Mesh('terrainMesh', scene);
  terrainMesh.parent = worldRoot;

  const tPositions: number[] = [];
  const tUvs: number[] = [];
  const tColors: number[] = [];
  const tIndices: number[] = [];

  const cSand = new Color3(0.74, 0.59, 0.42);
  const cGrassA = new Color3(0.22, 0.30, 0.18);
  const cGrassB = new Color3(0.36, 0.37, 0.21);
  const cForestFloor = new Color3(0.14, 0.18, 0.11);
  const cCanyon = new Color3(0.46, 0.44, 0.36);
  const cVergeDust = new Color3(0.49, 0.41, 0.31);
  const cShoulderGravel = new Color3(0.38, 0.33, 0.27);
  const cTmp = new Color3();

  for (let iz = 0; iz <= segZ; iz++) {
    const vz = iz / segZ;
    const z = 45 + (vz - 0.5) * terrainD;
    for (let ix = 0; ix <= segX; ix++) {
      const ux = ix / segX;
      const x = 165 + (ux - 0.5) * terrainW;

      let y = terrainBedHeightAt(x, z);
      const dRoad = distToRoadFast(x, z);
      if (!isBridgeCorridor(x, z) && dRoad < 15.0) {
        const roadH = groundHeightAt(x, z);
        const roadBlend = Math.min(1, Math.max(0, (15.0 - dRoad) / 8.0));
        y = y * (1 - roadBlend) + roadH * roadBlend;
        if (dRoad < 11.2) {
          y -= 0.085 * Math.min(1, (11.2 - dRoad) / 3.2);
        }
      }

      tPositions.push(x, y, z);
      tUvs.push(ux, vz);

      const meadowBlend = 0.5 + 0.5 * Math.sin(x * 0.032) * Math.cos(z * 0.032);
      Color3.LerpToRef(cGrassA, cGrassB, meadowBlend, cTmp);
      // Pine-grove humus darkening beneath wooded patches
      const groveFactor = fbm3(x * 0.0085 + 1.2, 0.5, z * 0.0085 - 2.1, 2);
      if (groveFactor > 0.44 && y > WATER_LEVEL + 0.8) {
        Color3.LerpToRef(cTmp, cForestFloor, Math.min(0.65, (groveFactor - 0.44) * 2.2), cTmp);
      }

      if (y < WATER_LEVEL + 1.0) {
        const sandBlend = Math.min(1, Math.max(0, (WATER_LEVEL + 1.0 - y) / 1.4));
        Color3.LerpToRef(cTmp, cSand, sandBlend, cTmp);
      } else if (y > 2.4) {
        const canyonBlend = Math.min(1, (y - 2.4) / 5.2);
        Color3.LerpToRef(cTmp, cCanyon, canyonBlend, cTmp);
      }

      if (!isBridgeCorridor(x, z) && dRoad < 32.0) {
        const vergeFactor = 1 - Math.min(1, Math.max(0, (dRoad - 10.5) / 21.5));
        Color3.LerpToRef(cTmp, cVergeDust, vergeFactor * 0.82, cTmp);
        if (dRoad < 13.5) {
          const shoulderFactor = 1 - Math.min(1, Math.max(0, (dRoad - 7.5) / 6.0));
          Color3.LerpToRef(cTmp, cShoulderGravel, shoulderFactor * 0.76, cTmp);
        }
      }
      tColors.push(cTmp.r, cTmp.g, cTmp.b, 1);
    }
  }

  const rowStride = segX + 1;
  for (let iz = 0; iz < segZ; iz++) {
    for (let ix = 0; ix < segX; ix++) {
      const a = iz * rowStride + ix;
      const b = a + 1;
      const c = a + rowStride;
      const d = c + 1;
      tIndices.push(a, b, c, b, d, c);
    }
  }

  const tNormals: number[] = [];
  VertexData.ComputeNormals(tPositions, tIndices, tNormals, { useRightHandedSystem: false });
  const tVd = new VertexData();
  tVd.positions = tPositions;
  tVd.normals = tNormals;
  tVd.uvs = tUvs;
  tVd.colors = tColors;
  tVd.indices = tIndices;
  tVd.applyToMesh(terrainMesh, false);

  const terrainMat = new PBRMaterial('terrainMat', scene);
  terrainMat.albedoTexture = createTerrainTexture(scene, maxAniso);
  terrainMat.bumpTexture = createTerrainBumpTexture(scene, maxAniso);
  if (terrainMat.bumpTexture) terrainMat.bumpTexture.level = 1.05;
  terrainMat.detailMap.texture = createMicroDetailTexture(scene, maxAniso, 'terrainDetailTex', 210, 210, 'earth');
  terrainMat.detailMap.isEnabled = true;
  terrainMat.detailMap.diffuseBlendLevel = 0.28;
  terrainMat.detailMap.bumpLevel = 0.56;
  terrainMat.detailMap.roughnessBlendLevel = 0.22;
  terrainMat.roughness = 0.88;
  terrainMat.metallic = 0.02;
  terrainMat.environmentIntensity = 0.95;
  terrainMat.maxSimultaneousLights = 4;
  terrainMesh.material = terrainMat;
  terrainMesh.receiveShadows = true;

  // 2b. Low-Poly Cordillera Mountain Ranges generated via Blender CLI (Snow Peaks + Sage Ridges + Ochre Foothills)
  const distToRoadExact = (px: number, pz: number): number => {
    let minSq = Infinity;
    for (let s = 0; s < roadSamples.length; s++) {
      const rp = roadSamples[s];
      const dx = px - rp.x;
      const dz = pz - rp.z;
      const dSq = dx * dx + dz * dz;
      if (dSq < minSq) minSq = dSq;
    }
    return Math.sqrt(minSq);
  };

  const mountainInstances: Array<{ pos: Vector3; yaw: number; scale: Vector3; color: [number, number, number] }> = [];
  const sunAzimuth = Math.atan2(SUN_DIR.z, SUN_DIR.x);
  const mountainCount = 98;
  for (let i = 0; i < mountainCount; i++) {
    const tier = i < 42 ? 0 : i < 72 ? 1 : 2;
    const tierIdx = tier === 0 ? i : tier === 1 ? i - 42 : i - 72;
    const tierTotal = tier === 0 ? 42 : tier === 1 ? 30 : mountainCount - 72;
    const ang = (tierIdx / tierTotal) * Math.PI * 2 + tier * 0.095;

    const wScale =
      tier === 0
        ? 0.92 + (i % 4) * 0.09
        : tier === 1
          ? 1.18 + (i % 4) * 0.11
          : 1.48 + (i % 3) * 0.18;
    const hScale =
      tier === 0
        ? 0.68 + ((i * 7) % 5) * 0.08
        : tier === 1
          ? 0.90 + ((i * 7) % 5) * 0.10
          : 1.12 + ((i * 5) % 4) * 0.13;
    let radX = (tier === 0 ? 755 : tier === 1 ? 925 : 1170) + (i % 3) * 28;
    let radZ = (tier === 0 ? 775 : tier === 1 ? 945 : 1195) + (i % 3) * 28;
    let mx = 165 + Math.cos(ang) * radX;
    let mz = 45 + Math.sin(ang) * radZ;

    const minClearance = 210 * wScale + 36;
    let guard = 0;
    while (distToRoadExact(mx, mz) < minClearance && guard < 12) {
      radX += 36;
      radZ += 36;
      mx = 165 + Math.cos(ang) * radX;
      mz = 45 + Math.sin(ang) * radZ;
      guard++;
    }

    const sunFacing = 0.5 - 0.5 * Math.cos(ang - sunAzimuth);
    const color: [number, number, number] =
      tier === 2
        ? [0.78 + sunFacing * 0.22, 0.80 + sunFacing * 0.14, 0.98 - sunFacing * 0.03]
        : tier === 1
          ? [0.84 + sunFacing * 0.18, 0.85 + sunFacing * 0.10, 0.94 - sunFacing * 0.03]
          : [0.92 + sunFacing * 0.10, 0.90 + sunFacing * 0.08, 0.86 - sunFacing * 0.02];

    mountainInstances.push({
      pos: new Vector3(mx, -4, mz),
      yaw: ang + Math.PI * 0.5 + ((i % 5) - 2) * 0.12,
      scale: new Vector3(wScale, hScale, wScale * 0.90),
      color,
    });
  }
  loadThinInstancedGlb(scene, worldRoot, 'mountain_range.glb', () => mountainInstances, {
    receiveShadows: false,
    alwaysActive: true,
  });

  // 2c. Layered Blue-Gold Valley Atmospheric Mist Rings nestled between mountain tiers
  const hazeLayerSpecs = [
    { name: 'valleyHazeNear', radius: 668, height: 118, y: 24, alpha: 0.24, warmBias: 0.12, phase: 0.3 },
    { name: 'valleyHazeMid', radius: 838, height: 152, y: 34, alpha: 0.32, warmBias: 0.26, phase: 1.9 },
    { name: 'valleyHazeFar', radius: 1048, height: 188, y: 46, alpha: 0.38, warmBias: 0.40, phase: 3.7 },
  ];
  const hazeMats: ShaderMaterial[] = [];
  for (const spec of hazeLayerSpecs) {
    const hazeMat = createValleyHazeMaterial(
      scene,
      `${spec.name}Mat`,
      spec.alpha,
      spec.warmBias,
      spec.phase,
    );
    const hazeRing = MeshBuilder.CreateCylinder(
      spec.name,
      {
        diameter: spec.radius * 2,
        height: spec.height,
        tessellation: isMobile ? 48 : 72,
        cap: Mesh.NO_CAP,
        sideOrientation: Mesh.DOUBLESIDE,
      },
      scene,
    );
    hazeRing.parent = worldRoot;
    hazeRing.position.set(165, spec.y, 45);
    hazeRing.material = hazeMat;
    hazeRing.isPickable = false;
    hazeMats.push(hazeMat);
  }

  // 3. Coastal Water Bay Surface with Animated Wave Ripple Normal Map
  const waterTex = createWaterTexture(scene, maxAniso);
  const waterBumpTex = createWaterBumpTexture(scene, maxAniso);
  const waterMesh = MeshBuilder.CreateGround('waterMesh', { width: 380, height: 225, subdivisions: 2 }, scene);
  waterMesh.parent = worldRoot;
  waterMesh.position.set(520, WATER_LEVEL, -140);
  const waterMat = new PBRMaterial('waterMat', scene);
  waterMat.albedoTexture = waterTex;
  waterMat.bumpTexture = waterBumpTex;
  waterMat.bumpTexture.level = 0.64;
  waterMat.albedoColor = Color3.FromHexString('#257298');
  waterMat.roughness = 0.08;
  waterMat.metallic = 0.74;
  waterMat.environmentIntensity = 1.9;
  waterMesh.material = waterMat;
  waterMesh.receiveShadows = true;

  // 4. Paved Pit Plaza Pad on the Garage Side (x = -33 to -9, never crossing under east track/gravel)
  const plaza = MeshBuilder.CreateGround('plazaPad', { width: 24, height: 72, subdivisions: 1 }, scene);
  plaza.parent = worldRoot;
  plaza.position.set(-21, 0.025, 2);
  const plazaMat = new PBRMaterial('plazaMat', scene);
  plazaMat.albedoTexture = createPlazaTexture(scene, maxAniso);
  plazaMat.roughness = 0.86;
  plazaMat.metallic = 0.0;
  plazaMat.specularIntensity = 0.25;
  plazaMat.environmentIntensity = 0.62;
  plazaMat.maxSimultaneousLights = 4;
  plazaMat.zOffset = -1;
  plaza.material = plazaMat;
  plaza.receiveShadows = true;

  // 5. High-Resolution ~3.7 km Asphalt Highway Ribbon + 3D Ribbed Curbs + Gravel Shoulders
  const segments = isMobile ? 700 : 840;
  const pts = getSpacedCurvePoints(segments);
  const totalLen = getCircuitLength();

  const curbRedInstances: Array<{ pos: Vector3; yaw: number }> = [];
  const curbWhiteInstances: Array<{ pos: Vector3; yaw: number }> = [];

  const roadPositions: number[] = [];
  const roadUvs: number[] = [];
  const roadIndices: number[] = [];

  const curbPositions: number[] = [];
  const curbUvs: number[] = [];
  const curbIndices: number[] = [];

  const gravelPositions: number[] = [];
  const gravelUvs: number[] = [];
  const gravelIndices: number[] = [];

  const vergePositions: number[] = [];
  const vergeUvs: number[] = [];
  const vergeIndices: number[] = [];

  const halfW = ROAD_WIDTH * 0.5;
  const curbW = 1.08;
  const gravelW = 2.2;
  const vergeW = 3.4;
  let accumDist = 0;

  for (let i = 0; i <= segments; i++) {
    const curr = pts[i % segments];
    const prev = pts[(i - 1 + segments) % segments];
    const next = pts[(i + 1) % segments];
    if (i > 0) accumDist += Math.hypot(curr.x - prev.x, curr.z - prev.z);

    const tx = next.x - prev.x;
    const tz = next.z - prev.z;
    const tlen = Math.max(1e-5, Math.hypot(tx, tz));
    const tanX = tx / tlen;
    const tanZ = tz / tlen;
    const rxDir = -tanZ;
    const rzDir = tanX;

    const lx = curr.x - rxDir * halfW;
    const lz = curr.z - rzDir * halfW;
    const rx = curr.x + rxDir * halfW;
    const rz = curr.z + rzDir * halfW;

    const ly = groundHeightAt(lx, lz) + 0.035;
    const ry = groundHeightAt(rx, rz) + 0.035;

    roadPositions.push(lx, ly, lz, rx, ry, rz);
    const vCoord = (accumDist / totalLen) * 260;
    roadUvs.push(0, vCoord, 1, vCoord);

    // Dynamic Corner Kerb: Pronounced sawtooth rumblestrip on corners & pit straight, flush verge elsewhere
    const wpIdx = Math.round((i / segments) * (TRACK_WAYPOINTS.length - 1)) % TRACK_WAYPOINTS.length;
    const curvature = TRACK_WAYPOINTS[wpIdx].curvature;
    const isApex = curvature > 0.0014 || (curr.z > -32 && curr.z < 65);
    const apexScale = isApex ? Math.min(1.0, Math.max(0.45, (curvature - 0.0011) * 560)) : 0.08;

    const mlx = curr.x - rxDir * (halfW + 0.60);
    const mlz = curr.z - rzDir * (halfW + 0.60);
    const olx = curr.x - rxDir * (halfW + curbW);
    const olz = curr.z - rzDir * (halfW + curbW);

    if (isApex) {
      const trackYaw = Math.atan2(tanX, tanZ);
      const leftY = groundHeightAt(mlx, mlz) + 0.015;
      const rightY = groundHeightAt(curr.x + rxDir * (halfW + 0.60), curr.z + rzDir * (halfW + 0.60)) + 0.015;
      if (i % 2 === 0) {
        curbRedInstances.push({ pos: new Vector3(mlx, leftY, mlz), yaw: trackYaw });
        curbRedInstances.push({ pos: new Vector3(curr.x + rxDir * (halfW + 0.60), rightY, curr.z + rzDir * (halfW + 0.60)), yaw: trackYaw });
      } else {
        curbWhiteInstances.push({ pos: new Vector3(mlx, leftY, mlz), yaw: trackYaw });
        curbWhiteInstances.push({ pos: new Vector3(curr.x + rxDir * (halfW + 0.60), rightY, curr.z + rzDir * (halfW + 0.60)), yaw: trackYaw });
      }
    }

    const mrx = curr.x + rxDir * (halfW + 0.54);
    const mrz = curr.z + rzDir * (halfW + 0.54);
    const orx = curr.x + rxDir * (halfW + curbW);
    const orz = curr.z + rzDir * (halfW + curbW);

    // 6 vertices for left + right curbs per step
    curbPositions.push(
      // Left curb: Inner (0), Ridge (1), Outer (2)
      lx, ly + 0.008, lz,
      mlx, groundHeightAt(mlx, mlz) + 0.024 + 0.088 * apexScale, mlz,
      olx, groundHeightAt(olx, olz) + 0.014 + 0.036 * apexScale, olz,
      // Right curb: Inner (3), Ridge (4), Outer (5)
      rx, ry + 0.008, rz,
      mrx, groundHeightAt(mrx, mrz) + 0.024 + 0.088 * apexScale, mrz,
      orx, groundHeightAt(orx, orz) + 0.014 + 0.036 * apexScale, orz,
    );
    curbUvs.push(
      0, vCoord, 0.5, vCoord, 1, vCoord,
      0, vCoord, 0.5, vCoord, 1, vCoord,
    );

    // Gravel Runoff Trap strip outside the curbs
    const glx = curr.x - rxDir * (halfW + curbW + gravelW);
    const glz = curr.z - rzDir * (halfW + curbW + gravelW);
    const grx = curr.x + rxDir * (halfW + curbW + gravelW);
    const grz = curr.z + rzDir * (halfW + curbW + gravelW);

    gravelPositions.push(
      olx, groundHeightAt(olx, olz) + 0.015, olz,
      glx, groundHeightAt(glx, glz) + 0.008, glz,
      orx, groundHeightAt(orx, orz) + 0.015, orz,
      grx, groundHeightAt(grx, grz) + 0.008, grz,
    );
    const gCoord = (accumDist / totalLen) * 120;
    gravelUvs.push(0, gCoord, 1, gCoord, 0, gCoord, 1, gCoord);

    // Soft Roadside Verge Ribbon (seamlessly blends gravel shoulder into surrounding terrain)
    const vlx = curr.x - rxDir * (halfW + curbW + gravelW + vergeW);
    const vlz = curr.z - rzDir * (halfW + curbW + gravelW + vergeW);
    const vrx = curr.x + rxDir * (halfW + curbW + gravelW + vergeW);
    const vrz = curr.z + rzDir * (halfW + curbW + gravelW + vergeW);

    vergePositions.push(
      glx, groundHeightAt(glx, glz) + 0.007, glz,
      vlx, terrainBedHeightAt(vlx, vlz) + 0.002, vlz,
      grx, groundHeightAt(grx, grz) + 0.007, grz,
      vrx, terrainBedHeightAt(vrx, vrz) + 0.002, vrz,
    );
    const vVergeCoord = (accumDist / totalLen) * 90;
    vergeUvs.push(0, vVergeCoord, 1, vVergeCoord, 0, vVergeCoord, 1, vVergeCoord);

    if (i < segments) {
      // Road Indices
      const b = i * 2;
      roadIndices.push(b, b + 2, b + 1, b + 1, b + 2, b + 3);

      // 3D Curb Indices (2 quad strips per side)
      const cb = i * 6;
      // Left curb: inner to ridge, ridge to outer
      curbIndices.push(
        cb, cb + 6, cb + 1, cb + 1, cb + 6, cb + 7,
        cb + 1, cb + 7, cb + 2, cb + 2, cb + 7, cb + 8,
      );
      // Right curb: inner to ridge, ridge to outer
      curbIndices.push(
        cb + 3, cb + 9, cb + 4, cb + 4, cb + 9, cb + 10,
        cb + 4, cb + 10, cb + 5, cb + 5, cb + 10, cb + 11,
      );

      // Gravel Indices
      const gb = i * 4;
      gravelIndices.push(
        gb, gb + 4, gb + 1, gb + 1, gb + 4, gb + 5,
        gb + 2, gb + 6, gb + 3, gb + 3, gb + 6, gb + 7,
      );

      // Verge Indices
      const vb = i * 4;
      vergeIndices.push(
        vb, vb + 4, vb + 1, vb + 1, vb + 4, vb + 5,
        vb + 2, vb + 6, vb + 3, vb + 3, vb + 6, vb + 7,
      );
    }
  }

  // Road mesh & material
  const roadMesh = new Mesh('roadRibbon', scene);
  roadMesh.parent = worldRoot;
  const roadNormals: number[] = [];
  VertexData.ComputeNormals(roadPositions, roadIndices, roadNormals, { useRightHandedSystem: false });
  const roadVd = new VertexData();
  roadVd.positions = roadPositions;
  roadVd.normals = roadNormals;
  roadVd.uvs = roadUvs;
  roadVd.indices = roadIndices;
  roadVd.applyToMesh(roadMesh, false);

  const asphaltMaps = createAsphaltPbrMaps(scene, maxAniso, isMobile || isSoftwareGl);
  const roadDetailTex = createMicroDetailTexture(scene, maxAniso, 'roadDetailTex', 14, 16, 'rock');
  const roadMat = new PBRMaterial('roadMat', scene);
  roadMat.albedoTexture = asphaltMaps.albedo;
  roadMat.bumpTexture = asphaltMaps.bump;
  roadMat.bumpTexture.level = 0.68;
  roadMat.detailMap.texture = roadDetailTex;
  roadMat.detailMap.isEnabled = true;
  roadMat.detailMap.diffuseBlendLevel = 0.24;
  roadMat.detailMap.bumpLevel = 0.44;
  roadMat.detailMap.roughnessBlendLevel = 0.14;
  roadMat.metallicTexture = asphaltMaps.metallicRoughness;
  roadMat.useRoughnessFromMetallicTextureAlpha = false;
  roadMat.useRoughnessFromMetallicTextureGreen = true;
  roadMat.useMetallnessFromMetallicTextureBlue = true;
  roadMat.useAmbientOcclusionFromMetallicTextureRed = true;
  roadMat.ambientTextureStrength = 0.54;
  roadMat.roughness = 1.0;
  roadMat.metallic = 1.0;
  roadMat.environmentIntensity = 0.56;
  roadMat.specularIntensity = 0.28;
  roadMat.enableSpecularAntiAliasing = true;
  roadMat.clearCoat.isEnabled = false;
  roadMat.maxSimultaneousLights = 4;
  roadMat.backFaceCulling = false;
  roadMat.zOffset = -2;
  roadMesh.material = roadMat;
  roadMesh.receiveShadows = true;

  // 5b. Dynamic Braking Zones, Cornering Apex & Launch Burnout Skid Marks
  const skidPositions: number[] = [];
  const skidUvs: number[] = [];
  const skidColors: number[] = [];
  const skidIndices: number[] = [];

  const emitSkidStrip = (
    sampleFilter: (idx: number, pt: { x: number; z: number }) => { active: boolean; latOffset: number; alpha: number },
    stripWidth: number,
  ) => {
    let stripActive = false;
    let stripAccum = 0;
    let prevPt: { x: number; z: number } | null = null;

    for (let i = 0; i <= segments; i++) {
      const idx = i % segments;
      const curr = pts[idx];
      const prev = pts[(idx - 1 + segments) % segments];
      const next = pts[(idx + 1) % segments];

      const info = sampleFilter(idx, curr);
      if (!info.active || info.alpha <= 0.02) {
        stripActive = false;
        prevPt = null;
        continue;
      }

      if (prevPt) {
        stripAccum += Math.hypot(curr.x - prevPt.x, curr.z - prevPt.z);
      }
      prevPt = curr;

      const tx = next.x - prev.x;
      const tz = next.z - prev.z;
      const tlen = Math.max(1e-5, Math.hypot(tx, tz));
      const rxDir = -tz / tlen;
      const rzDir = tx / tlen;

      const cx = curr.x + rxDir * info.latOffset;
      const cz = curr.z + rzDir * info.latOffset;
      const halfSkid = stripWidth * 0.5;
      const slx = cx - rxDir * halfSkid;
      const slz = cz - rzDir * halfSkid;
      const srx = cx + rxDir * halfSkid;
      const srz = cz + rzDir * halfSkid;

      const sly = groundHeightAt(slx, slz) + 0.041;
      const sry = groundHeightAt(srx, srz) + 0.041;

      const baseVert = skidPositions.length / 3;
      skidPositions.push(slx, sly, slz, srx, sry, srz);
      const vSkid = stripAccum * 0.25;
      skidUvs.push(0, vSkid, 1, vSkid);
      skidColors.push(0.05, 0.05, 0.06, info.alpha, 0.05, 0.05, 0.06, info.alpha);

      if (stripActive) {
        const b = baseVert - 2;
        skidIndices.push(b, b + 2, b + 1, b + 1, b + 2, b + 3);
      }
      stripActive = true;
    }
  };

  // Precompute smoothed signed curvature & braking intensity around the circuit
  const cornerIntensities = new Float32Array(segments);
  const cornerOffsets = new Float32Array(segments);
  for (let i = 0; i < segments; i++) {
    const pBack = pts[(i - 3 + segments) % segments];
    const pCurr = pts[i];
    const pFwd = pts[(i + 3) % segments];
    const pBrk = pts[(i + 7) % segments];
    const pBrk2 = pts[(i + 12) % segments];

    const v1x = pCurr.x - pBack.x;
    const v1z = pCurr.z - pBack.z;
    const v2x = pFwd.x - pCurr.x;
    const v2z = pFwd.z - pCurr.z;
    const l1 = Math.max(1e-5, Math.hypot(v1x, v1z));
    const l2 = Math.max(1e-5, Math.hypot(v2x, v2z));
    const crossLocal = (v1x / l1) * (v2z / l2) - (v1z / l1) * (v2x / l2);

    const vb1x = pBrk.x - pCurr.x;
    const vb1z = pBrk.z - pCurr.z;
    const vb2x = pBrk2.x - pBrk.x;
    const vb2z = pBrk2.z - pBrk.z;
    const lb1 = Math.max(1e-5, Math.hypot(vb1x, vb1z));
    const lb2 = Math.max(1e-5, Math.hypot(vb2x, vb2z));
    const crossAhead = (vb1x / lb1) * (vb2z / lb2) - (vb1z / lb1) * (vb2x / lb2);

    const wpIdx = Math.round((i / segments) * (TRACK_WAYPOINTS.length - 1)) % TRACK_WAYPOINTS.length;
    const curv = TRACK_WAYPOINTS[wpIdx].curvature;
    const wpAhead = Math.round(((i + 7) / segments) * (TRACK_WAYPOINTS.length - 1)) % TRACK_WAYPOINTS.length;
    const curvAhead = TRACK_WAYPOINTS[wpAhead].curvature;

    const peak = Math.max(curv, curvAhead * 0.92);
    if (peak > 0.0017) {
      const norm = Math.min(1, (peak - 0.0017) / 0.0042);
      cornerIntensities[i] = norm;
      const turnDir = Math.abs(crossLocal) > Math.abs(crossAhead) ? crossLocal : crossAhead;
      // Shift racing skid line toward the inside apex/braking entry
      cornerOffsets[i] = Math.sign(turnDir) * (1.8 + norm * 2.1);
    }
  }

  // Smooth corner intensities over +/- 3 steps for soft entry/exit fade
  const smoothedIntensity = new Float32Array(segments);
  const smoothedOffset = new Float32Array(segments);
  for (let i = 0; i < segments; i++) {
    let sum = 0;
    let offSum = 0;
    for (let k = -3; k <= 3; k++) {
      const idx = (i + k + segments) % segments;
      sum += cornerIntensities[idx];
      offSum += cornerOffsets[idx];
    }
    smoothedIntensity[i] = sum / 7;
    smoothedOffset[i] = offSum / 7;
  }

  // Cornering & braking zone dual-tire marks
  emitSkidStrip((idx) => {
    const intensity = smoothedIntensity[idx];
    return {
      active: intensity > 0.08,
      latOffset: smoothedOffset[idx],
      alpha: Math.min(0.62, intensity * 0.68),
    };
  }, 2.1);

  // Starting Grid launch burnout & long straightaway rubber racing streaks
  for (const gridLat of [0, -3.1, 3.1, -1.65, 1.85]) {
    const isMainLane = Math.abs(gridLat) > 2.2 || gridLat === 0;
    const zMin = isMainLane ? -18 : -10;
    const zMax = isMainLane ? 88 : 54;
    emitSkidStrip((_, pt) => {
      const inZone = Math.abs(pt.x) < 6.5 && pt.z > zMin && pt.z < zMax;
      if (!inZone) return { active: false, latOffset: gridLat, alpha: 0 };
      const fadeIn = Math.min(1, Math.max(0, (pt.z - zMin) / 7));
      const fadeOut = Math.min(1, Math.max(0, (zMax - pt.z) / 14));
      const wave = 0.8 + 0.2 * Math.sin(pt.z * 0.22 + gridLat);
      const baseAlpha = gridLat === 0 ? 0.56 : isMainLane ? 0.48 : 0.30;
      const sway = isMainLane ? 0 : Math.sin(pt.z * 0.08 + gridLat) * 0.45;
      return { active: true, latOffset: gridLat + sway, alpha: baseAlpha * fadeIn * fadeOut * wave };
    }, isMainLane ? 2.0 : 1.75);
  }

  if (skidPositions.length > 0 && skidIndices.length > 0) {
    const skidMesh = new Mesh('trackSkidMarks', scene);
    skidMesh.parent = worldRoot;
    const skidNormals: number[] = [];
    VertexData.ComputeNormals(skidPositions, skidIndices, skidNormals, { useRightHandedSystem: false });
    const skidVd = new VertexData();
    skidVd.positions = skidPositions;
    skidVd.normals = skidNormals;
    skidVd.uvs = skidUvs;
    skidVd.colors = skidColors;
    skidVd.indices = skidIndices;
    skidVd.applyToMesh(skidMesh, false);
    skidMesh.hasVertexAlpha = true;

    const skidMat = new PBRMaterial('skidMarkMat', scene);
    skidMat.albedoTexture = createSkidMarkTexture(scene, maxAniso);
    skidMat.albedoColor = Color3.FromHexString('#141418');
    skidMat.roughness = 0.84;
    skidMat.metallic = 0.0;
    skidMat.environmentIntensity = 0.42;
    skidMat.specularIntensity = 0.20;
    skidMat.transparencyMode = PBRMaterial.PBRMATERIAL_ALPHABLEND;
    skidMat.disableDepthWrite = true;
    skidMat.backFaceCulling = false;
    skidMat.zOffset = -3;
    skidMat.maxSimultaneousLights = 4;
    skidMesh.material = skidMat;
    skidMesh.receiveShadows = true;
    skidMesh.isPickable = false;
  }

  // High-fidelity vibrant chamfered race curbs generated via Blender CLI
  SceneLoader.ImportMeshAsync('', '/assets/models/', 'track_curbs.glb', scene)
    .then((result) => {
      let redMesh: Mesh | null = null;
      let whiteMesh: Mesh | null = null;
      for (const m of result.meshes) {
        if (m.name.includes('CurbRed')) redMesh = m as Mesh;
        if (m.name.includes('CurbWhite')) whiteMesh = m as Mesh;
      }
      if (redMesh) {
        redMesh.computeWorldMatrix(true);
        redMesh.bakeTransformIntoVertices(redMesh.computeWorldMatrix(true));
        redMesh.parent = worldRoot;
        redMesh.position.set(0, 0, 0);
        redMesh.rotationQuaternion = null;
        redMesh.rotation.set(0, 0, 0);
        redMesh.scaling.set(1, 1, 1);
        redMesh.receiveShadows = true;
        if (redMesh.material && 'maxSimultaneousLights' in redMesh.material) {
          (redMesh.material as any).maxSimultaneousLights = 4;
        }
        applyThinInstances(redMesh, curbRedInstances);
      }
      if (whiteMesh) {
        whiteMesh.computeWorldMatrix(true);
        whiteMesh.bakeTransformIntoVertices(whiteMesh.computeWorldMatrix(true));
        whiteMesh.parent = worldRoot;
        whiteMesh.position.set(0, 0, 0);
        whiteMesh.rotationQuaternion = null;
        whiteMesh.rotation.set(0, 0, 0);
        whiteMesh.scaling.set(1, 1, 1);
        whiteMesh.receiveShadows = true;
        if (whiteMesh.material && 'maxSimultaneousLights' in whiteMesh.material) {
          (whiteMesh.material as any).maxSimultaneousLights = 4;
        }
        applyThinInstances(whiteMesh, curbWhiteInstances);
      }
    })
    .catch((err) => {
      console.error('Failed to load track_curbs.glb from Blender:', err);
    });

  // Gravel runoff mesh & material
  const gravelMesh = new Mesh('gravelRibbon', scene);
  gravelMesh.parent = worldRoot;
  const gravelNormals: number[] = [];
  VertexData.ComputeNormals(gravelPositions, gravelIndices, gravelNormals, { useRightHandedSystem: false });
  const gravelVd = new VertexData();
  gravelVd.positions = gravelPositions;
  gravelVd.normals = gravelNormals;
  gravelVd.uvs = gravelUvs;
  gravelVd.indices = gravelIndices;
  gravelVd.applyToMesh(gravelMesh, false);

  const gravelMat = new PBRMaterial('gravelMat', scene);
  gravelMat.albedoTexture = createGravelTexture(scene, maxAniso);
  gravelMat.roughness = 0.94;
  gravelMat.metallic = 0.02;
  gravelMat.backFaceCulling = false;
  gravelMat.zOffset = -1;
  gravelMesh.material = gravelMat;
  gravelMesh.receiveShadows = true;

  // Soft Roadside Verge mesh & material
  const vergeMesh = new Mesh('vergeRibbon', scene);
  vergeMesh.parent = worldRoot;
  const vergeNormals: number[] = [];
  VertexData.ComputeNormals(vergePositions, vergeIndices, vergeNormals, { useRightHandedSystem: false });
  const vergeVd = new VertexData();
  vergeVd.positions = vergePositions;
  vergeVd.normals = vergeNormals;
  vergeVd.uvs = vergeUvs;
  vergeVd.indices = vergeIndices;
  vergeVd.applyToMesh(vergeMesh, false);

  const vergeMat = new PBRMaterial('vergeMat', scene);
  vergeMat.albedoTexture = createVergeTexture(scene, maxAniso);
  vergeMat.roughness = 0.92;
  vergeMat.metallic = 0.02;
  vergeMat.environmentIntensity = 0.65;
  vergeMat.backFaceCulling = false;
  vergeMat.zOffset = -1;
  vergeMesh.material = vergeMat;
  vergeMesh.receiveShadows = true;

  // Shared high-detail architectural materials
  const concreteMat = new PBRMaterial('concreteMat', scene);
  concreteMat.albedoColor = Color3.FromHexString('#4b5563');
  concreteMat.roughness = 0.78;
  concreteMat.metallic = 0.12;

  const steelMat = new PBRMaterial('steelMat', scene);
  steelMat.albedoColor = Color3.FromHexString('#2a3140');
  steelMat.roughness = 0.38;
  steelMat.metallic = 0.78;

  const yellowSafetyMat = new PBRMaterial('yellowSafetyMat', scene);
  yellowSafetyMat.albedoColor = Color3.FromHexString('#eab308');
  yellowSafetyMat.roughness = 0.42;
  yellowSafetyMat.metallic = 0.15;

  const bridgeAmberMat = new PBRMaterial('bridgeAmberMat', scene);
  bridgeAmberMat.albedoColor = Color3.FromHexString('#ffd79a');
  bridgeAmberMat.emissiveColor = Color3.FromHexString('#ffaa44');
  bridgeAmberMat.roughness = 0.25;
  bridgeAmberMat.metallic = 0.1;

  const redTrimMat = new PBRMaterial('redTrimMat', scene);
  redTrimMat.albedoColor = Color3.FromHexString('#991b1b');
  redTrimMat.roughness = 0.38;
  redTrimMat.metallic = 0.3;

  const aluminumMat = new PBRMaterial('aluminumMat', scene);
  aluminumMat.albedoColor = Color3.FromHexString('#94a3b8');
  aluminumMat.roughness = 0.32;
  aluminumMat.metallic = 0.76;

  const darkGlassMat = new PBRMaterial('darkGlassMat', scene);
  darkGlassMat.albedoColor = Color3.FromHexString('#0b1120');
  darkGlassMat.roughness = 0.08;
  darkGlassMat.metallic = 0.85;
  darkGlassMat.alpha = 0.88;

  const greenBeaconMat = new PBRMaterial('greenBeaconMat', scene);
  greenBeaconMat.albedoColor = Color3.FromHexString('#86efac');
  greenBeaconMat.emissiveColor = Color3.FromHexString('#22c55e');
  greenBeaconMat.roughness = 0.2;

  const redBeaconMat = new PBRMaterial('redBeaconMat', scene);
  redBeaconMat.albedoColor = Color3.FromHexString('#fca5a5');
  redBeaconMat.emissiveColor = Color3.FromHexString('#ef4444');
  redBeaconMat.roughness = 0.2;

  // 6. Pit Straight Speed Strips (z = 34m & z = 48m)
  const bumpMat = new PBRMaterial('bumpMat', scene);
  bumpMat.albedoColor = Color3.FromHexString('#333844');
  bumpMat.roughness = 0.65;
  bumpMat.metallic = 0.2;

  const stripeMat = new PBRMaterial('stripeMat', scene);
  stripeMat.albedoColor = Color3.FromHexString('#d99b26');
  stripeMat.roughness = 0.48;
  stripeMat.metallic = 0.1;

  const addBump = (x: number, z: number, width: number, rotY: number, height: number) => {
    const bump = MeshBuilder.CreateCylinder(
      `bump_${z}`,
      { diameterTop: 0.9, diameterBottom: 1.3, height: width, tessellation: 14 },
      scene,
    );
    bump.bakeTransformIntoVertices(Matrix.RotationZ(Math.PI / 2));
    bump.bakeTransformIntoVertices(Matrix.Scaling(1, height / 0.45, 1.3));
    bump.parent = worldRoot;
    bump.position.set(x, 0.025, z);
    bump.rotationQuaternion = Quaternion.RotationYawPitchRoll(rotY, 0, 0);
    bump.material = bumpMat;
    bump.receiveShadows = true;

    const marker = MeshBuilder.CreateBox(
      `bumpMark_${z}`,
      { width: width * 0.94, height: 0.012, depth: 0.14 },
      scene,
    );
    marker.parent = worldRoot;
    marker.position.set(x, height + 0.028, z);
    marker.rotationQuaternion = Quaternion.RotationYawPitchRoll(rotY, 0, 0);
    marker.material = stripeMat;
  };
  addBump(0, 34.0, 13.6, 0, 0.055);
  addBump(0, 48.0, 13.6, Math.atan(0.3), 0.065);

  // 7. Grand Coastal Arch Bridge Architecture + Havok Static Parapets
  const bridgeGroup = new TransformNode('CoastalBridge', scene);
  bridgeGroup.parent = worldRoot;
  const spine = getBridgeSpineSamples();
  const archPtsL: Vector3[] = [];
  const archPtsR: Vector3[] = [];
  const deckBarL: Vector3[] = [];
  const deckBarR: Vector3[] = [];

  const cableInstances: Array<{ pos: Vector3; scale: Vector3 }> = [];
  const strutInstances: Array<{ pos: Vector3; yaw: number }> = [];
  const beaconInstances: Array<{ pos: Vector3; yaw: number }> = [];

  if (spine.length >= 2) {
    const slabPos: number[] = [];
    const slabIdx: number[] = [];
    const slabHalfW = halfW + 1.25;

    for (let k = 0; k < spine.length; k++) {
      const s = spine[k];
      const f = k / (spine.length - 1);
      const deckY = groundHeightAt(s.x, s.z);
      const lx = s.x - s.rightX * slabHalfW;
      const lz = s.z - s.rightZ * slabHalfW;
      const rx = s.x + s.rightX * slabHalfW;
      const rz = s.z + s.rightZ * slabHalfW;

      slabPos.push(
        lx, deckY - 0.05, lz,
        rx, deckY - 0.05, rz,
        lx, deckY - 0.95, lz,
        rx, deckY - 0.95, rz,
      );

      if (k < spine.length - 1) {
        const b = k * 4;
        const n = (k + 1) * 4;
        slabIdx.push(
          // Top deck surface
          b, n, b + 1, b + 1, n, n + 1,
          // Bottom surface
          b + 2, n + 2, b + 3, b + 3, n + 2, n + 3,
          // Left wall
          b, b + 2, n, n, b + 2, n + 2,
          // Right wall
          b + 1, n + 1, b + 3, b + 3, n + 1, n + 3,
        );
      }

      const barOff = halfW + 0.95;
      deckBarL.push(new Vector3(s.x - s.rightX * barOff, deckY + 0.65, s.z - s.rightZ * barOff));
      deckBarR.push(new Vector3(s.x + s.rightX * barOff, deckY + 0.65, s.z + s.rightZ * barOff));

      const archRise = Math.sin(f * Math.PI) * 13.5;
      const archOff = halfW + 1.25;
      archPtsL.push(new Vector3(s.x - s.rightX * archOff, deckY + archRise, s.z - s.rightZ * archOff));
      archPtsR.push(new Vector3(s.x + s.rightX * archOff, deckY + archRise, s.z + s.rightZ * archOff));

      if (k > 3 && k < spine.length - 4 && k % 3 === 0 && archRise > 1.4) {
        for (const side of [-1, 1]) {
          cableInstances.push({
            pos: new Vector3(
              s.x + s.rightX * side * archOff,
              deckY + archRise * 0.5,
              s.z + s.rightZ * side * archOff,
            ),
            scale: new Vector3(1, archRise, 1),
          });
        }
      }

      if (k >= 6 && k <= spine.length - 7 && k % 5 === 0) {
        const yaw = Math.atan2(s.tanX, s.tanZ);
        strutInstances.push({ pos: new Vector3(s.x, deckY + archRise, s.z), yaw });
        beaconInstances.push({ pos: new Vector3(s.x, deckY + archRise + 0.28, s.z), yaw });
      }

      if (k < spine.length - 1 && k % 2 === 0) {
        const nxt = spine[Math.min(spine.length - 1, k + 2)];
        const segDx = nxt.x - s.x;
        const segDz = nxt.z - s.z;
        const segLen = Math.hypot(segDx, segDz);
        const segYaw = Math.atan2(segDx, segDz);
        const midX = (s.x + nxt.x) * 0.5;
        const midZ = (s.z + nxt.z) * 0.5;
        const midRx = (s.rightX + nxt.rightX) * 0.5;
        const midRz = (s.rightZ + nxt.rightZ) * 0.5;
        for (const side of [-1, 1]) {
          addBoxCol(
            `bridgeWall_${k}_${side}`,
            midX + midRx * side * barOff,
            deckY + 2,
            midZ + midRz * side * barOff,
            0.78,
            12,
            segLen + 0.6,
            segYaw,
          );
        }
      }
    }

    const slabMesh = new Mesh('bridgeSlab', scene);
    slabMesh.parent = bridgeGroup;
    const slabNormals: number[] = [];
    VertexData.ComputeNormals(slabPos, slabIdx, slabNormals, { useRightHandedSystem: true });
    const slabVd = new VertexData();
    slabVd.positions = slabPos;
    slabVd.normals = slabNormals;
    slabVd.indices = slabIdx;
    slabVd.applyToMesh(slabMesh, false);
    const slabMat = concreteMat.clone('bridgeSlabMat');
    slabMat.backFaceCulling = false;
    slabMesh.material = slabMat;
    slabMesh.receiveShadows = true;

    const cableBase = MeshBuilder.CreateCylinder('bridgeCables', { diameter: 0.12, height: 1, tessellation: 6 }, scene);
    cableBase.material = steelMat;
    applyThinInstances(cableBase, cableInstances);

    const strutBase = MeshBuilder.CreateBox(
      'bridgeStruts',
      { width: (halfW + 1.25) * 2, height: 0.4, depth: 0.4 },
      scene,
    );
    strutBase.material = steelMat;
    applyThinInstances(strutBase, strutInstances);

    const beaconBase = MeshBuilder.CreateBox('bridgeBeacons', { width: 1.8, height: 0.22, depth: 0.26 }, scene);
    beaconBase.material = bridgeAmberMat;
    applyThinInstances(beaconBase, beaconInstances);

    // Sculpted concrete piers with marine navigation beacons
    for (const frac of [0.22, 0.39, 0.61, 0.78]) {
      const s = spine[Math.round(frac * (spine.length - 1))];
      const deckY = groundHeightAt(s.x, s.z);
      const pierH = deckY - WATER_LEVEL + 2.4;
      const pierYaw = Math.atan2(s.tanX, s.tanZ);
      for (const side of [-1, 1]) {
        const pier = MeshBuilder.CreateBox(
          `pier_${frac}_${side}`,
          { width: 1.6, height: pierH, depth: 2.8 },
          scene,
        );
        pier.parent = bridgeGroup;
        pier.position.set(
          s.x + s.rightX * side * (halfW - 0.3),
          WATER_LEVEL + pierH * 0.5 - 1.2,
          s.z + s.rightZ * side * (halfW - 0.3),
        );
        pier.rotationQuaternion = Quaternion.RotationYawPitchRoll(pierYaw, 0, 0);
        pier.material = concreteMat;
        pier.receiveShadows = true;

        // Waterline navigation marker lights (Red port / Green starboard)
        const navLight = MeshBuilder.CreateSphere(`navLight_${frac}_${side}`, { diameter: 0.35, segments: 6 }, scene);
        navLight.parent = pier;
        navLight.position.set(0, -pierH * 0.5 + 2.0, side > 0 ? 1.5 : -1.5);
        navLight.material = side > 0 ? greenBeaconMat : redBeaconMat;
      }
    }

    const archMat = new PBRMaterial('bridgeArchMat', scene);
    archMat.albedoColor = Color3.FromHexString('#b91c1c');
    archMat.roughness = 0.32;
    archMat.metallic = 0.65;

    const buildTube = (name: string, curvePts: Vector3[], radius: number, mat: PBRMaterial) => {
      const catmull = Curve3.CreateCatmullRomSpline(curvePts, 3, false);
      const tube = MeshBuilder.CreateTube(
        name,
        { path: catmull.getPoints(), radius, tessellation: 8, updatable: false },
        scene,
      );
      tube.parent = bridgeGroup;
      tube.material = mat;
      return tube;
    };

    buildTube('archL', archPtsL, 0.46, archMat);
    buildTube('archR', archPtsR, 0.46, archMat);
    buildTube('deckBarL', deckBarL, 0.28, concreteMat);
    buildTube('deckBarR', deckBarR, 0.28, concreteMat);
  }

  // 8. Low-Poly Blender Space-Frame Lattice Start/Finish Gantry & Sector Gantries
  const gantryContainerPromise = SceneLoader.LoadAssetContainerAsync('/assets/models/', 'start_gantry.glb', scene);

  const buildGantry = (
    name: string,
    x: number,
    z: number,
    rotY: number,
    title: string,
    subtitle: string,
    bg: string,
    isStartFinish = false,
  ) => {
    const g = new TransformNode(name, scene);
    g.parent = worldRoot;
    const gy = groundHeightAt(x, z);
    g.position.set(x, gy, z);
    g.rotationQuaternion = Quaternion.RotationYawPitchRoll(rotY, 0, 0);

    // Pillar Havok static colliders matching Blender tower positions (x = +/-9.2m)
    for (const sx of [-9.2, 9.2]) {
      addCylCol(
        `${name}_colPhys_${sx}`,
        x + sx * Math.cos(rotY),
        gy + 3.8,
        z - sx * Math.sin(rotY),
        0.55,
        8.2,
      );
    }

    gantryContainerPromise
      .then((container) => {
        const inst = container.instantiateModelsToScene((srcName) => `${name}_${srcName}`, false);
        const root = inst.rootNodes[0] as TransformNode | undefined;
        if (root) {
          root.parent = g;
          root.position.set(0, 0, 0);
          for (const m of root.getChildMeshes()) {
            m.receiveShadows = true;
            if (m.material && 'maxSimultaneousLights' in m.material) {
              (m.material as any).maxSimultaneousLights = 4;
            }
          }
        }
      })
      .catch((err) => {
        console.error(`Failed to load start_gantry.glb for ${name}:`, err);
      });

    if (!isStartFinish) {
      // Mount sector directional highway signboards cleanly onto the overhead sponsor plaque
      const signTex = createSignTexture(scene, `${name}_signTex`, title, subtitle, bg, maxAniso);
      const signMat = new PBRMaterial(`${name}_signMat`, scene);
      signMat.albedoTexture = signTex;
      signMat.emissiveTexture = signTex;
      signMat.emissiveColor = new Color3(0.45, 0.45, 0.45);
      signMat.roughness = 0.38;
      signMat.metallic = 0.08;

      const signF = MeshBuilder.CreateBox(`${name}_signF`, { width: 4.5, height: 1.48, depth: 0.08 }, scene);
      signF.parent = g;
      signF.position.set(0, 7.45, 0.58);
      signF.material = signMat;

      const signB = MeshBuilder.CreateBox(`${name}_signB`, { width: 4.5, height: 1.48, depth: 0.08 }, scene);
      signB.parent = g;
      signB.position.set(0, 7.45, -0.58);
      signB.rotationQuaternion = Quaternion.RotationYawPitchRoll(Math.PI, 0, 0);
      signB.material = signMat;
    }
  };

  const findNearestCurvePose = (targetX: number, targetZ: number) => {
    let bestT = 0;
    let bestDist = Infinity;
    for (let i = 0; i < 400; i++) {
      const t = i / 400;
      const pt = getCurvePointAt(t);
      const d = Math.hypot(pt.x - targetX, pt.z - targetZ);
      if (d < bestDist) {
        bestDist = d;
        bestT = t;
      }
    }
    const p = getCurvePointAt(bestT);
    const tan = getCurveTangentAt(bestT);
    return { t: bestT, x: p.x, z: p.z, yaw: Math.atan2(tan.x, tan.z), tan };
  };

  buildGantry('gantryStart', 0, 12, 0, 'CHALLENGER R/T 426', 'LARGADA · CIRCUITO 3.7 KM', '#7f1d1d', true);
  const summitPose = findNearestCurvePose(235, 505);
  buildGantry('gantrySummit', summitPose.x, summitPose.z, summitPose.yaw, 'SERRA DO CANYON', 'SWITCHBACKS · ALTITUDE 720m', '#14532d');
  const southPose = findNearestCurvePose(22, -428);
  buildGantry('gantrySouth', southPose.x, southPose.z, southPose.yaw, 'CURVAS DO SUL', 'TRECHO TÉCNICO · RETORNO', '#7c2d12');

  const northBridgeSample = spine.length > 0 ? spine[spine.length - 1] : null;
  if (northBridgeSample) {
    buildGantry('gantryBridge', northBridgeSample.x, northBridgeSample.z, Math.atan2(northBridgeSample.tanX, northBridgeSample.tanZ), 'PONTE DA BAÍA', 'VIA COSTEIRA SUL', '#1e3a8a');
  }

  // 8b. Checkered Start/Finish Line & Grid Markings
  const checkerMat = new PBRMaterial('checkerMat', scene);
  checkerMat.albedoTexture = createCheckeredLineTexture(scene, maxAniso);
  checkerMat.roughness = 0.58;
  checkerMat.metallic = 0.05;
  checkerMat.backFaceCulling = false;
  checkerMat.zOffset = -3;

  const finishStrip = MeshBuilder.CreateGround(
    'finishStrip',
    { width: ROAD_WIDTH - 0.4, height: 2.8, subdivisions: 1 },
    scene,
  );
  finishStrip.parent = worldRoot;
  finishStrip.position.set(0, groundHeightAt(0, 12) + 0.048, 12);
  finishStrip.material = checkerMat;
  finishStrip.receiveShadows = true;

  const gridLineMat = new PBRMaterial('gridLineMat', scene);
  gridLineMat.albedoColor = Color3.FromHexString('#e2e8f0');
  gridLineMat.roughness = 0.6;
  gridLineMat.metallic = 0.05;
  gridLineMat.zOffset = -3;

  for (const gz of [4.5, -2.5]) {
    for (const gx of [-3.1, 3.1]) {
      const boxBar = MeshBuilder.CreateGround(
        `gridBar_${gx}_${gz}`,
        { width: 2.6, height: 0.16, subdivisions: 1 },
        scene,
      );
      boxBar.parent = worldRoot;
      boxBar.position.set(gx, groundHeightAt(gx, gz) + 0.048, gz);
      boxBar.material = gridLineMat;
    }
  }

  // 8c. Low-Poly Trackside Grandstand Stadium generated via Blender CLI
  const grandstand = new TransformNode('Grandstand', scene);
  grandstand.parent = worldRoot;
  grandstand.position.set(18.5, groundHeightAt(18.5, 22), 22);
  grandstand.rotationQuaternion = Quaternion.RotationYawPitchRoll(Math.PI * 0.5, 0, 0);

  SceneLoader.ImportMeshAsync('', '/assets/models/', 'grandstand.glb', scene)
    .then((result) => {
      const rootMesh = result.meshes[0];
      if (rootMesh) {
        rootMesh.parent = grandstand;
        rootMesh.position.set(0, 0, 0);
        for (const m of result.meshes) {
          m.receiveShadows = true;
          if (m.material && 'maxSimultaneousLights' in m.material) {
            (m.material as any).maxSimultaneousLights = 4;
          }
        }
      }
    })
    .catch((err) => {
      console.error('Failed to load grandstand.glb from Blender:', err);
    });

  // Low-poly faceted 30m Jersey concrete safety barrier generated via Blender CLI
  SceneLoader.ImportMeshAsync('', '/assets/models/', 'grandstand_jersey_barrier.glb', scene)
    .then((result) => {
      const rootMesh = result.meshes[0];
      if (rootMesh) {
        const gsBarrierHolder = new TransformNode('gsBarrierHolder', scene);
        gsBarrierHolder.parent = grandstand;
        gsBarrierHolder.position.set(0, 0.02, -5.7);
        gsBarrierHolder.rotationQuaternion = Quaternion.RotationYawPitchRoll(-Math.PI / 2, 0, 0);
        rootMesh.parent = gsBarrierHolder;
        rootMesh.position.set(0, 0, 0);
        for (const m of result.meshes) {
          m.receiveShadows = true;
          if (m.material && 'maxSimultaneousLights' in m.material) {
            (m.material as any).maxSimultaneousLights = 4;
          }
        }
      }
    })
    .catch((err) => {
      console.error('Failed to load grandstand_jersey_barrier.glb from Blender:', err);
    });

  // Low-poly 3D diamond-lattice debris catch-fence generated via Blender CLI
  SceneLoader.ImportMeshAsync('', '/assets/models/', 'grandstand_fence.glb', scene)
    .then((result) => {
      const rootMesh = result.meshes[0];
      if (rootMesh) {
        const gsFenceHolder = new TransformNode('gsFenceHolder', scene);
        gsFenceHolder.parent = grandstand;
        gsFenceHolder.position.set(0, 1.07, -5.7);
        gsFenceHolder.rotationQuaternion = Quaternion.RotationYawPitchRoll(-Math.PI / 2, 0, 0);
        rootMesh.parent = gsFenceHolder;
        rootMesh.position.set(0, 0, 0);
        for (const m of result.meshes) {
          m.receiveShadows = true;
          if (m.material && 'maxSimultaneousLights' in m.material) {
            (m.material as any).maxSimultaneousLights = 4;
          }
        }
      }
    })
    .catch((err) => {
      console.error('Failed to load grandstand_fence.glb from Blender:', err);
    });

  addBoxCol('grandstandCol', 18.5, groundHeightAt(18.5, 22) + 3, 22, 32.2, 9, 11.2, Math.PI * 0.5);

  // 8d. Architectural 3-Level Race Control Tower
  const tower = new TransformNode('ControlTower', scene);
  tower.parent = worldRoot;
  const towerY = groundHeightAt(15.5, -4);
  tower.position.set(15.5, towerY, -4);
  tower.rotationQuaternion = Quaternion.RotationYawPitchRoll(-Math.PI * 0.5, 0, 0);

  // Level 1: Reinforced concrete plinth & entrance foyer
  const towerPlinth = MeshBuilder.CreateBox('towerPlinth', { width: 5.4, height: 2.2, depth: 5.4 }, scene);
  towerPlinth.parent = tower;
  towerPlinth.position.set(0, 1.1, 0);
  towerPlinth.material = concreteMat;

  // Glass entrance doors with aluminum frame
  const doorMat = new PBRMaterial('towerDoorMat', scene);
  doorMat.albedoColor = Color3.FromHexString('#38bdf8');
  doorMat.roughness = 0.12;
  doorMat.metallic = 0.7;
  const towerDoor = MeshBuilder.CreateBox('towerDoor', { width: 1.8, height: 1.8, depth: 0.12 }, scene);
  towerDoor.parent = tower;
  towerDoor.position.set(0, 1.1, -2.75);
  towerDoor.material = doorMat;

  // Level 2: Media & Steward Gallery with Cantilevered Catwalk
  const towerShaft = MeshBuilder.CreateBox('towerShaft', { width: 3.4, height: 6.4, depth: 3.4 }, scene);
  towerShaft.parent = tower;
  towerShaft.position.set(0, 5.4, 0);
  towerShaft.material = steelMat;

  const catwalk = MeshBuilder.CreateBox('towerCatwalk', { width: 5.2, height: 0.22, depth: 5.2 }, scene);
  catwalk.parent = tower;
  catwalk.position.set(0, 7.8, 0);
  catwalk.material = steelMat;

  // Catwalk yellow safety railing
  for (const s of [-2.45, 2.45]) {
    const railZ = MeshBuilder.CreateBox(`towerRailZ_${s}`, { width: 5.1, height: 0.95, depth: 0.08 }, scene);
    railZ.parent = tower;
    railZ.position.set(0, 8.35, s);
    railZ.material = yellowSafetyMat;

    const railX = MeshBuilder.CreateBox(`towerRailX_${s}`, { width: 0.08, height: 0.95, depth: 5.1 }, scene);
    railX.parent = tower;
    railX.position.set(s, 8.35, 0);
    railX.material = yellowSafetyMat;
  }

  // Level 3: Panoramic Hexagonal Observation Bridge with Outward-Angled Tinted Glass
  const boothCore = MeshBuilder.CreateCylinder(
    'boothCore',
    { diameterTop: 5.8, diameterBottom: 5.0, height: 2.8, tessellation: 8 },
    scene,
  );
  boothCore.parent = tower;
  boothCore.position.set(0, 9.8, 0);
  boothCore.material = darkGlassMat;

  // Architectural overhanging sun-visor roof
  const towerRoof = MeshBuilder.CreateCylinder(
    'towerRoof',
    { diameterTop: 6.4, diameterBottom: 6.0, height: 0.45, tessellation: 8 },
    scene,
  );
  towerRoof.parent = tower;
  towerRoof.position.set(0, 11.4, 0);
  towerRoof.material = redTrimMat;

  // Communications Mast, Satellite Dish & Aeronautical Beacons
  const towerMast = MeshBuilder.CreateCylinder(
    'towerMast',
    { diameterTop: 0.12, diameterBottom: 0.26, height: 4.5, tessellation: 8 },
    scene,
  );
  towerMast.parent = tower;
  towerMast.position.set(0, 13.6, 0);
  towerMast.material = aluminumMat;

  // Circular microwave satellite dish
  const dish = MeshBuilder.CreateCylinder(
    'towerDish',
    { diameterTop: 1.4, diameterBottom: 1.2, height: 0.25, tessellation: 12 },
    scene,
  );
  dish.bakeTransformIntoVertices(Matrix.RotationX(Math.PI * 0.35));
  dish.parent = tower;
  dish.position.set(0.65, 12.8, 0.4);
  dish.material = aluminumMat;

  // Dual flashing hazard beacons
  const towerBeaconL = MeshBuilder.CreateSphere('towerBeaconL', { diameter: 0.42, segments: 8 }, scene);
  towerBeaconL.parent = tower;
  towerBeaconL.position.set(-0.35, 15.8, 0);
  towerBeaconL.material = bridgeAmberMat;

  const towerBeaconR = MeshBuilder.CreateSphere('towerBeaconR', { diameter: 0.42, segments: 8 }, scene);
  towerBeaconR.parent = tower;
  towerBeaconR.position.set(0.35, 15.8, 0);
  towerBeaconR.material = redBeaconMat;

  // Digital LED timing score screen on the tower base
  const towerSignTex = createSignTexture(scene, 'towerSignTex', 'CONTROLE DE PROVA', 'TRANSMISSÃO AO VIVO · VOLTA 01', '#1e3a8a', maxAniso);
  const towerSignMat = new PBRMaterial('towerSignMat', scene);
  towerSignMat.albedoTexture = towerSignTex;
  towerSignMat.emissiveTexture = towerSignTex;
  towerSignMat.emissiveColor = new Color3(0.48, 0.48, 0.48);
  towerSignMat.roughness = 0.32;

  const towerSign = MeshBuilder.CreateBox('towerSign', { width: 4.4, height: 1.4, depth: 0.22 }, scene);
  towerSign.parent = tower;
  towerSign.position.set(0, 5.6, -1.82);
  towerSign.material = towerSignMat;

  addBoxCol('towerCol', 15.5, towerY + 3.5, -4, 5.4, 9, 5.4, -Math.PI * 0.5);

  // 8e. Sponsor-Branded Pit Wall, Debris Catch-Fencing & Wrapped Tire Barriers
  const pitWallY = groundHeightAt(9.4, 12);
  const pitWall = MeshBuilder.CreateBox('pitWall', { width: 0.78, height: 1.15, depth: 62 }, scene);
  pitWall.parent = worldRoot;
  pitWall.position.set(9.4, pitWallY + 0.58, 12);
  pitWall.material = concreteMat;
  pitWall.receiveShadows = true;
  addBoxCol('pitWallCol', 9.4, pitWallY + 2, 12, 0.9, 6, 62);

  // Red safety wall top cap + continuous trackside sponsor fascia panels
  const pitCap = MeshBuilder.CreateBox('pitCap', { width: 0.84, height: 0.1, depth: 62 }, scene);
  pitCap.parent = pitWall;
  pitCap.position.set(0, 0.62, 0);
  pitCap.material = redTrimMat;

  const pitWallSponsorMat = new PBRMaterial('pitWallSponsorMat', scene);
  pitWallSponsorMat.albedoTexture = createCircuitSponsorStripTexture(scene, 'pitWallSponsorTex', maxAniso, 4);
  pitWallSponsorMat.roughness = 0.44;
  pitWallSponsorMat.metallic = 0.08;
  pitWallSponsorMat.maxSimultaneousLights = 4;

  const pitSponsorFascia = MeshBuilder.CreateBox('pitSponsorFascia', { width: 0.86, height: 0.98, depth: 61.6 }, scene);
  pitSponsorFascia.parent = pitWall;
  pitSponsorFascia.position.set(0, 0.02, 0);
  pitSponsorFascia.material = pitWallSponsorMat;

  // Continuous 60m low-poly 3D diamond-lattice catch fence atop the pit wall
  SceneLoader.ImportMeshAsync('', '/assets/models/', 'pit_wall_fence.glb', scene)
    .then((result) => {
      const rootMesh = result.meshes[0];
      if (rootMesh) {
        rootMesh.parent = pitWall;
        rootMesh.position.set(0, 0.67, 0);
        for (const m of result.meshes) {
          m.receiveShadows = true;
          if (m.material && 'maxSimultaneousLights' in m.material) {
            (m.material as any).maxSimultaneousLights = 4;
          }
        }
      }
    })
    .catch((err) => {
      console.error('Failed to load pit_wall_fence.glb from Blender:', err);
    });

  // West Pit-Entry Flanking Sponsor Walls & Catch Fences (keeping z = -14..20 open for pit entry!)
  const westWallSegments: Array<{ name: string; zCenter: number; depth: number; uScale: number }> = [
    { name: 'westPitWallSouth', zCenter: -18.2, depth: 8.2, uScale: 1 },
    { name: 'westPitWallNorth', zCenter: 29.0, depth: 18.0, uScale: 2 },
  ];
  for (const seg of westWallSegments) {
    const wy = groundHeightAt(-10.8, seg.zCenter);
    const wWall = MeshBuilder.CreateBox(`${seg.name}_body`, { width: 0.68, height: 1.1, depth: seg.depth }, scene);
    wWall.parent = worldRoot;
    wWall.position.set(-10.8, wy + 0.55, seg.zCenter);
    wWall.material = pitWallSponsorMat;

    const wCap = MeshBuilder.CreateBox(`${seg.name}_cap`, { width: 0.74, height: 0.1, depth: seg.depth }, scene);
    wCap.parent = wWall;
    wCap.position.set(0, 0.6, 0);
    wCap.material = redTrimMat;

    const fenceModel = seg.name === 'westPitWallSouth' ? 'west_pit_fence_south.glb' : 'west_pit_fence_north.glb';
    SceneLoader.ImportMeshAsync('', '/assets/models/', fenceModel, scene)
      .then((result) => {
        const rootMesh = result.meshes[0];
        if (rootMesh) {
          const wFenceHolder = new TransformNode(`${seg.name}_fenceHolder`, scene);
          wFenceHolder.parent = wWall;
          wFenceHolder.position.set(0, 0.65, 0);
          wFenceHolder.rotationQuaternion = Quaternion.RotationYawPitchRoll(Math.PI, 0, 0);
          rootMesh.parent = wFenceHolder;
          rootMesh.position.set(0, 0, 0);
          for (const m of result.meshes) {
            m.receiveShadows = true;
            if (m.material && 'maxSimultaneousLights' in m.material) {
              (m.material as any).maxSimultaneousLights = 4;
            }
          }
        }
      })
      .catch((err) => {
        console.error(`Failed to load ${fenceModel} from Blender:`, err);
      });
  }

  // Heavy-duty wrapped tire barrier bundles (3 layers of tires)
  const tireMesh = MeshBuilder.CreateCylinder(
    'tireBarriers',
    { diameter: 0.94, height: 0.36, tessellation: 12 },
    scene,
  );
  tireMesh.bakeTransformIntoVertices(Matrix.Translation(0, 0.18, 0));
  const tireMat = new PBRMaterial('tireBarrierMat', scene);
  tireMat.albedoColor = Color3.White();
  tireMat.roughness = 0.86;
  tireMat.metallic = 0.04;
  tireMesh.material = tireMat;

  const tireSpots: Array<[number, number]> = [];
  for (let z = -20; z <= 38; z += 2.2) {
    tireSpots.push([10.4, z]);
    if (z < -14 || z > 20) tireSpots.push([-9.8, z]);
  }
  const tireInstances: Array<{ pos: Vector3; color: [number, number, number] }> = [];
  for (let i = 0; i < tireSpots.length; i++) {
    const [tx, tz] = tireSpots[i];
    const baseH = groundHeightAt(tx, tz);
    const col: [number, number, number] = i % 2 === 0 ? [0.78, 0.12, 0.12] : [0.92, 0.93, 0.95];
    for (let layer = 0; layer < 3; layer++) {
      tireInstances.push({ pos: new Vector3(tx, baseH + layer * 0.35, tz), color: col });
    }
  }
  applyThinInstances(tireMesh, tireInstances);
  addBoxCol('tireRowEast', 10.4, 1.5, 9, 1.1, 4, 58);
  addBoxCol('tireRowWestSouth', -9.8, 1.5, -17.0, 1.1, 4, 8);
  addBoxCol('tireRowWestNorth', -9.8, 1.5, 29.0, 1.1, 4, 20);

  // 9. Illuminated 4-Bay Pit Box Complex ("BOX 01 - BOX 04 · HEMI 426 SPEED SHOP")
  // 9. Blender CLI High-Fidelity 4-Bay Pit Garage Complex with Cool Interior LED Lights & Equipment
  const garageNode = new TransformNode('PitGarageComplex', scene);
  garageNode.parent = worldRoot;
  garageNode.position.set(24.5, 0, 4.0);

  // Load optimized 3D GLB model generated via Blender CLI
  SceneLoader.ImportMeshAsync('', '/assets/models/', 'pit_garage.glb', scene)
    .then((result) => {
      const rootMesh = result.meshes[0];
      if (rootMesh) {
        rootMesh.parent = garageNode;
        rootMesh.position.set(0, 0, 0);
        for (const m of result.meshes) {
          m.receiveShadows = true;
          if (m.material && 'maxSimultaneousLights' in m.material) {
            (m.material as any).maxSimultaneousLights = 4;
          }
        }
      }
    })
    .catch((err) => {
      console.error('Failed to load pit_garage.glb from Blender:', err);
    });

  // Cool-white (6000K-6500K) interior LED workshop lighting & exterior downlight floods
  const bayOffsetsZ = [-12.75, -4.25, 4.25, 12.75];
  for (const [idx, bz] of bayOffsetsZ.entries()) {
    const worldZ = 4.0 + bz;
    // High-lumen cool white interior ceiling light illuminating toolboxes, car lift & workbenches
    const intLight = new PointLight(`pitIntCoolLight_${idx}`, new Vector3(24.0, 4.3, worldZ), scene);
    intLight.diffuse = Color3.FromHexString('#e0f2fe');
    intLight.specular = Color3.FromHexString('#bae6fd');
    intLight.intensity = isMobile ? 36 : 52;
    intLight.range = 24;

    // Exterior roofline fascia flood light illuminating the pit apron
    if (!isMobile) {
      const extFlood = new PointLight(`pitExtFloodLight_${idx}`, new Vector3(17.2, 5.4, worldZ), scene);
      extFlood.diffuse = Color3.FromHexString('#f0f9ff');
      extFlood.specular = Color3.FromHexString('#e0f2fe');
      extFlood.intensity = 26;
      extFlood.range = 18;
    }
  }

  // Havok physics colliders aligned with the pit garage building structure
  addBoxCol('garageBackPhys', 31.0, 2.7, 4.0, 0.8, 6.0, 35.0);
  addBoxCol('garageLeftPhys', 24.5, 2.7, -13.0, 13.0, 6.0, 0.8);
  addBoxCol('garageRightPhys', 24.5, 2.7, 21.0, 13.0, 6.0, 0.8);
  for (const cz of [-17.0, -8.5, 0.0, 8.5, 17.0]) {
    addCylCol(`garageColPhys_${cz}`, 18.5, 2.7, 4.0 + cz, 0.42, 5.5);
  }

  // 10. ThinInstanced Low-Poly Streetlamps generated via Blender CLI (138 lamps lining the 3.7 km highway)
  const lampCount = 138;
  const lampInstances: Array<{ pos: Vector3; yaw: number }> = [];
  for (let i = 0; i < lampCount; i++) {
    const t = i / lampCount;
    const p = getCurvePointAt(t);
    const tan = getCurveTangentAt(t);
    const rxDir = -tan.z;
    const rzDir = tan.x;
    const side = i % 2 === 0 ? 1 : -1;
    const onBridge = isBridgeCorridor(p.x, p.z);
    const latOff = onBridge ? halfW + 1.15 : halfW + 2.2;
    const lx = p.x + rxDir * side * latOff;
    const lz = p.z + rzDir * side * latOff;
    const ly = onBridge ? groundHeightAt(p.x, p.z) + 0.55 : groundHeightAt(lx, lz);
    if (!onBridge) {
      addCylCol(`lampCol_${i}`, lx, ly + 3.2, lz, 0.24, 6.4);
    }
    const angle = Math.atan2(rzDir * -side, rxDir * -side);
    lampInstances.push({ pos: new Vector3(lx, ly, lz), yaw: -angle });
  }

  SceneLoader.ImportMeshAsync('', '/assets/models/', 'street_light.glb', scene)
    .then((result) => {
      let poleMesh: Mesh | null = null;
      let bulbMesh: Mesh | null = null;
      for (const m of result.meshes) {
        if (m.name.includes('Pole')) poleMesh = m as Mesh;
        if (m.name.includes('Bulb')) bulbMesh = m as Mesh;
      }
      if (poleMesh) {
        poleMesh.computeWorldMatrix(true);
        poleMesh.bakeTransformIntoVertices(poleMesh.computeWorldMatrix(true));
        poleMesh.parent = worldRoot;
        poleMesh.position.set(0, 0, 0);
        poleMesh.rotationQuaternion = null;
        poleMesh.rotation.set(0, 0, 0);
        poleMesh.scaling.set(1, 1, 1);
        poleMesh.receiveShadows = true;
        if (poleMesh.material && 'maxSimultaneousLights' in poleMesh.material) {
          (poleMesh.material as any).maxSimultaneousLights = 4;
        }
        applyThinInstances(poleMesh, lampInstances);
      }
      if (bulbMesh) {
        bulbMesh.computeWorldMatrix(true);
        bulbMesh.bakeTransformIntoVertices(bulbMesh.computeWorldMatrix(true));
        bulbMesh.parent = worldRoot;
        bulbMesh.position.set(0, 0, 0);
        bulbMesh.rotationQuaternion = null;
        bulbMesh.rotation.set(0, 0, 0);
        bulbMesh.scaling.set(1, 1, 1);
        bulbMesh.material = bridgeAmberMat;
        applyThinInstances(bulbMesh, lampInstances);
      }
    })
    .catch((err) => {
      console.error('Failed to load street_light.glb from Blender:', err);
    });

  // 11. ThinInstanced Low-Poly Canyon Mesas & Faceted Rock Outcrops generated via Blender CLI
  const rockSpots = [
    [-305, 385], [-265, 535], [-115, 570], [35, 595], [180, 585],
    [355, 550], [515, 430], [-120, 385], [140, 375], [335, 340],
    [625, 295], [635, 130], [630, 15], [-105, 185], [-185, -180],
    [-165, -405], [75, -500], [295, -460], [490, -420], [595, -280],
    [135, 120], [310, 115], [185, -145], [335, -175],
  ];
  const mesaInstances: Array<{ pos: Vector3; yaw: number; scale: Vector3; color: [number, number, number] }> = [];
  for (let i = 0; i < 48; i++) {
    const base = rockSpots[i % rockSpots.length];
    const rx = base[0] + ((i * 23) % 44) - 22;
    const rz = base[1] + ((i * 31) % 44) - 22;
    if (rx > -45 && rx < 35 && Math.abs(rz) < 55) continue;
    const ry = terrainSurfaceHeightAt(rx, rz);
    if (ry < WATER_LEVEL + 0.5) continue;
    const sx = 0.72 + (i % 4) * 0.28;
    const sy = 0.65 + (i % 5) * 0.28;
    if (distToRoadFast(rx, rz) < 24 + 13.5 * sx) continue;
    mesaInstances.push({
      pos: new Vector3(rx, ry - 2.6 * sy, rz),
      yaw: i * 0.7,
      scale: new Vector3(sx, sy, sx * 0.85),
      color: [0.90 + (i % 4) * 0.03, 0.89 + (i % 5) * 0.03, 0.86 + (i % 3) * 0.04],
    });
    addCylCol(`mesaCol_${i}`, rx, ry + 7, rz, 10.5 * sx, 16);
  }
  loadThinInstancedGlb(scene, worldRoot, 'canyon_mesa.glb', () => mesaInstances);

  const outcropInstances: Array<{ pos: Vector3; yaw: number; scale: Vector3; color: [number, number, number] }> = [];
  let oAttempt = 0;
  while (outcropInstances.length < 110 && oAttempt < 1100) {
    oAttempt++;
    const ba = oAttempt * 2.39996 + 0.7;
    const brad = 48 + ((oAttempt * 71) % 525);
    const bx = 165 + Math.cos(ba) * brad * 1.04;
    const bz = 45 + Math.sin(ba) * brad * 0.98;
    if (bx > -42 && bx < 32 && Math.abs(bz) < 52) continue;
    const by = terrainSurfaceHeightAt(bx, bz);
    if (by < WATER_LEVEL + 0.2) continue;
    if (distToRoadFast(bx, bz) < 14.2) continue;
    const bsc = 0.55 + ((oAttempt * 17) % 95) / 100;
    outcropInstances.push({
      pos: new Vector3(bx, by - 0.10 * bsc, bz),
      yaw: oAttempt * 1.3,
      scale: new Vector3(bsc * 1.32, bsc * 1.08, bsc * 1.18),
      color: [0.90 + (oAttempt % 4) * 0.035, 0.90 + (oAttempt % 3) * 0.03, 0.91 + (oAttempt % 5) * 0.02],
    });
    if (distToRoadFast(bx, bz) < 42) {
      addCylCol(`outcropCol_${oAttempt}`, bx, by + 1.2 * bsc, bz, 1.8 * bsc, 2.8 * bsc);
    }
  }
  loadThinInstancedGlb(scene, worldRoot, 'rock_cluster.glb', () => outcropInstances);

  // 12. ThinInstanced Low-Poly Pine & Broadleaf Forests generated via Blender CLI
  const barkTex = createPineBarkTextures(scene, maxAniso);
  const treeCount = isMobile ? 420 : 720;

  const pineTrunkInst: Array<{ pos: Vector3; yaw: number; scale: Vector3 }> = [];
  const pineCanopyInst: Array<{ pos: Vector3; yaw: number; scale: Vector3; color: [number, number, number] }> = [];
  const leafyTrunkInst: Array<{ pos: Vector3; yaw: number; scale: Vector3 }> = [];
  const leafyCanopyInst: Array<{ pos: Vector3; yaw: number; scale: Vector3; color: [number, number, number] }> = [];

  let treeId = 0;
  const addTreeInstance = (tx: number, tz: number, baseScale: number) => {
    const ty = terrainSurfaceHeightAt(tx, tz);
    if (ty < WATER_LEVEL + 0.65) return;
    if (distToRoadFast(tx, tz) < 14.8) return;
    if (tx > -28 && tx < 8 && tz > -36 && tz < 44) return;

    treeId++;
    const sc = baseScale * 1.14;
    const pos = new Vector3(tx, ty - 0.16, tz);
    const yaw = (treeId * 1.1) % (Math.PI * 2);
    const scale = new Vector3(sc, sc * (0.92 + ((treeId * 13) % 26) / 100), sc);
    const hueTint = 0.88 + (treeId % 6) * 0.035;
    const color: [number, number, number] = [
      hueTint * (0.96 + (treeId % 3) * 0.04),
      hueTint * (1.02 + ((treeId + 1) % 3) * 0.03),
      hueTint * (0.92 + (treeId % 4) * 0.03),
    ];

    if (treeId % 10 < 7) {
      pineTrunkInst.push({ pos, yaw, scale });
      pineCanopyInst.push({ pos, yaw, scale, color });
    } else {
      leafyTrunkInst.push({ pos, yaw, scale });
      leafyCanopyInst.push({ pos, yaw, scale, color });
    }

    if (distToRoadFast(tx, tz) < 22) {
      addCylCol(`pineCol_${treeId}`, tx, ty + 3.0, tz, 0.55 * sc, 6.0);
    }
  };

  // 12a. Dedicated Trackside Forest Corridors framing the Start-Finish Straight
  for (let z = -125; z <= 215; z += 11.5) {
    const jz = z + ((treeId * 7) % 7) - 3.5;
    addTreeInstance(-22 + ((treeId * 11) % 6) - 3, jz, 0.95 + (treeId % 4) * 0.10);
    addTreeInstance(-36 + ((treeId * 13) % 8) - 4, jz + 4, 1.05 + (treeId % 3) * 0.12);
    addTreeInstance(-54 + ((treeId * 17) % 12) - 6, jz - 3, 1.15 + (treeId % 4) * 0.10);
    addTreeInstance(-82 + ((treeId * 19) % 16) - 8, jz + 2, 1.25 + (treeId % 3) * 0.14);
  }

  for (let z = -125; z <= 215; z += 12.5) {
    const jz = z + ((treeId * 5) % 7) - 3.5;
    if (z < -38 || z > 48) {
      addTreeInstance(24 + ((treeId * 9) % 8) - 4, jz, 0.95 + (treeId % 3) * 0.10);
    }
    addTreeInstance(42 + ((treeId * 11) % 8) - 4, jz, 1.05 + (treeId % 4) * 0.12);
    addTreeInstance(64 + ((treeId * 13) % 12) - 6, jz + 4, 1.18 + (treeId % 3) * 0.12);
    addTreeInstance(90 + ((treeId * 17) % 16) - 8, jz - 3, 1.26 + (treeId % 4) * 0.14);
  }

  // 12b. Broad Circuit Forest Distribution (Mountains, Switchbacks, Canyon Rim, Embankments)
  let attempt = 0;
  while (pineTrunkInst.length + leafyTrunkInst.length < treeCount && attempt < 8500) {
    attempt++;
    const a = attempt * 2.39996;
    const rad = 28 + ((attempt * 47) % 565);
    const tx = 165 + Math.cos(a) * rad * 1.04;
    const tz = 45 + Math.sin(a) * rad * 0.98;

    const grove = fbm3(tx * 0.0075 + 1.2, 0.5, tz * 0.0075 - 2.1, 2);
    if (grove < 0.28 && attempt % 3 !== 0) continue;

    const sc = 0.88 + ((attempt * 19) % 52) / 100;
    addTreeInstance(tx, tz, sc);
  }

  loadThinInstancedGlb(scene, worldRoot, 'pine_tree.glb', (name) => {
    if (name.includes('Trunk')) return pineTrunkInst;
    if (name.includes('Canopy')) return pineCanopyInst;
    return null;
  });
  loadThinInstancedGlb(scene, worldRoot, 'leafy_tree.glb', (name) => {
    if (name.includes('Trunk')) return leafyTrunkInst;
    if (name.includes('Canopy')) return leafyCanopyInst;
    return null;
  });

  // 12b. Coastal Fan Palms with Textured Bark & Arched Feathered Fronds
  const palmTrunkMesh = MeshBuilder.CreateCylinder(
    'palmTrunks',
    { diameterTop: 0.26, diameterBottom: 0.54, height: 7.0, tessellation: 8 },
    scene,
  );
  palmTrunkMesh.bakeTransformIntoVertices(Matrix.Translation(0, 2.9, 0));
  const palmTrunkMat = new PBRMaterial('palmTrunkMat', scene);
  palmTrunkMat.albedoTexture = barkTex.albedo;
  palmTrunkMat.bumpTexture = barkTex.bump;
  palmTrunkMat.albedoColor = Color3.FromHexString('#a38b74');
  palmTrunkMat.roughness = 0.9;
  palmTrunkMat.metallic = 0.02;
  palmTrunkMesh.material = palmTrunkMat;

  const fronds: Mesh[] = [];
  for (let i = 0; i < 8; i++) {
    const ang = (i / 8) * Math.PI * 2;
    const frond = MeshBuilder.CreateGround(
      `frond_${i}`,
      { width: 1.1, height: 3.1, subdivisions: 4 },
      scene,
    );
    const fp = frond.getVerticesData('position');
    if (fp) {
      for (let k = 0; k < fp.length; k += 3) {
        const fz = fp[k + 2] + 1.55;
        const t = Math.max(0, fz / 3.1);
        // Natural arch curve along frond length
        fp[k + 1] += Math.sin(t * Math.PI * 0.85) * 0.55 - t * t * 0.95;
        fp[k + 2] = fz;
      }
      frond.updateVerticesData('position', fp);
      const fNorms: number[] = [];
      const fIdx = frond.getIndices();
      if (fIdx) {
        VertexData.ComputeNormals(fp, fIdx, fNorms, { useRightHandedSystem: true });
        frond.updateVerticesData('normal', fNorms);
      }
    }
    frond.bakeTransformIntoVertices(Matrix.RotationY(ang));
    frond.bakeTransformIntoVertices(Matrix.Translation(0, 6.25, 0));
    fronds.push(frond);
  }
  const palmCrownMesh = Mesh.MergeMeshes(fronds, true, true, undefined, false, false)!;
  palmCrownMesh.name = 'palmCrowns';
  const palmCrownMat = new PBRMaterial('palmCrownMat', scene);
  palmCrownMat.albedoTexture = createPalmFrondTexture(scene, maxAniso);
  palmCrownMat.albedoColor = Color3.White();
  palmCrownMat.transparencyMode = PBRMaterial.PBRMATERIAL_ALPHATEST;
  palmCrownMat.alphaCutOff = 0.28;
  palmCrownMat.backFaceCulling = false;
  palmCrownMat.roughness = 0.72;
  palmCrownMat.metallic = 0.02;
  palmCrownMesh.material = palmCrownMat;

  const palmTrunkInst: Array<{ pos: Vector3; yaw: number; scale: Vector3 }> = [];
  const palmCrownInst: Array<{ pos: Vector3; yaw: number; scale: Vector3; color: [number, number, number] }> = [];
  let pAttempt = 0;
  while (palmTrunkInst.length < 48 && pAttempt < 600) {
    pAttempt++;
    const px = pAttempt < 6 ? -34 - (pAttempt % 3) * 7 : 365 + ((pAttempt * 41) % 240);
    const pz = pAttempt < 6 ? -65 - pAttempt * 9 : -255 + ((pAttempt * 59) % 235);
    const py = terrainSurfaceHeightAt(px, pz);
    if (py < WATER_LEVEL + 0.15 || py > 4.2) continue;
    if (distToRoadFast(px, pz) < 12.5) continue;
    const psc = 0.85 + ((pAttempt * 19) % 35) / 100;
    const pos = new Vector3(px, py - 0.12, pz);
    const yaw = pAttempt * 1.4;
    const scale = new Vector3(psc, psc, psc);
    palmTrunkInst.push({ pos, yaw, scale });
    palmCrownInst.push({
      pos,
      yaw,
      scale,
      color: hslToRgb(0.28 + (pAttempt % 5) * 0.015, 0.46, 0.44 + (pAttempt % 4) * 0.04),
    });
    addCylCol(`palmCol_${pAttempt}`, px, py + 3, pz, 0.34 * psc, 6);
  }
  applyThinInstances(palmTrunkMesh, palmTrunkInst);
  applyThinInstances(palmCrownMesh, palmCrownInst);

  // 13. Low-Poly Concrete Safety Barriers, W-Beam Steel Guardrails, Catch-Fencing, Chevron Signs & Distance Boards
  const guardrailInstances: Array<{ pos: Vector3; yaw: number }> = [];
  const wBeamInstances: Array<{ pos: Vector3; yaw: number }> = [];
  const catchFenceInstances: Array<{ pos: Vector3; yaw: number }> = [];
  const chevronInstances: Array<{ pos: Vector3; yaw: number }> = [];
  const railSamples = 640;

  for (let i = 0; i < railSamples; i++) {
    const t = i / railSamples;
    const p = getCurvePointAt(t);
    const tan = getCurveTangentAt(t);
    const tanPrev = getCurveTangentAt((t - 0.009 + 1) % 1);
    const tanNext = getCurveTangentAt((t + 0.009) % 1);
    const dxT = tanNext.x - tanPrev.x;
    const dzT = tanNext.z - tanPrev.z;
    const curvature = Math.hypot(dxT, dzT);
    if (curvature < 0.018) continue;
    if (isBridgeCorridor(p.x, p.z)) continue;
    if (Math.abs(p.x) < 28 && p.z > -38 && p.z < 48) continue;

    const rxDir = -tan.z;
    const rzDir = tan.x;
    const outerSide = dxT * rxDir + dzT * rzDir > 0 ? -1 : 1;
    const rx = p.x + rxDir * outerSide * (halfW + 1.28);
    const rz = p.z + rzDir * outerSide * (halfW + 1.28);
    const ry = groundHeightAt(rx, rz);
    const railYaw = Math.atan2(tan.x, tan.z);
    const barrierYaw = outerSide > 0 ? railYaw + Math.PI : railYaw;

    if (curvature < 0.044) {
      // Moderate curves & cliff approaches: low-poly W-beam steel guardrail
      wBeamInstances.push({ pos: new Vector3(rx, ry, rz), yaw: barrierYaw });
      addBoxCol(`wBeamCol_${i}`, rx, ry + 0.45, rz, 0.45, 0.95, 5.8, railYaw);
      continue;
    }

    guardrailInstances.push({ pos: new Vector3(rx, ry, rz), yaw: barrierYaw });
    addBoxCol(`railCol_${i}`, rx, ry + 0.6, rz, 0.65, 1.2, 5.2, railYaw);

    if (curvature > 0.056) {
      const fenceYaw = outerSide > 0 ? railYaw + Math.PI : railYaw;
      catchFenceInstances.push({ pos: new Vector3(rx, ry + 1.05, rz), yaw: fenceYaw });
    }

    if (curvature > 0.085 && i % 5 === 0) {
      const cx = p.x + rxDir * outerSide * (halfW + 2.5);
      const cz = p.z + rzDir * outerSide * (halfW + 2.5);
      const cy = groundHeightAt(cx, cz);
      chevronInstances.push({ pos: new Vector3(cx, cy, cz), yaw: Math.atan2(-tan.x, -tan.z) });
      addCylCol(`chevCol_${i}`, cx, cy + 1.2, cz, 0.25, 2.4);
    }
  }

  // Low-poly concrete safety barriers with embedded PATROCÍNIO & geometric decals generated via Blender CLI
  SceneLoader.ImportMeshAsync('', '/assets/models/', 'jersey_barrier_segment.glb', scene)
    .then((result) => {
      let bodyMesh: Mesh | null = null;
      let sponsorMesh: Mesh | null = null;
      for (const m of result.meshes) {
        if (m.name.includes('Body')) bodyMesh = m as Mesh;
        if (m.name.includes('Sponsor')) sponsorMesh = m as Mesh;
      }
      if (bodyMesh) {
        bodyMesh.computeWorldMatrix(true);
        bodyMesh.bakeTransformIntoVertices(bodyMesh.computeWorldMatrix(true));
        bodyMesh.parent = null;
        bodyMesh.position.set(0, 0, 0);
        bodyMesh.rotationQuaternion = null;
        bodyMesh.rotation.set(0, 0, 0);
        bodyMesh.scaling.set(1, 1, 1);
        bodyMesh.receiveShadows = true;
        if (bodyMesh.material && 'maxSimultaneousLights' in bodyMesh.material) {
          (bodyMesh.material as any).maxSimultaneousLights = 4;
        }
        applyThinInstances(bodyMesh, guardrailInstances);
      }
      if (sponsorMesh) {
        sponsorMesh.computeWorldMatrix(true);
        sponsorMesh.bakeTransformIntoVertices(sponsorMesh.computeWorldMatrix(true));
        sponsorMesh.parent = null;
        sponsorMesh.position.set(0, 0, 0);
        sponsorMesh.rotationQuaternion = null;
        sponsorMesh.rotation.set(0, 0, 0);
        sponsorMesh.scaling.set(1, 1, 1);
        sponsorMesh.receiveShadows = true;
        if (sponsorMesh.material && 'maxSimultaneousLights' in sponsorMesh.material) {
          (sponsorMesh.material as any).maxSimultaneousLights = 4;
        }
        applyThinInstances(sponsorMesh, guardrailInstances);
      }
    })
    .catch((err) => {
      console.error('Failed to load jersey_barrier_segment.glb from Blender:', err);
    });

  // Low-poly corrugated W-beam steel guardrails generated via Blender CLI
  SceneLoader.ImportMeshAsync('', '/assets/models/', 'guardrail_segment.glb', scene)
    .then((result) => {
      let beamMesh: Mesh | null = null;
      let postsMesh: Mesh | null = null;
      for (const m of result.meshes) {
        if (m.name.includes('Beam')) beamMesh = m as Mesh;
        if (m.name.includes('Posts')) postsMesh = m as Mesh;
      }
      if (beamMesh) {
        beamMesh.computeWorldMatrix(true);
        beamMesh.bakeTransformIntoVertices(beamMesh.computeWorldMatrix(true));
        beamMesh.parent = null;
        beamMesh.position.set(0, 0, 0);
        beamMesh.rotationQuaternion = null;
        beamMesh.rotation.set(0, 0, 0);
        beamMesh.scaling.set(1, 1, 1);
        beamMesh.receiveShadows = true;
        if (beamMesh.material && 'maxSimultaneousLights' in beamMesh.material) {
          (beamMesh.material as any).maxSimultaneousLights = 4;
        }
        applyThinInstances(beamMesh, wBeamInstances);
      }
      if (postsMesh) {
        postsMesh.computeWorldMatrix(true);
        postsMesh.bakeTransformIntoVertices(postsMesh.computeWorldMatrix(true));
        postsMesh.parent = null;
        postsMesh.position.set(0, 0, 0);
        postsMesh.rotationQuaternion = null;
        postsMesh.rotation.set(0, 0, 0);
        postsMesh.scaling.set(1, 1, 1);
        postsMesh.receiveShadows = true;
        if (postsMesh.material && 'maxSimultaneousLights' in postsMesh.material) {
          (postsMesh.material as any).maxSimultaneousLights = 4;
        }
        applyThinInstances(postsMesh, wBeamInstances);
      }
    })
    .catch((err) => {
      console.error('Failed to load guardrail_segment.glb from Blender:', err);
    });

  // Modular low-poly 3D diamond-lattice catch-fence bays generated via Blender CLI
  SceneLoader.ImportMeshAsync('', '/assets/models/', 'catch_fence_segment.glb', scene)
    .then((result) => {
      let frameMesh: Mesh | null = null;
      let latticeMesh: Mesh | null = null;
      for (const m of result.meshes) {
        if (m.name.includes('Frame')) frameMesh = m as Mesh;
        if (m.name.includes('Lattice') || m.name.includes('Screen')) latticeMesh = m as Mesh;
      }
      if (frameMesh) {
        frameMesh.computeWorldMatrix(true);
        frameMesh.bakeTransformIntoVertices(frameMesh.computeWorldMatrix(true));
        frameMesh.parent = null;
        frameMesh.position.set(0, 0, 0);
        frameMesh.rotationQuaternion = null;
        frameMesh.rotation.set(0, 0, 0);
        frameMesh.scaling.set(1, 1, 1);
        frameMesh.receiveShadows = true;
        if (frameMesh.material && 'maxSimultaneousLights' in frameMesh.material) {
          (frameMesh.material as any).maxSimultaneousLights = 4;
        }
        applyThinInstances(frameMesh, catchFenceInstances);
      }
      if (latticeMesh) {
        latticeMesh.computeWorldMatrix(true);
        latticeMesh.bakeTransformIntoVertices(latticeMesh.computeWorldMatrix(true));
        latticeMesh.parent = null;
        latticeMesh.position.set(0, 0, 0);
        latticeMesh.rotationQuaternion = null;
        latticeMesh.rotation.set(0, 0, 0);
        latticeMesh.scaling.set(1, 1, 1);
        latticeMesh.receiveShadows = true;
        if (latticeMesh.material && 'maxSimultaneousLights' in latticeMesh.material) {
          (latticeMesh.material as any).maxSimultaneousLights = 4;
        }
        applyThinInstances(latticeMesh, catchFenceInstances);
      }
    })
    .catch((err) => {
      console.error('Failed to load catch_fence_segment.glb from Blender:', err);
    });

  const chevPostMesh = MeshBuilder.CreateCylinder(
    'chevPosts',
    { diameterTop: 0.1, diameterBottom: 0.12, height: 2.2, tessellation: 6 },
    scene,
  );
  chevPostMesh.bakeTransformIntoVertices(Matrix.Translation(0, 1.1, 0));
  chevPostMesh.material = steelMat;
  applyThinInstances(chevPostMesh, chevronInstances);

  const chevPanelMesh = MeshBuilder.CreateBox('chevPanels', { width: 1.4, height: 1.05, depth: 0.08 }, scene);
  chevPanelMesh.bakeTransformIntoVertices(Matrix.Translation(0, 1.9, 0));
  const chevTex = createChevronTexture(scene, maxAniso);
  const chevMat = new PBRMaterial('chevMat', scene);
  chevMat.albedoTexture = chevTex;
  chevMat.emissiveTexture = chevTex;
  chevMat.emissiveColor = new Color3(0.28, 0.28, 0.28);
  chevMat.roughness = 0.4;
  chevMat.metallic = 0.05;
  chevPanelMesh.material = chevMat;
  applyThinInstances(chevPanelMesh, chevronInstances);

  const addDistanceBoard = (x: number, z: number, rotY: number, label: string) => {
    const grp = new TransformNode(`distBoard_${label}_${z}`, scene);
    grp.parent = worldRoot;
    const gy = groundHeightAt(x, z);
    grp.position.set(x, gy, z);
    grp.rotationQuaternion = Quaternion.RotationYawPitchRoll(rotY, 0, 0);
    const pst = MeshBuilder.CreateCylinder(
      `dPst_${label}_${z}`,
      { diameterTop: 0.1, diameterBottom: 0.12, height: 2.4, tessellation: 6 },
      scene,
    );
    pst.parent = grp;
    pst.position.set(0, 1.2, 0);
    pst.material = steelMat;

    const bMat = new PBRMaterial(`dMat_${label}_${z}`, scene);
    bMat.albedoTexture = createDistanceBoardTexture(scene, label, maxAniso);
    bMat.roughness = 0.42;
    bMat.metallic = 0.05;
    const brd = MeshBuilder.CreateBox(`dBrd_${label}_${z}`, { width: 0.95, height: 1.3, depth: 0.08 }, scene);
    brd.parent = grp;
    brd.position.set(0, 2.1, 0);
    brd.material = bMat;
    addCylCol(`distCol_${label}_${z}`, x, gy + 1.2, z, 0.25, 2.4);
  };

  addDistanceBoard(-9.8, 115, Math.PI, '150');
  addDistanceBoard(-9.8, 130, Math.PI, '100');
  addDistanceBoard(-9.8, 145, Math.PI, '50');
  if (northBridgeSample) {
    for (const [dtBack, lbl] of [
      [0.011, '150'],
      [0.006, '100'],
    ] as Array<[number, string]>) {
      const tb = (northBridgeSample.t - dtBack + 1) % 1;
      const bp = getCurvePointAt(tb);
      const bt = getCurveTangentAt(tb);
      addDistanceBoard(
        bp.x + -bt.z * (halfW + 1.8),
        bp.z + bt.x * (halfW + 1.8),
        Math.atan2(-bt.x, -bt.z),
        lbl,
      );
    }
  }

  // 14. Trackside Racing Flags & Reflective Highway Bollards
  const flagPoleMesh = MeshBuilder.CreateCylinder(
    'flagPoles',
    { diameterTop: 0.07, diameterBottom: 0.1, height: 5.2, tessellation: 6 },
    scene,
  );
  flagPoleMesh.bakeTransformIntoVertices(Matrix.Translation(0, 2.6, 0));
  flagPoleMesh.material = aluminumMat;

  const flagBannerMesh = MeshBuilder.CreateBox('flagBanners', { width: 0.04, height: 2.5, depth: 0.78 }, scene);
  flagBannerMesh.bakeTransformIntoVertices(Matrix.Translation(0, 3.85, 0.42));
  const flagMat = new PBRMaterial('flagMat', scene);
  flagMat.albedoColor = Color3.White();
  flagMat.roughness = 0.55;
  flagMat.metallic = 0.02;
  flagBannerMesh.material = flagMat;

  const flagInst: Array<{ pos: Vector3; yaw: number; color: [number, number, number] }> = [];
  for (let i = 0; i < 48; i++) {
    const t = (0.02 + (i / 48) * 0.96) % 1;
    const p = getCurvePointAt(t);
    if (isBridgeCorridor(p.x, p.z)) continue;
    const tan = getCurveTangentAt(t);
    const side = i % 2 === 0 ? 1 : -1;
    const fx = p.x + -tan.z * side * (halfW + 3.2);
    const fz = p.z + tan.x * side * (halfW + 3.2);
    const fy = groundHeightAt(fx, fz);
    const col: [number, number, number] =
      i % 3 === 0 ? [0.78, 0.12, 0.12] : i % 3 === 1 ? [0.92, 0.48, 0.04] : [0.92, 0.94, 0.96];
    flagInst.push({ pos: new Vector3(fx, fy, fz), yaw: Math.atan2(tan.x, tan.z), color: col });
    addCylCol(`flagCol_${i}`, fx, fy + 2, fz, 0.22, 4);
  }
  applyThinInstances(flagPoleMesh, flagInst);
  applyThinInstances(flagBannerMesh, flagInst);

  const bolMesh = MeshBuilder.CreateCylinder(
    'bollards',
    { diameterTop: 0.14, diameterBottom: 0.18, height: 0.95, tessellation: 6 },
    scene,
  );
  bolMesh.bakeTransformIntoVertices(Matrix.Translation(0, 0.475, 0));
  const bolMat = new PBRMaterial('bolMat', scene);
  bolMat.albedoColor = Color3.FromHexString('#1e293b');
  bolMat.roughness = 0.7;
  bolMat.metallic = 0.1;
  bolMesh.material = bolMat;

  const bolCapMesh = MeshBuilder.CreateCylinder(
    'bollardCaps',
    { diameter: 0.15, height: 0.16, tessellation: 6 },
    scene,
  );
  bolCapMesh.bakeTransformIntoVertices(Matrix.Translation(0, 0.8, 0));
  bolCapMesh.material = bridgeAmberMat;

  const bolInst: Array<{ pos: Vector3 }> = [];
  for (let i = 0; i < 180; i++) {
    const t = i / 180;
    const p = getCurvePointAt(t);
    if (isBridgeCorridor(p.x, p.z)) continue;
    const tan = getCurveTangentAt(t);
    const side = i % 2 === 0 ? 1 : -1;
    const bx = p.x + -tan.z * side * (halfW + 1.15);
    const bz = p.z + tan.x * side * (halfW + 1.15);
    const by = groundHeightAt(bx, bz);
    bolInst.push({ pos: new Vector3(bx, by, bz) });
    addCylCol(`bolCol_${i}`, bx, by + 0.5, bz, 0.16, 1.0);
  }
  applyThinInstances(bolMesh, bolInst);
  applyThinInstances(bolCapMesh, bolInst);

  // 15. Streamlined 1970 Art-Deco "HEMI 426 DINER" & Vintage Gas Pumps (-22, z=-78)
  const diner = new TransformNode('DinerStop', scene);
  diner.parent = worldRoot;
  const dinerY = groundHeightAt(-22, -78);
  diner.position.set(-22, dinerY, -78);
  diner.rotationQuaternion = Quaternion.RotationYawPitchRoll(Math.PI * 0.5, 0, 0);

  const apron = MeshBuilder.CreateBox('dinerApron', { width: 18, height: 0.5, depth: 16 }, scene);
  apron.parent = diner;
  apron.position.set(0, -0.08, 0);
  apron.material = concreteMat;
  apron.receiveShadows = true;

  // Streamlined ribbed stainless steel diner body
  const dinerMat = new PBRMaterial('dinerMat', scene);
  dinerMat.albedoColor = Color3.FromHexString('#d8e0e8');
  dinerMat.roughness = 0.28;
  dinerMat.metallic = 0.65;

  const dinerBody = MeshBuilder.CreateBox('dinerBody', { width: 12.0, height: 3.8, depth: 6.8 }, scene);
  dinerBody.parent = diner;
  dinerBody.position.set(0, 2.0, -3.8);
  dinerBody.material = dinerMat;
  addBoxCol('dinerBodyCol', -25.8, dinerY + 2.0, -78, 6.8, 4.2, 12.0);

  // Ribbed stainless steel accent trim bands
  for (let yb = 0.5; yb <= 3.4; yb += 0.95) {
    const strip = MeshBuilder.CreateBox(`dinerRib_${yb}`, { width: 12.1, height: 0.12, depth: 6.9 }, scene);
    strip.parent = diner;
    strip.position.set(0, yb, -3.8);
    strip.material = redTrimMat;
  }

  // Glowing panoramic diner windows with warm interior booth lighting
  const dinerWinMat = new PBRMaterial('dinerWinMat', scene);
  dinerWinMat.albedoColor = Color3.FromHexString('#fef08a');
  dinerWinMat.emissiveColor = Color3.FromHexString('#f59e0b');
  dinerWinMat.roughness = 0.18;
  dinerWinMat.metallic = 0.1;

  const dinerWin = MeshBuilder.CreateBox('dinerWin', { width: 10.2, height: 1.5, depth: 0.18 }, scene);
  dinerWin.parent = diner;
  dinerWin.position.set(0, 2.0, -0.35);
  dinerWin.material = dinerWinMat;

  const dinerCanopy = MeshBuilder.CreateBox('dinerCanopy', { width: 14.2, height: 0.38, depth: 6.8 }, scene);
  dinerCanopy.parent = diner;
  dinerCanopy.position.set(0, 4.0, 2.4);
  dinerCanopy.material = redTrimMat;

  // Canopy support columns
  for (const cx of [-5.6, 5.6]) {
    const col = MeshBuilder.CreateCylinder(`dinerCol_${cx}`, { diameter: 0.32, height: 4.0, tessellation: 10 }, scene);
    col.parent = diner;
    col.position.set(cx, 2.0, 2.4);
    col.material = aluminumMat;
    addCylCol(`dinerColPhys_${cx}`, -19.6, dinerY + 2.0, -78 - cx, 0.25, 4.0);
  }

  // Dual vintage 1970s twin-globe gas pumps with price dials & hoses
  for (const px of [-2.4, 2.4]) {
    const pumpBase = MeshBuilder.CreateBox(`dinerPumpBase_${px}`, { width: 0.85, height: 1.8, depth: 0.65 }, scene);
    pumpBase.parent = diner;
    pumpBase.position.set(px, 1.0, 2.4);
    pumpBase.material = redTrimMat;

    // Glowing glass brand globe atop pump
    const globe = MeshBuilder.CreateSphere(`dinerGlobe_${px}`, { diameter: 0.44, segments: 8 }, scene);
    globe.parent = pumpBase;
    globe.position.set(0, 1.15, 0);
    globe.material = bridgeAmberMat;

    const dial = MeshBuilder.CreateBox(`dinerDial_${px}`, { width: 0.55, height: 0.45, depth: 0.72 }, scene);
    dial.parent = pumpBase;
    dial.position.set(0, 0.42, 0);
    dial.material = bridgeAmberMat;
    addCylCol(`dinerPumpPhys_${px}`, -19.6, dinerY + 1.0, -78 - px, 0.55, 2.2);
  }

  const dinerSignTex = createSignTexture(
    scene,
    'dinerSignTex',
    'HEMI 426 DINER',
    'COMBUSTÍVEL 98 OCTANAS · LANCHES 24H',
    '#991b1b',
    maxAniso,
  );
  const dinerSignMat = new PBRMaterial('dinerSignMat', scene);
  dinerSignMat.albedoTexture = dinerSignTex;
  dinerSignMat.emissiveTexture = dinerSignTex;
  dinerSignMat.emissiveColor = new Color3(0.55, 0.55, 0.55);
  dinerSignMat.roughness = 0.32;
  const dinerSign = MeshBuilder.CreateBox('dinerSign', { width: 8.2, height: 1.6, depth: 0.28 }, scene);
  dinerSign.parent = diner;
  dinerSign.position.set(0, 5.2, 2.4);
  dinerSign.material = dinerSignMat;

  // 16. Serra do Canyon Summit Overlook Timber Deck (x=240, z=526)
  const overlook = new TransformNode('OverlookDeck', scene);
  overlook.parent = worldRoot;
  const overlookY = groundHeightAt(240, 526);
  overlook.position.set(240, overlookY, 526);
  const woodMat = new PBRMaterial('woodMat', scene);
  woodMat.albedoColor = Color3.FromHexString('#5c3a24');
  woodMat.roughness = 0.88;
  woodMat.metallic = 0.02;

  const deck = MeshBuilder.CreateBox('overlookDeck', { width: 15.0, height: 0.38, depth: 7.2 }, scene);
  deck.parent = overlook;
  deck.position.set(0, 0.2, 0);
  deck.material = woodMat;
  deck.receiveShadows = true;

  // Timber handrails & balusters
  for (let rx = -6.8; rx <= 6.8; rx += 1.7) {
    const rPost = MeshBuilder.CreateBox(`rPost_${rx}`, { width: 0.16, height: 1.25, depth: 0.16 }, scene);
    rPost.parent = overlook;
    rPost.position.set(rx, 0.9, 3.4);
    rPost.material = woodMat;
  }
  const topRail = MeshBuilder.CreateBox('overlookRail', { width: 14.4, height: 0.14, depth: 0.18 }, scene);
  topRail.parent = overlook;
  topRail.position.set(0, 1.48, 3.4);
  topRail.material = woodMat;

  // Tourist coin observation telescope
  const telescope = new TransformNode('telescope', scene);
  telescope.parent = overlook;
  telescope.position.set(0, 0.4, 2.8);

  const scopePole = MeshBuilder.CreateCylinder('scopePole', { diameter: 0.16, height: 1.2, tessellation: 8 }, scene);
  scopePole.parent = telescope;
  scopePole.position.set(0, 0.6, 0);
  scopePole.material = aluminumMat;

  const scopeHead = MeshBuilder.CreateCylinder('scopeHead', { diameter: 0.22, height: 0.75, tessellation: 8 }, scene);
  scopeHead.bakeTransformIntoVertices(Matrix.RotationX(Math.PI * 0.45));
  scopeHead.parent = telescope;
  scopeHead.position.set(0, 1.25, 0.15);
  scopeHead.material = steelMat;

  const miranteMat = new PBRMaterial('miranteMat', scene);
  miranteMat.albedoTexture = createSignTexture(
    scene,
    'miranteTex',
    'MIRANTE DO CANYON',
    'PONTO PANORÂMICO 720m · VISTA DA BAÍA',
    '#14532d',
    maxAniso,
  );
  miranteMat.roughness = 0.4;
  const miranteSign = MeshBuilder.CreateBox('miranteSign', { width: 6.8, height: 1.9, depth: 0.25 }, scene);
  miranteSign.parent = overlook;
  miranteSign.position.set(0, 2.6, -3.0);
  miranteSign.material = miranteMat;

  for (const sx of [-2.6, 2.6]) {
    const sPost = MeshBuilder.CreateBox(`sPost_${sx}`, { width: 0.22, height: 2.8, depth: 0.22 }, scene);
    sPost.parent = overlook;
    sPost.position.set(sx, 1.5, -3.0);
    sPost.material = woodMat;
  }
  addBoxCol('overlookCol', 240, overlookY + 1.5, 526, 15.0, 4.5, 7.2);

  // 17. Coastal Bay Wooden Pier, Moored Sailboat & Spiral Striped Lighthouse
  const pier = new TransformNode('CoastalPier', scene);
  pier.parent = worldRoot;
  pier.position.set(422, WATER_LEVEL, -140);
  const pierDeck = MeshBuilder.CreateBox('pierDeck', { width: 26, height: 0.32, depth: 4.2 }, scene);
  pierDeck.parent = pier;
  pierDeck.position.set(11, 0.75, 0);
  pierDeck.material = woodMat;

  for (let px = 0; px <= 22; px += 4.2) {
    for (const pz of [-1.8, 1.8]) {
      const piling = MeshBuilder.CreateCylinder(
        `piling_${px}_${pz}`,
        { diameterTop: 0.34, diameterBottom: 0.38, height: 3.4, tessellation: 8 },
        scene,
      );
      piling.parent = pier;
      piling.position.set(px, -0.4, pz);
      piling.material = woodMat;
    }
  }

  const dockLantern = MeshBuilder.CreateSphere('dockLantern', { diameter: 0.48, segments: 8 }, scene);
  dockLantern.parent = pier;
  dockLantern.position.set(23.5, 1.8, 1.6);
  dockLantern.material = bridgeAmberMat;

  // Moored Sailboat
  const boat = new TransformNode('Sailboat', scene);
  boat.parent = worldRoot;
  boat.position.set(460, WATER_LEVEL, -124);
  boat.rotationQuaternion = Quaternion.RotationYawPitchRoll(0.45, 0, 0);
  const whiteMat = new PBRMaterial('whiteBoatMat', scene);
  whiteMat.albedoColor = Color3.FromHexString('#f1f5f9');
  whiteMat.roughness = 0.38;
  whiteMat.metallic = 0.08;

  const hull = MeshBuilder.CreateBox('boatHull', { width: 2.8, height: 0.95, depth: 8.2 }, scene);
  hull.parent = boat;
  hull.position.set(0, 0.28, 0);
  hull.material = whiteMat;

  const boatStripe = MeshBuilder.CreateBox('boatStripe', { width: 2.88, height: 0.2, depth: 8.25 }, scene);
  boatStripe.parent = boat;
  boatStripe.position.set(0, 0.52, 0);
  boatStripe.material = redTrimMat;

  const cabin = MeshBuilder.CreateBox('boatCabin', { width: 1.8, height: 0.7, depth: 3.0 }, scene);
  cabin.parent = boat;
  cabin.position.set(0, 0.95, -0.4);
  cabin.material = whiteMat;

  const mast = MeshBuilder.CreateCylinder(
    'boatMast',
    { diameterTop: 0.12, diameterBottom: 0.18, height: 8.8, tessellation: 8 },
    scene,
  );
  mast.parent = boat;
  mast.position.set(0, 5.1, 0.2);
  mast.material = aluminumMat;

  const sailMat = new PBRMaterial('sailMat', scene);
  sailMat.albedoColor = Color3.FromHexString('#fef3c7');
  sailMat.roughness = 0.78;
  sailMat.backFaceCulling = false;
  const sailMesh = new Mesh('boatSail', scene);
  sailMesh.parent = boat;
  const sailVd = new VertexData();
  sailVd.positions = [0, 1.8, 0.15, 0, 8.6, 0.15, 0, 2.0, -3.2];
  sailVd.indices = [0, 1, 2];
  const sailNorm: number[] = [];
  VertexData.ComputeNormals(sailVd.positions, sailVd.indices, sailNorm, { useRightHandedSystem: true });
  sailVd.normals = sailNorm;
  sailVd.applyToMesh(sailMesh, false);
  sailMesh.material = sailMat;

  // Coastal Lighthouse (x=585, z=-195)
  const lhBaseY = terrainSurfaceHeightAt(585, -195);
  const lighthouse = new TransformNode('Lighthouse', scene);
  lighthouse.parent = worldRoot;
  lighthouse.position.set(585, lhBaseY, -195);

  const lhStone = MeshBuilder.CreateCylinder('lhStone', { diameterTop: 6.8, diameterBottom: 8.8, height: 3.6, tessellation: 8 }, scene);
  lhStone.parent = lighthouse;
  lhStone.position.set(0, 0.6, 0);
  lhStone.material = concreteMat;

  const lhLower = MeshBuilder.CreateCylinder('lhLower', { diameterTop: 4.4, diameterBottom: 5.6, height: 6.8, tessellation: 14 }, scene);
  lhLower.parent = lighthouse;
  lhLower.position.set(0, 5.6, 0);
  lhLower.material = whiteMat;

  const lhBand = MeshBuilder.CreateCylinder('lhBand', { diameterTop: 3.6, diameterBottom: 4.4, height: 5.4, tessellation: 14 }, scene);
  lhBand.parent = lighthouse;
  lhBand.position.set(0, 11.6, 0);
  lhBand.material = redTrimMat;

  const lhUpper = MeshBuilder.CreateCylinder('lhUpper', { diameterTop: 3.1, diameterBottom: 3.6, height: 3.8, tessellation: 14 }, scene);
  lhUpper.parent = lighthouse;
  lhUpper.position.set(0, 16.2, 0);
  lhUpper.material = whiteMat;

  const lhLantern = MeshBuilder.CreateCylinder('lhLantern', { diameter: 2.5, height: 2.2, tessellation: 12 }, scene);
  lhLantern.parent = lighthouse;
  lhLantern.position.set(0, 19.1, 0);
  lhLantern.material = bridgeAmberMat;

  const lhCap = MeshBuilder.CreateCylinder('lhCap', { diameterTop: 0, diameterBottom: 3.2, height: 1.8, tessellation: 12 }, scene);
  lhCap.parent = lighthouse;
  lhCap.position.set(0, 20.9, 0);
  lhCap.material = redTrimMat;
  addCylCol('lighthouseCol', 585, lhBaseY + 6, -195, 4.0, 13);

  // 18. ThinInstanced Low-Poly Rocks/Boulders, Bush Shrubs & Grass Tufts generated via Blender CLI
  const boulderInst: Array<{ pos: Vector3; yaw: number; scale: Vector3; color: [number, number, number] }> = [];
  let bAttempt = 0;
  const maxBoulders = isMobile ? 120 : 180;
  while (boulderInst.length < maxBoulders && bAttempt < 1400) {
    bAttempt++;
    const ang = bAttempt * 2.39996;
    const rad = 28 + ((bAttempt * 67) % 500);
    const bx = 165 + Math.cos(ang) * rad * 1.03;
    const bz = 45 + Math.sin(ang) * rad * 0.96;
    if (bx > -38 && bx < 28 && Math.abs(bz) < 44) continue;
    const by = terrainSurfaceHeightAt(bx, bz);
    if (by < WATER_LEVEL + 0.35) continue;
    if (distToRoadFast(bx, bz) < 11.4) continue;
    const bs = 0.55 + ((bAttempt * 19) % 120) / 100;
    boulderInst.push({
      pos: new Vector3(bx, by - 0.12 * bs, bz),
      yaw: bAttempt * 0.85,
      scale: new Vector3(bs * 1.15, bs * 0.86, bs),
      color: [0.88 + (bAttempt % 5) * 0.03, 0.89 + (bAttempt % 4) * 0.03, 0.90 + (bAttempt % 6) * 0.025],
    });
    addCylCol(`boulderCol_${bAttempt}`, bx, by + 0.6, bz, 1.05 * bs, 1.6);
  }

  for (let i = 0; i < 42; i++) {
    const t = (i * 0.0238 + 0.03) % 1;
    const p = getCurvePointAt(t);
    const tan = getCurveTangentAt(t);
    const side = i % 2 === 0 ? 1 : -1;
    const distLat = halfW + 4.0 + (i % 3) * 1.6;
    const bx = p.x + -tan.z * side * distLat;
    const bz = p.z + tan.x * side * distLat;
    const by = terrainSurfaceHeightAt(bx, bz);
    if (
      by > WATER_LEVEL + 0.4 &&
      !isBridgeCorridor(bx, bz) &&
      !(bx > -38 && bx < 28 && Math.abs(bz) < 44) &&
      distToRoadFast(bx, bz) >= 11.0
    ) {
      const bs = 0.52 + (i % 4) * 0.22;
      boulderInst.push({
        pos: new Vector3(bx, by - 0.12 * bs, bz),
        yaw: i * 0.92,
        scale: new Vector3(bs * 1.25, bs * 0.90, bs * 1.05),
        color: [0.88 + (i % 4) * 0.035, 0.89 + (i % 5) * 0.03, 0.90 + (i % 3) * 0.03],
      });
      addCylCol(`roadsideBoulderCol_${i}`, bx, by + 0.5, bz, 0.95 * bs, 1.4);
    }
  }
  loadThinInstancedGlb(scene, worldRoot, 'rock_boulder.glb', () => boulderInst);

  const shrubInst: Array<{ pos: Vector3; yaw: number; scale: Vector3; color: [number, number, number] }> = [];
  let sAttempt = 0;
  const maxShrubs = isMobile ? 280 : 480;

  for (let z = -120; z <= 210; z += 15.0) {
    const sz = z + ((sAttempt * 5) % 9) - 4.5;
    const sx = -18.5 - (sAttempt % 4) * 4.2;
    const sy = terrainSurfaceHeightAt(sx, sz);
    if (sy > WATER_LEVEL + 0.35) {
      const ss = 0.78 + (sAttempt % 4) * 0.14;
      shrubInst.push({
        pos: new Vector3(sx, sy - 0.06 * ss, sz),
        yaw: sAttempt * 1.35,
        scale: new Vector3(ss * 1.08, ss * 0.92, ss * 1.08),
        color: [0.88 + (sAttempt % 5) * 0.04, 0.92 + (sAttempt % 4) * 0.035, 0.84 + (sAttempt % 3) * 0.04],
      });
    }
    sAttempt++;
  }

  while (shrubInst.length < maxShrubs && sAttempt < 3800) {
    sAttempt++;
    const ang = sAttempt * 2.39996 + 0.8;
    const rad = 20 + ((sAttempt * 43) % 535);
    const sx = 165 + Math.cos(ang) * rad * 1.03;
    const sz = 45 + Math.sin(ang) * rad * 0.97;
    if (sx > -28 && sx < 6 && Math.abs(sz) < 40) continue;
    const sy = terrainSurfaceHeightAt(sx, sz);
    if (sy < WATER_LEVEL + 0.45) continue;
    if (distToRoadFast(sx, sz) < 11.2) continue;
    const ss = 0.70 + ((sAttempt * 23) % 75) / 100;
    shrubInst.push({
      pos: new Vector3(sx, sy - 0.06 * ss, sz),
      yaw: sAttempt * 1.3,
      scale: new Vector3(ss * 1.08, ss * 0.90, ss * 1.08),
      color: [0.86 + (sAttempt % 6) * 0.035, 0.90 + (sAttempt % 5) * 0.035, 0.82 + (sAttempt % 4) * 0.04],
    });
  }

  for (let i = 0; i < 140; i++) {
    const t = (i * 0.0071 + 0.015) % 1;
    const p = getCurvePointAt(t);
    const tan = getCurveTangentAt(t);
    const side = i % 2 === 0 ? 1 : -1;
    const distLat = halfW + 2.8 + (i % 5) * 1.4;
    const sx = p.x + -tan.z * side * distLat;
    const sz = p.z + tan.x * side * distLat;
    const sy = terrainSurfaceHeightAt(sx, sz);
    if (
      sy > WATER_LEVEL + 0.25 &&
      !isBridgeCorridor(sx, sz) &&
      !(sx > -28 && sx < 6 && Math.abs(sz) < 40) &&
      distToRoadFast(sx, sz) >= 10.2
    ) {
      const ss = 0.62 + (i % 5) * 0.14;
      shrubInst.push({
        pos: new Vector3(sx, sy - 0.06 * ss, sz),
        yaw: i * 1.25,
        scale: new Vector3(ss * 1.06, ss * 0.88, ss * 1.06),
        color: [0.88 + (i % 5) * 0.035, 0.92 + (i % 4) * 0.03, 0.84 + (i % 3) * 0.04],
      });
    }
  }
  loadThinInstancedGlb(scene, worldRoot, 'bush_shrub.glb', () => shrubInst);

  const grassInst: Array<{ pos: Vector3; yaw: number; scale: Vector3; color: [number, number, number] }> = [];
  for (let z = -125; z <= 215; z += 6.4) {
    for (let lx = -14.2; lx >= -32; lx -= 5.8) {
      const jz = z + ((Math.abs(lx) * 7 + z * 3) % 5) - 2.5;
      const jx = lx + ((z * 11) % 4) - 2.0;
      const gy = terrainSurfaceHeightAt(jx, jz);
      if (gy > WATER_LEVEL + 0.25) {
        const gs = 0.85 + ((z * 13 + lx * 7) % 35) / 100;
        grassInst.push({
          pos: new Vector3(jx, gy - 0.03, jz),
          yaw: (z * 1.7 + lx) % (Math.PI * 2),
          scale: new Vector3(gs * 1.15, gs, gs * 1.15),
          color: [0.90 + ((z * 3) % 5) * 0.035, 0.95 + ((z * 7) % 4) * 0.03, 0.85 + ((z * 5) % 3) * 0.04],
        });
      }
    }
    if (z < -32 || z > 42) {
      const rx = 13.2 + ((z * 5) % 4) * 1.1;
      const rz = z + ((z * 7) % 3) - 1.5;
      const gy = terrainSurfaceHeightAt(rx, rz);
      if (gy > WATER_LEVEL + 0.25) {
        const gs = 0.80 + ((z * 17) % 30) / 100;
        grassInst.push({
          pos: new Vector3(rx, gy - 0.03, rz),
          yaw: z * 1.4,
          scale: new Vector3(gs * 1.15, gs, gs * 1.15),
          color: [0.90 + ((z * 5) % 4) * 0.035, 0.94 + ((z * 3) % 4) * 0.03, 0.86 + ((z * 7) % 3) * 0.035],
        });
      }
    }
  }

  const vergeGrassCount = isMobile ? 450 : 900;
  for (let i = 0; i < vergeGrassCount; i++) {
    const t = (i / vergeGrassCount + (i % 7) * 0.0006) % 1;
    const p = getCurvePointAt(t);
    const tan = getCurveTangentAt(t);
    const side = i % 2 === 0 ? 1 : -1;
    const distLat = halfW + 1.6 + (i % 5) * 0.85;
    const gx = p.x + -tan.z * side * distLat;
    const gz = p.z + tan.x * side * distLat;
    if (isBridgeCorridor(gx, gz)) continue;
    if (gx > -28 && gx < 6 && Math.abs(gz) < 38) continue;
    const gy = terrainSurfaceHeightAt(gx, gz);
    if (gy < WATER_LEVEL + 0.2) continue;
    if (distToRoadFast(gx, gz) < 8.6) continue;
    const gs = 0.78 + ((i * 19) % 55) / 100;
    grassInst.push({
      pos: new Vector3(gx, gy - 0.03, gz),
      yaw: i * 1.7,
      scale: new Vector3(gs * 1.15, gs, gs * 1.15),
      color: [0.88 + (i % 6) * 0.03, 0.93 + (i % 5) * 0.03, 0.84 + (i % 4) * 0.035],
    });
  }

  const meadowCount = isMobile ? 160 : 300;
  for (let m = 0; m < meadowCount; m++) {
    const ang = m * 2.39996 + 1.2;
    const rad = 24 + ((m * 37) % 520);
    const mx = 165 + Math.cos(ang) * rad * 1.02;
    const mz = 45 + Math.sin(ang) * rad * 0.98;
    if (mx > -28 && mx < 6 && Math.abs(mz) < 38) continue;
    const my = terrainSurfaceHeightAt(mx, mz);
    if (my < WATER_LEVEL + 0.3) continue;
    if (distToRoadFast(mx, mz) < 11.5) continue;
    const ms = 0.82 + ((m * 23) % 55) / 100;
    grassInst.push({
      pos: new Vector3(mx, my - 0.03, mz),
      yaw: m * 1.45,
      scale: new Vector3(ms * 1.2, ms, ms * 1.2),
      color: [0.89 + (m % 5) * 0.03, 0.94 + (m % 4) * 0.03, 0.85 + (m % 3) * 0.04],
    });
  }
  loadThinInstancedGlb(scene, worldRoot, 'grass_tuft.glb', () => grassInst);

  // 19. Roadside Delineators (Flexible white highway guide posts with amber reflectors)
  const delinPostMesh = MeshBuilder.CreateCylinder(
    'delinPosts',
    { diameter: 0.08, height: 1.1, tessellation: 6 },
    scene,
  );
  delinPostMesh.bakeTransformIntoVertices(Matrix.Translation(0, 0.55, 0));
  const delinMat = new PBRMaterial('delinMat', scene);
  delinMat.albedoColor = Color3.FromHexString('#e2e8f0');
  delinMat.roughness = 0.45;
  delinMat.metallic = 0.1;
  delinPostMesh.material = delinMat;

  const delinRefMesh = MeshBuilder.CreateCylinder(
    'delinReflectors',
    { diameter: 0.086, height: 0.18, tessellation: 6 },
    scene,
  );
  delinRefMesh.bakeTransformIntoVertices(Matrix.Translation(0, 0.88, 0));
  const delinRefMat = new PBRMaterial('delinRefMat', scene);
  delinRefMat.albedoColor = Color3.FromHexString('#fbbf24');
  delinRefMat.emissiveColor = Color3.FromHexString('#f59e0b');
  delinRefMat.roughness = 0.2;
  delinRefMat.metallic = 0.1;
  delinRefMesh.material = delinRefMat;

  const delinInstances: Array<{ pos: Vector3; yaw: number }> = [];
  const delinCount = 135;
  for (let i = 0; i < delinCount; i++) {
    const t = i / delinCount;
    const p = getCurvePointAt(t);
    const tan = getCurveTangentAt(t);
    if (isBridgeCorridor(p.x, p.z)) continue;
    if (Math.abs(p.x) < 22 && p.z > -40 && p.z < 55) continue;
    const side = i % 2 === 0 ? 1 : -1;
    const rxDir = -tan.z;
    const rzDir = tan.x;
    const dx = p.x + rxDir * side * (halfW + 1.6);
    const dz = p.z + rzDir * side * (halfW + 1.6);
    const dy = groundHeightAt(dx, dz);
    delinInstances.push({ pos: new Vector3(dx, dy, dz), yaw: 0 });
  }
  applyThinInstances(delinPostMesh, delinInstances);
  applyThinInstances(delinRefMesh, delinInstances);

  return {
    waterTex,
    waterBumpTex,
    skyMat,
    hazeMats,
    shadowCasters,
    colliderCount,
  };
}

import '@babylonjs/loaders/glTF';
import {
  ArcRotateCamera,
  Color3,
  Color4,
  DefaultRenderingPipeline,
  DirectionalLight,
  DynamicTexture,
  Engine,
  HavokPlugin,
  HemisphericLight,
  ImageProcessingConfiguration,
  LoadAssetContainerAsync,
  Mesh,
  MeshBuilder,
  PointerEventTypes,
  Quaternion,
  Scene,
  ShaderMaterial,
  ShadowGenerator,
  StandardMaterial,
  TransformNode,
  Vector3,
} from '@babylonjs/core';
import HavokPhysics from '@babylonjs/havok';
import havokWasmUrl from '@babylonjs/havok/lib/esm/HavokPhysics.wasm?url';
import {
  CarControlFlags,
  CarInputState,
  CarTelemetry,
  ChallengerMechanicsController,
  extractCarRig,
} from './carMechanics';
import { type ExhaustVehicleSource, VolumetricExhaustSmokeSystem } from './exhaustSmoke';
import { getTrackProgressFromXZ, groundHeightAt, terrainBedHeightAt } from './mapLayout';
import { NpcRacerManager } from './npcRacers';
import { V8SoundEngine } from './soundEngine';
import { buildDrivingWorld, createSunsetEnvironmentCube, SUN_DIR } from './worldMap';

export type CameraPreset = 'chase' | 'hood' | 'studio' | 'engine' | 'suspension';

export interface StudioSceneCallbacks {
  onLoaded: () => void;
  onError: (msg: string) => void;
  onTelemetry: (telemetry: CarTelemetry) => void;
  onContextLost: (lost: boolean) => void;
}

const DEG2RAD = Math.PI / 180;
const _camTargetPos = new Vector3();
const _camLookAt = new Vector3();
const _camCurPos = new Vector3();
const _camSetPos = new Vector3();
const _camSetTarget = new Vector3();

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function damp(current: number, target: number, lambda: number, dt: number): number {
  return current + (target - current) * (1 - Math.exp(-lambda * dt));
}

function detectSoftwareWebGL(): boolean {
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param));
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return true;
  }
}

function createContactShadowTexture(scene: Scene): DynamicTexture {
  const w = 256;
  const h = 512;
  const tex = new DynamicTexture('contactShadowTex', { width: w, height: h }, scene, false);
  const ctx = tex.getContext();
  ctx.clearRect(0, 0, w, h);

  const drawSoftEllipse = (
    cx: number,
    cy: number,
    rx: number,
    ry: number,
    innerAlpha: number,
    midStop = 0.55,
  ) => {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(1, ry / rx);
    const grad = ctx.createRadialGradient(0, 0, rx * 0.12, 0, 0, rx);
    grad.addColorStop(0, `rgba(0, 0, 0, ${innerAlpha})`);
    grad.addColorStop(midStop, `rgba(0, 0, 0, ${(innerAlpha * 0.55).toFixed(3)})`);
    grad.addColorStop(1, 'rgba(0, 0, 0, 0.0)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(0, 0, rx, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  };

  // Soft outer underbody ambient shadow (narrower/shorter than canvas to keep edges alpha=0)
  drawSoftEllipse(w * 0.5, h * 0.5, w * 0.44, h * 0.45, 0.58, 0.58);
  // Tighter dark core directly beneath chassis frame & rocker panels
  drawSoftEllipse(w * 0.5, h * 0.5, w * 0.34, h * 0.39, 0.72, 0.62);
  // 4 dark tire contact pads (front & rear wheels)
  drawSoftEllipse(w * 0.24, h * 0.25, w * 0.13, h * 0.09, 0.72, 0.5);
  drawSoftEllipse(w * 0.76, h * 0.25, w * 0.13, h * 0.09, 0.72, 0.5);
  drawSoftEllipse(w * 0.24, h * 0.76, w * 0.14, h * 0.095, 0.76, 0.5);
  drawSoftEllipse(w * 0.76, h * 0.76, w * 0.14, h * 0.095, 0.76, 0.5);

  tex.hasAlpha = true;
  tex.update(false);
  return tex;
}

export class ChallengerStudioScene {
  private container: HTMLElement;
  private callbacks: StudioSceneCallbacks;
  private isSoftwareGl: boolean;
  private isMobile: boolean;
  private canvas: HTMLCanvasElement;
  private engine: Engine;
  private scene: Scene;
  private camera: ArcRotateCamera;
  private pipeline: DefaultRenderingPipeline | null = null;
  private shadowGenerator: ShadowGenerator | null = null;
  private keyLight!: DirectionalLight;
  private contactShadow!: Mesh;
  private waterTex: DynamicTexture | null = null;
  private waterBumpTex: DynamicTexture | null = null;
  private skyMat: ShaderMaterial | null = null;
  private hazeMats: ShaderMaterial[] = [];
  private elapsedSec = 0;

  private smokeSystem: VolumetricExhaustSmokeSystem | null = null;
  private prevPlayerGear = 1;
  private playerHeatBurst = 0;

  private controller: ChallengerMechanicsController | null = null;
  private npcManager: NpcRacerManager | null = null;
  private soundEngine = new V8SoundEngine();

  private cameraPreset: CameraPreset = 'chase';
  private cameraTransitionActive = false;
  private flags: CarControlFlags = {
    hoodOpen: false,
    doorsOpen: false,
    headlightsOn: true,
    xrayMode: false,
    hazardsOn: false,
    transmissionMode: 'auto',
    driveMode: 'normal',
  };
  private keys = new Set<string>();
  private virtualInput: Partial<CarInputState> = {};

  private frameId = 0;
  private lastTickMs = 0;
  private disposed = false;
  private lastTelemetryEmit = 0;
  private prevCarY = groundHeightAt(0, 0);
  private latestInput: CarInputState = {
    throttle: 0,
    brake: 0,
    steerInput: 0,
    handbrake: false,
    revBlip: false,
  };
  private latestDt = 1 / 60;
  private latestTelemetry: CarTelemetry | null = null;

  private readonly totalLaps = 3;
  private raceStarted = false;
  private raceStartMs = 0;
  private lapStartMs = 0;
  private bestLapMs: number | null = null;
  private totalRaceMs = 0;
  private playerCompletedLaps = 0;
  private playerPrevProgress = 0;
  private playerCheckpointMask = 0;
  private playerWpIdx = 0;
  private raceFinished = false;
  private raceFinishRecorded = false;
  private finalPosition = 1;
  private isVictory = false;

  constructor(container: HTMLElement, callbacks: StudioSceneCallbacks) {
    this.container = container;
    this.callbacks = callbacks;
    this.isSoftwareGl = detectSoftwareWebGL();
    this.isMobile = /Mobi|Android|iPhone|iPad/i.test(navigator.userAgent) || window.innerWidth < 768;

    this.canvas = document.createElement('canvas');
    this.canvas.style.display = 'block';
    this.canvas.style.width = '100%';
    this.canvas.style.height = '100%';
    this.canvas.style.touchAction = 'none';
    this.canvas.style.outline = 'none';
    container.appendChild(this.canvas);

    this.engine = new Engine(this.canvas, !this.isSoftwareGl, {
      preserveDrawingBuffer: false,
      stencil: false,
      antialias: !this.isSoftwareGl,
      powerPreference: 'high-performance',
      failIfMajorPerformanceCaveat: false,
    });

    // Guard against WebGL2 drivers (e.g. ANGLE/Metal/SwiftShader with GL_MAX_VERTEX_UNIFORM_BUFFERS <= 15)
    // where multi-light PBR shaders with MaterialPlugins can exceed vertex UBO block limits.
    const rawGl = (this.engine as unknown as { _gl?: WebGL2RenderingContext })._gl;
    const maxVertexUbos =
      rawGl && 'MAX_VERTEX_UNIFORM_BLOCKS' in rawGl
        ? Number(rawGl.getParameter(rawGl.MAX_VERTEX_UNIFORM_BLOCKS) || 0)
        : 0;
    if (this.isSoftwareGl || (maxVertexUbos > 0 && maxVertexUbos <= 16)) {
      this.engine.disableUniformBuffers = true;
    }

    const dpr = this.isSoftwareGl
      ? 1
      : Math.min(window.devicePixelRatio || 1, this.isMobile ? 1.25 : 1.5);
    this.engine.setHardwareScalingLevel(1 / dpr);
    this.engine.doNotHandleContextLost = false;

    this.scene = new Scene(this.engine);
    this.scene.useRightHandedSystem = true;
    this.scene.clearColor = new Color4(0.14, 0.145, 0.21, 1);
    this.scene.fogMode = Scene.FOGMODE_EXP2;
    this.scene.fogColor = new Color3(0.66, 0.64, 0.74);
    this.scene.fogDensity = 0.00056;
    this.scene.environmentTexture = createSunsetEnvironmentCube(
      this.scene,
      this.isMobile || this.isSoftwareGl,
    );
    this.scene.environmentIntensity = 1.24;

    // ACES Filmic Tone Mapping calibrated for bright, crisp golden-hour legibility
    this.scene.imageProcessingConfiguration.toneMappingEnabled = true;
    this.scene.imageProcessingConfiguration.toneMappingType =
      ImageProcessingConfiguration.TONEMAPPING_ACES;
    this.scene.imageProcessingConfiguration.exposure = 1.24;
    this.scene.imageProcessingConfiguration.contrast = 1.04;
    this.scene.imageProcessingConfiguration.vignetteEnabled = true;
    this.scene.imageProcessingConfiguration.vignetteWeight = 0.45;
    this.scene.imageProcessingConfiguration.vignetteStretch = 0.25;
    this.scene.imageProcessingConfiguration.vignetteColor = new Color4(0.06, 0.04, 0.05, 1);

    this.camera = new ArcRotateCamera(
      'mainCamera',
      -Math.PI * 0.5,
      1.24,
      5.0,
      new Vector3(0, groundHeightAt(0, 0) + 0.22, 2.2),
      this.scene,
    );
    this.camera.fov = 43 * DEG2RAD;
    this.camera.minZ = 0.15;
    this.camera.maxZ = 3400;
    this.camera.lowerRadiusLimit = 2.0;
    this.camera.upperRadiusLimit = 65.0;
    this.camera.lowerBetaLimit = 0.15;
    this.camera.upperBetaLimit = Math.PI * 0.495;
    this.camera.panningSensibility = 0;
    this.camera.inertia = this.isSoftwareGl ? 0 : 0.85;
    this.camera.angularSensibilityX = 850;
    this.camera.angularSensibilityY = 850;
    this.camera.wheelPrecision = 20;
    const startY = groundHeightAt(0, 0);
    this.camera.setPosition(new Vector3(0, startY + 1.72, -4.85));
    this.camera.setTarget(new Vector3(0, startY + 0.22, 2.2));
    this.camera.attachControl(this.canvas, true);

    this.scene.onPointerObservable.add((pointerInfo) => {
      if (pointerInfo.type === PointerEventTypes.POINTERDOWN) {
        this.cameraTransitionActive = false;
      }
    });

    this.bindEvents();
    void this.initAsync();
  }

  private async initAsync() {
    try {
      // 1. Load & initialize Havok WASM physics engine
      const hk = await HavokPhysics({ locateFile: () => havokWasmUrl });
      if (this.disposed) return;

      const physicsPlugin = new HavokPlugin(true, hk);
      this.scene.enablePhysics(new Vector3(0, -9.81, 0), physicsPlugin);
      const physicsEngine = this.scene.getPhysicsEngine();
      if (physicsEngine) {
        physicsEngine.setTimeStep(1 / 60);
      }

      // 2. Bright, airy golden-hour valley lighting rig synchronized with SUN_DIR
      const hemi = new HemisphericLight('hemiLight', new Vector3(0, 1, 0), this.scene);
      hemi.diffuse = Color3.FromHexString('#bcd4fa');
      hemi.groundColor = Color3.FromHexString('#745e52');
      hemi.intensity = 0.94;

      this.keyLight = new DirectionalLight(
        'sunKeyLight',
        SUN_DIR.scale(-1),
        this.scene,
      );
      this.keyLight.position = SUN_DIR.scale(48);
      this.keyLight.diffuse = Color3.FromHexString('#ffe3bf');
      this.keyLight.specular = Color3.FromHexString('#ffc98a');
      this.keyLight.intensity = 2.75;
      this.keyLight.shadowMinZ = 1;
      this.keyLight.shadowMaxZ = 115;
      this.keyLight.orthoLeft = -22;
      this.keyLight.orthoRight = 22;
      this.keyLight.orthoTop = 22;
      this.keyLight.orthoBottom = -22;

      const rimLight = new DirectionalLight(
        'duskRimLight',
        new Vector3(SUN_DIR.x, -0.45, SUN_DIR.z).normalize(),
        this.scene,
      );
      rimLight.diffuse = Color3.FromHexString('#9dc2fa');
      rimLight.intensity = 1.05;

      if (!this.isSoftwareGl) {
        const shadowSize = this.isMobile ? 512 : 1024;
        this.shadowGenerator = new ShadowGenerator(shadowSize, this.keyLight);
        this.shadowGenerator.usePercentageCloserFiltering = true;
        this.shadowGenerator.filteringQuality = ShadowGenerator.QUALITY_LOW;
        this.shadowGenerator.bias = 0.0012;
        this.shadowGenerator.normalBias = 0.02;
        this.shadowGenerator.setDarkness(0.55);
      }

      // 3. Build 3.7 km circuit, bridge, terrain, landmarks & Havok static colliders
      const caps = this.engine.getCaps();
      const maxAniso = this.isMobile ? 2 : 4;
      const world = buildDrivingWorld(this.scene, maxAniso, this.isMobile, this.isSoftwareGl);
      this.waterTex = world.waterTex;
      this.waterBumpTex = world.waterBumpTex;
      this.skyMat = world.skyMat;
      this.hazeMats = world.hazeMats;
      if (this.shadowGenerator) {
        for (const caster of world.shadowCasters) {
          this.shadowGenerator.addShadowCaster(caster, false);
        }
      }

      // 4. Contact shadow directly under player Challenger (raised cleanly above roadRibbon +0.035 & zOffset -2)
      this.contactShadow = MeshBuilder.CreateGround(
        'contactShadow',
        { width: 2.65, height: 5.45, subdivisions: 1 },
        this.scene,
      );
      this.contactShadow.position.y = groundHeightAt(0, 0) + 0.055;
      this.contactShadow.rotationQuaternion = Quaternion.Identity();
      this.contactShadow.isPickable = false;
      const shadowMat = new StandardMaterial('contactShadowMat', this.scene);
      shadowMat.diffuseTexture = createContactShadowTexture(this.scene);
      shadowMat.diffuseTexture.hasAlpha = true;
      shadowMat.useAlphaFromDiffuseTexture = true;
      shadowMat.disableLighting = true;
      shadowMat.diffuseColor = Color3.Black();
      shadowMat.emissiveColor = Color3.Black();
      shadowMat.alpha = 0.82;
      shadowMat.zOffset = -4;
      shadowMat.disableDepthWrite = true;
      this.contactShadow.material = shadowMat;

      // 5. Volumetric GLSL exhaust & drift smoke system (player + all 4 rivals)
      this.smokeSystem = new VolumetricExhaustSmokeSystem(
        this.scene,
        maxAniso,
        this.isMobile,
        this.isSoftwareGl,
      );

      // 6. Post-processing MSAA, bloom, sharpen & FXAA on GPU desktop
      if (!this.isSoftwareGl && !this.isMobile) {
        this.pipeline = new DefaultRenderingPipeline('studioPipeline', true, this.scene, [this.camera]);
        this.pipeline.samples = 4;
        this.pipeline.fxaaEnabled = true;
        this.pipeline.bloomEnabled = true;
        this.pipeline.bloomThreshold = 0.92;
        this.pipeline.bloomWeight = 0.22;
        this.pipeline.bloomKernel = 48;
        this.pipeline.sharpenEnabled = true;
        this.pipeline.sharpen.edgeAmount = 0.22;
        this.pipeline.sharpen.colorAmount = 1.0;
      }

      // 7. Load 1970 Dodge Challenger R/T GLB once and instantiate Player + 4 NPCs
      const container = await LoadAssetContainerAsync('/models/challenger_rt.glb', this.scene);
      if (this.disposed) {
        container.dispose();
        return;
      }

      const playerEntries = container.instantiateModelsToScene(
        (name) => `player_${name}`,
        true,
        { doNotInstantiate: true },
      );
      const playerRoot =
        (playerEntries.rootNodes[0] as TransformNode) ?? new TransformNode('player_root', this.scene);
      const rig = extractCarRig(playerRoot, 'player_');
      this.controller = new ChallengerMechanicsController(rig, this.scene, this.isSoftwareGl);
      this.npcManager = new NpcRacerManager(this.scene, container);

      if (this.shadowGenerator) {
        // Add complete opaque car (body, chassis floor, wheels, engine, interior) so shadows are solid
        for (const mesh of playerRoot.getChildMeshes(false)) {
          const clean = mesh.name.startsWith('player_') ? mesh.name.slice(7) : mesh.name;
          if (clean.includes('Glass')) continue;
          this.shadowGenerator.addShadowCaster(mesh, false);
        }
        for (const npcCaster of this.npcManager.getShadowCasterMeshes()) {
          this.shadowGenerator.addShadowCaster(npcCaster, false);
        }
      }

      const startProg = getTrackProgressFromXZ(0, 0);
      this.playerWpIdx = startProg.wpIdx;
      this.playerPrevProgress = startProg.progress;

      // Hook post-Havok sync inside Babylon's exact frame order (BEFORE draw & camera!)
      this.scene.onAfterPhysicsObservable.add(() => {
        this.onAfterPhysicsStep();
      });

      this.callbacks.onLoaded();
      this.startLoop();
    } catch (err) {
      if (!this.disposed) {
        console.error('Failed to initialize Babylon + Havok scene:', err);
        this.callbacks.onError('Falha ao inicializar o motor 3D e física Havok.');
      }
    }
  }

  private onAfterPhysicsStep() {
    if (!this.controller || this.disposed) return;

    const dt = this.latestDt;
    const input = this.latestInput;
    const now = performance.now();

    const telemetry = this.controller.postPhysicsSync(dt, input, this.flags, this.isSoftwareGl);
    this.npcManager?.postPhysicsSync(dt);

    if (this.npcManager) {
      const progInfo = this.npcManager.getProgressFromXZ(
        this.controller.pos.x,
        this.controller.pos.z,
        this.playerWpIdx,
      );
      this.playerWpIdx = progInfo.wpIdx;
      const rawU = progInfo.progress;

      if (this.playerPrevProgress > 0.9 && rawU < 0.15 && this.playerCheckpointMask === 0b111) {
        const lapMs = this.lapStartMs > 0 ? now - this.lapStartMs : 0;
        this.lapStartMs = now;
        if (lapMs > 5000 && (this.bestLapMs === null || lapMs < this.bestLapMs)) {
          this.bestLapMs = lapMs;
        }
        this.playerCompletedLaps += 1;
        this.playerCheckpointMask = 0;

        if (this.playerCompletedLaps >= this.totalLaps && !this.raceFinished) {
          this.raceFinished = true;
          this.totalRaceMs = this.raceStartMs > 0 ? now - this.raceStartMs : 0;
        } else if (!this.raceFinished) {
          this.soundEngine.playLapChime(false);
        }
      } else if (this.playerCompletedLaps === 0 && this.playerPrevProgress > 0.9 && rawU < 0.15) {
        this.playerCheckpointMask = 0;
      }
      if (rawU >= 0.2 && rawU < 0.45) this.playerCheckpointMask |= 0b001;
      if (rawU >= 0.45 && rawU < 0.7 && (this.playerCheckpointMask & 0b001)) {
        this.playerCheckpointMask |= 0b010;
      }
      if (rawU >= 0.7 && (this.playerCheckpointMask & 0b010)) {
        this.playerCheckpointMask |= 0b100;
      }
      this.playerPrevProgress = rawU;

      const signedU =
        this.playerCompletedLaps === 0 && this.playerCheckpointMask === 0 && rawU > 0.9
          ? rawU - 1
          : rawU;
      const playerTotalProg = this.playerCompletedLaps + signedU;

      const npcDots = this.npcManager.getTelemetryDots();
      const allRacers = [
        {
          name: 'Você (R/T)',
          colorHex: '#ef4444',
          isPlayer: true,
          position: 1,
          totalProgress: playerTotalProg,
        },
        ...npcDots.map((d) => ({
          name: d.name,
          colorHex: d.colorHex,
          isPlayer: false,
          position: 1,
          totalProgress: d.totalProgress,
        })),
      ];
      allRacers.sort((a, b) => b.totalProgress - a.totalProgress);
      allRacers.forEach((r, idx) => {
        r.position = idx + 1;
      });

      const livePos = allRacers.find((r) => r.isPlayer)?.position ?? 1;
      if (this.raceFinished && !this.raceFinishRecorded) {
        this.raceFinishRecorded = true;
        this.finalPosition = livePos;
        this.isVictory = livePos === 1;
        this.soundEngine.playLapChime(this.isVictory);
      }

      telemetry.lap = Math.min(this.totalLaps, this.playerCompletedLaps + 1);
      telemetry.totalLaps = this.totalLaps;
      telemetry.position = this.raceFinished ? this.finalPosition : livePos;
      telemetry.totalRacers = allRacers.length;
      telemetry.lapTimeMs = this.raceStarted && !this.raceFinished ? now - this.lapStartMs : 0;
      telemetry.bestLapMs = this.bestLapMs;
      telemetry.totalRaceMs = this.raceFinished
        ? this.totalRaceMs
        : this.raceStarted
          ? now - this.raceStartMs
          : 0;
      telemetry.raceStarted = this.raceStarted;
      telemetry.raceFinished = this.raceFinished;
      telemetry.isVictory = this.isVictory;
      telemetry.npcDots = npcDots;
      telemetry.standings = allRacers;
    }

    this.latestTelemetry = telemetry;

    this.soundEngine.update(telemetry.rpm, Math.max(input.throttle, input.revBlip ? 1 : 0));
    if (telemetry.impactSpeed > 0) {
      this.soundEngine.playImpact(telemetry.impactSpeed);
    }

    // Track upshift / rev-blip combustion burst & rear tire drift factor
    if (telemetry.gear > this.prevPlayerGear && input.throttle > 0.35) {
      this.playerHeatBurst = 1.0;
    }
    this.prevPlayerGear = telemetry.gear;
    if (input.revBlip && telemetry.rpm > 3400) {
      this.playerHeatBurst = Math.max(this.playerHeatBurst, 0.85);
    }

    const absSpeed = Math.abs(this.controller.speed);
    const driftSlipFactor =
      this.flags.driveMode === 'drift' &&
      Math.abs(input.steerInput) > 0.25 &&
      absSpeed > 9 &&
      (input.throttle > 0.3 || input.handbrake)
        ? 0.95
        : input.handbrake && absSpeed > 6
          ? 0.82
          : input.throttle > 0.65 && input.brake > 0.5
            ? 0.78
            : 0;

    if (this.smokeSystem) {
      const exhaustSources: ExhaustVehicleSource[] = [
        {
          id: 'player',
          bodyShell: this.controller.rig.bodyShell,
          root: this.controller.rig.root,
          speed: this.controller.speed,
          rpmNorm: clamp((telemetry.rpm - 750) / 5750, 0.05, 1.0),
          throttle: Math.max(input.throttle, input.revBlip ? 0.92 : 0),
          driftFactor: driftSlipFactor,
          heatBurst: this.playerHeatBurst,
          isPlayer: true,
        },
      ];
      if (this.npcManager) {
        const npcSources = this.npcManager.getExhaustSources();
        for (let i = 0; i < npcSources.length; i++) {
          exhaustSources.push(npcSources[i]);
        }
      }
      this.smokeSystem.update(dt, this.camera, exhaustSources);
    }
    this.playerHeatBurst = Math.max(0, this.playerHeatBurst - dt * 3.8);

    // Animate sunset sky clouds & dual-layer water shimmer
    this.elapsedSec += dt;
    if (this.skyMat) {
      this.skyMat.setFloat('uTime', this.elapsedSec);
    }
    if (this.hazeMats.length > 0) {
      const camPos = this.camera.globalPosition;
      for (let i = 0; i < this.hazeMats.length; i++) {
        this.hazeMats[i].setFloat('uTime', this.elapsedSec);
        this.hazeMats[i].setVector3('uCamPos', camPos);
      }
    }
    if (this.waterTex) {
      this.waterTex.uOffset = (this.waterTex.uOffset + dt * 0.03) % 1;
      this.waterTex.vOffset = (this.waterTex.vOffset + dt * 0.015) % 1;
    }
    if (this.waterBumpTex) {
      this.waterBumpTex.uOffset = (this.waterBumpTex.uOffset - dt * 0.022) % 1;
      this.waterBumpTex.vOffset = (this.waterBumpTex.vOffset + dt * 0.018) % 1;
    }

    // Contact shadow & directional keyLight follow player car (including drift slip & road height)
    const { pos } = this.controller;
    const contactY = Math.max(pos.y, groundHeightAt(pos.x, pos.z)) + 0.055;
    this.contactShadow.position.set(pos.x, contactY, pos.z);
    if (this.contactShadow.rotationQuaternion && this.controller.rig.root.rotationQuaternion) {
      this.contactShadow.rotationQuaternion.copyFrom(this.controller.rig.root.rotationQuaternion);
    }
    this.keyLight.position.set(
      pos.x + SUN_DIR.x * 48,
      pos.y + SUN_DIR.y * 48,
      pos.z + SUN_DIR.z * 48,
    );

    this.updateCamera(dt, telemetry);

    if (now - this.lastTelemetryEmit > 60) {
      this.lastTelemetryEmit = now;
      this.callbacks.onTelemetry(telemetry);
    }
  }

  private bindEvents() {
    window.addEventListener('resize', this.onResize);
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    this.canvas.addEventListener('webglcontextlost', this.onContextLost);
    this.canvas.addEventListener('webglcontextrestored', this.onContextRestored);
  }

  private onContextLost = (e: Event) => {
    e.preventDefault();
    this.callbacks.onContextLost(true);
  };

  private onContextRestored = () => {
    this.callbacks.onContextLost(false);
  };

  private onResize = () => {
    if (this.disposed) return;
    this.engine.resize();
  };

  private onKeyDown = (e: KeyboardEvent) => {
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
    if (!e.repeat && this.flags.transmissionMode === 'manual') {
      if (e.code === 'KeyE') {
        this.shiftUp();
      } else if (e.code === 'KeyQ') {
        this.shiftDown();
      }
    }
    this.keys.add(e.code);
  };

  private onKeyUp = (e: KeyboardEvent) => {
    this.keys.delete(e.code);
  };

  public setFlags(next: Partial<CarControlFlags>) {
    this.flags = { ...this.flags, ...next };
  }

  public shiftUp() {
    this.controller?.shiftUp();
    this.soundEngine.playGearClick();
  }

  public shiftDown() {
    this.controller?.shiftDown();
    this.soundEngine.playGearClick();
  }

  public playHorn(durationMs = 380) {
    this.soundEngine.playHorn(durationMs);
  }

  public playTurnBlinker() {
    this.soundEngine.playTurnBlinker();
  }

  public setVirtualInput(next: Partial<CarInputState>) {
    this.virtualInput = { ...this.virtualInput, ...next };
  }

  public setCameraPreset(preset: CameraPreset) {
    this.cameraPreset = preset;
    this.cameraTransitionActive = true;
  }

  public toggleAudio(enable: boolean): boolean {
    if (enable) {
      return this.soundEngine.start();
    }
    this.soundEngine.stop();
    return false;
  }

  public resetCar() {
    this.controller?.resetPosition();
    this.npcManager?.resetRace();
    this.smokeSystem?.reset();
    this.raceStarted = false;
    this.raceStartMs = 0;
    this.lapStartMs = 0;
    this.bestLapMs = null;
    this.totalRaceMs = 0;
    this.playerCompletedLaps = 0;
    this.playerCheckpointMask = 0;
    this.raceFinished = false;
    this.raceFinishRecorded = false;
    this.finalPosition = 1;
    this.isVictory = false;
    const startProg = getTrackProgressFromXZ(0, 0);
    this.playerWpIdx = startProg.wpIdx;
    this.playerPrevProgress = startProg.progress;
    this.cameraTransitionActive = true;
  }

  private readInput(): CarInputState {
    const throttleKey = this.keys.has('KeyW') || this.keys.has('ArrowUp') ? 1 : 0;
    const brakeKey = this.keys.has('KeyS') || this.keys.has('ArrowDown') ? 1 : 0;
    const leftKey = this.keys.has('KeyA') || this.keys.has('ArrowLeft') ? 1 : 0;
    const rightKey = this.keys.has('KeyD') || this.keys.has('ArrowRight') ? 1 : 0;
    const spaceKey = this.keys.has('Space');
    const revKey = this.keys.has('KeyR');

    return {
      throttle: Math.max(throttleKey, this.virtualInput.throttle ?? 0),
      brake: Math.max(brakeKey, this.virtualInput.brake ?? 0),
      steerInput: clamp(leftKey - rightKey + (this.virtualInput.steerInput ?? 0), -1, 1),
      handbrake: spaceKey || Boolean(this.virtualInput.handbrake),
      revBlip: revKey || Boolean(this.virtualInput.revBlip),
    };
  }

  private updateCamera(dt: number, telemetry: CarTelemetry | null) {
    if (!this.controller) return;
    const { pos, yaw, speed, slopePitchRad } = this.controller;
    const sinY = Math.sin(yaw);
    const cosY = Math.cos(yaw);
    const dyCar = pos.y - this.prevCarY;
    this.prevCarY = pos.y;

    const rw = this.engine.getRenderWidth();
    const rh = Math.max(1, this.engine.getRenderHeight());
    const aspect = rw / rh;
    const isPortrait = aspect < 1.0;
    const isCompactLandscape = aspect > 1.75 && this.canvas.clientHeight <= 560;

    _camCurPos.copyFrom(this.camera.position);
    const curTarget = this.camera.target;

    if (this.cameraPreset === 'chase') {
      const baseDist = isPortrait ? 5.35 : isCompactLandscape ? 4.75 : 4.85;
      const dist = baseDist + Math.min(Math.abs(speed) * 0.026, 1.15);
      const camX = pos.x - sinY * dist;
      const camZ = pos.z - cosY * dist;
      const behindGround = Math.max(groundHeightAt(camX, camZ), terrainBedHeightAt(camX, camZ));
      const slopeLift = Math.sin(slopePitchRad) * dist;
      const camHeightOffset = isCompactLandscape ? 1.76 : 1.72;
      const desiredCamY = Math.max(
        pos.y + camHeightOffset + Math.max(-0.28, slopeLift * 0.72),
        behindGround + 1.28,
      );

      const lookAhead = 2.2;
      const aheadX = pos.x + sinY * lookAhead;
      const aheadZ = pos.z + cosY * lookAhead;
      const aheadGround = Math.max(groundHeightAt(aheadX, aheadZ), terrainBedHeightAt(aheadX, aheadZ));
      const lookY = Math.max(
        pos.y + 0.22 - Math.sin(slopePitchRad) * 0.9,
        aheadGround + 0.16,
      );

      _camTargetPos.set(camX, desiredCamY, camZ);
      _camLookAt.set(aheadX, lookY, aheadZ);

      const dxSnap = _camCurPos.x - _camTargetPos.x;
      const dySnap = _camCurPos.y - _camTargetPos.y;
      const dzSnap = _camCurPos.z - _camTargetPos.z;
      const teleportSnap = dxSnap * dxSnap + dySnap * dySnap + dzSnap * dzSnap > 324;

      const nx = teleportSnap ? _camTargetPos.x : damp(_camCurPos.x, _camTargetPos.x, 7.6, dt);
      const ny = teleportSnap ? _camTargetPos.y : damp(_camCurPos.y, _camTargetPos.y, 9.0, dt);
      const nz = teleportSnap ? _camTargetPos.z : damp(_camCurPos.z, _camTargetPos.z, 7.6, dt);
      const tx = teleportSnap ? _camLookAt.x : damp(curTarget.x, _camLookAt.x, 10.6, dt);
      const ty = teleportSnap ? _camLookAt.y : damp(curTarget.y, _camLookAt.y, 11.0, dt);
      const tz = teleportSnap ? _camLookAt.z : damp(curTarget.z, _camLookAt.z, 10.6, dt);

      this.camera.setTarget(_camSetTarget.set(tx, ty, tz), false, true);
      this.camera.setPosition(_camSetPos.set(nx, ny, nz));
      this.camera.inertialAlphaOffset = 0;
      this.camera.inertialBetaOffset = 0;
      this.camera.inertialRadiusOffset = 0;

      const baseFovDeg = isPortrait
        ? clamp(42 / Math.max(0.68, aspect * 1.05), 44, 56)
        : isCompactLandscape
          ? 44
          : 43;
      const targetFov = (baseFovDeg + Math.min((telemetry?.speedKmh ?? 0) * 0.08, 9)) * DEG2RAD;
      this.camera.fov = damp(this.camera.fov, targetFov, 5.0, dt);
    } else if (this.cameraPreset === 'hood') {
      const aheadX = pos.x + sinY * 14.0;
      const aheadZ = pos.z + cosY * 14.0;
      const aheadGround = groundHeightAt(aheadX, aheadZ);
      _camTargetPos.set(
        pos.x + sinY * 0.15 + cosY * 0.34,
        pos.y + 1.24,
        pos.z + cosY * 0.15 - sinY * 0.34,
      );
      _camLookAt.set(aheadX, Math.max(pos.y + 0.85, aheadGround + 0.85), aheadZ);

      const dxSnap = _camCurPos.x - _camTargetPos.x;
      const dySnap = _camCurPos.y - _camTargetPos.y;
      const dzSnap = _camCurPos.z - _camTargetPos.z;
      const teleportSnap = dxSnap * dxSnap + dySnap * dySnap + dzSnap * dzSnap > 324;

      const nx = teleportSnap ? _camTargetPos.x : damp(_camCurPos.x, _camTargetPos.x, 14.0, dt);
      const ny = teleportSnap ? _camTargetPos.y : damp(_camCurPos.y, _camTargetPos.y, 14.0, dt);
      const nz = teleportSnap ? _camTargetPos.z : damp(_camCurPos.z, _camTargetPos.z, 14.0, dt);
      const tx = teleportSnap ? _camLookAt.x : damp(curTarget.x, _camLookAt.x, 14.0, dt);
      const ty = teleportSnap ? _camLookAt.y : damp(curTarget.y, _camLookAt.y, 14.0, dt);
      const tz = teleportSnap ? _camLookAt.z : damp(curTarget.z, _camLookAt.z, 14.0, dt);

      this.camera.setTarget(_camSetTarget.set(tx, ty, tz), false, true);
      this.camera.setPosition(_camSetPos.set(nx, ny, nz));
      this.camera.inertialAlphaOffset = 0;
      this.camera.inertialBetaOffset = 0;
      this.camera.inertialRadiusOffset = 0;
      const hoodFovDeg = isPortrait ? 60 : 53;
      this.camera.fov = damp(this.camera.fov, hoodFovDeg * DEG2RAD, 6.0, dt);
    } else if (this.cameraTransitionActive) {
      const dMul = isPortrait ? 1.28 : 1.0;
      if (this.cameraPreset === 'studio') {
        _camTargetPos.set(
          pos.x + (4.15 * cosY + 4.45 * sinY) * dMul,
          pos.y + 1.56 * (isPortrait ? 1.12 : 1.0),
          pos.z + (-4.15 * sinY + 4.45 * cosY) * dMul,
        );
        _camLookAt.set(pos.x, pos.y + 0.58, pos.z + 0.05);
      } else if (this.cameraPreset === 'engine') {
        _camTargetPos.set(
          pos.x + (1.45 * cosY + 2.75 * sinY) * dMul,
          pos.y + 1.55,
          pos.z + (-1.45 * sinY + 2.75 * cosY) * dMul,
        );
        _camLookAt.set(pos.x + 1.38 * sinY, pos.y + 0.65, pos.z + 1.38 * cosY);
      } else {
        _camTargetPos.set(
          pos.x + (2.25 * cosY + 1.95 * sinY) * dMul,
          pos.y + 0.56,
          pos.z + (-2.25 * sinY + 1.95 * cosY) * dMul,
        );
        _camLookAt.set(pos.x + 0.65 * cosY + 1.35 * sinY, pos.y + 0.36, pos.z - 0.65 * sinY + 1.35 * cosY);
      }

      const nx = damp(_camCurPos.x, _camTargetPos.x, 6.0, dt);
      const ny = damp(_camCurPos.y, _camTargetPos.y, 6.0, dt);
      const nz = damp(_camCurPos.z, _camTargetPos.z, 6.0, dt);
      const tx = damp(curTarget.x, _camLookAt.x, 7.0, dt);
      const ty = damp(curTarget.y, _camLookAt.y, 7.0, dt);
      const tz = damp(curTarget.z, _camLookAt.z, 7.0, dt);

      this.camera.setTarget(_camSetTarget.set(tx, ty, tz), false, true);
      this.camera.setPosition(_camSetPos.set(nx, ny, nz));
      this.camera.fov = damp(this.camera.fov, (isPortrait ? 48 : 42) * DEG2RAD, 6.0, dt);
      if (Vector3.Distance(this.camera.position, _camTargetPos) < 0.06) {
        this.cameraTransitionActive = false;
      }
    } else if (Math.abs(speed) > 0.05 || Math.abs(dyCar) > 0.0005) {
      const dx = sinY * speed * dt;
      const dz = cosY * speed * dt;
      this.camera.target.x += dx;
      this.camera.target.y += dyCar;
      this.camera.target.z += dz;
    }

    // Hard terrain/road clearance guard
    const camGround = Math.max(
      groundHeightAt(this.camera.position.x, this.camera.position.z),
      terrainBedHeightAt(this.camera.position.x, this.camera.position.z),
    );
    const minCamClearance = this.cameraPreset === 'suspension' ? 0.38 : 0.85;
    if (this.camera.position.y < camGround + minCamClearance) {
      this.camera.setPosition(
        _camSetPos.set(this.camera.position.x, camGround + minCamClearance, this.camera.position.z),
      );
    }
  }

  private afterDraw(cb: () => void) {
    const gl = this.engine._gl as WebGL2RenderingContext;
    if (!gl || typeof gl.fenceSync !== 'function') {
      this.frameId = window.setTimeout(cb, 80);
      return;
    }
    const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
    const poll = () => {
      if (this.disposed) return;
      const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
      if (state === gl.UNSIGNALED) {
        this.frameId = window.setTimeout(poll, 5);
      } else {
        if (sync) gl.deleteSync(sync);
        this.frameId = window.setTimeout(cb, 80);
      }
    };
    this.frameId = window.setTimeout(poll, 5);
  }

  private stepSimulationAndRender() {
    if (this.disposed) return;
    const now = performance.now();
    const rawDt = this.lastTickMs > 0 ? (now - this.lastTickMs) / 1000 : 1 / 60;
    this.lastTickMs = now;
    const dt = Math.min(Math.max(rawDt, 1 / 120), 0.05);
    this.latestDt = dt;

    if (this.controller) {
      const input = this.readInput();
      this.latestInput = input;

      if (!this.raceStarted && (input.throttle > 0.05 || Math.abs(this.controller.speed) > 0.5)) {
        this.raceStarted = true;
        this.raceStartMs = now;
        this.lapStartMs = now;
      }

      this.controller.prePhysicsStep(dt, input, this.flags);
      this.npcManager?.prePhysicsStep(
        dt,
        {
          x: this.controller.pos.x,
          z: this.controller.pos.z,
          speed: this.controller.speed,
        },
        this.raceStarted,
      );
    }

    this.scene.render();
  }

  private startLoop() {
    this.lastTickMs = performance.now();
    if (this.isSoftwareGl) {
      const softTick = () => {
        if (this.disposed) return;
        this.stepSimulationAndRender();
        this.afterDraw(softTick);
      };
      this.frameId = window.setTimeout(softTick, 16);
    } else {
      this.engine.runRenderLoop(() => {
        this.stepSimulationAndRender();
      });
    }
  }

  public dispose() {
    this.disposed = true;
    clearTimeout(this.frameId);
    this.engine.stopRenderLoop();
    window.removeEventListener('resize', this.onResize);
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    this.canvas.removeEventListener('webglcontextlost', this.onContextLost);
    this.canvas.removeEventListener('webglcontextrestored', this.onContextRestored);

    this.smokeSystem?.dispose();
    this.soundEngine.dispose();
    this.pipeline?.dispose();
    this.shadowGenerator?.dispose();
    this.scene.dispose();
    this.engine.dispose();
    if (this.canvas.parentNode === this.container) {
      this.container.removeChild(this.canvas);
    }
  }
}

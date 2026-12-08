import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Camera,
  Eye,
  EyeOff,
  Lightbulb,
  Maximize2,
  Minimize2,
  RotateCcw,
  SlidersHorizontal,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import {
  ArrowSteeringControl,
  ManualShiftButtons,
  MiniMapRadar,
  PedalsControl,
  RaceFinishOverlay,
  RaceHudStrip,
  SliderSteeringControl,
  SpeedCluster,
  SteeringWheelControl,
} from './components/DrivingControls';
import type {
  CarControlFlags,
  CarTelemetry,
  DriveMode,
  SteeringControlMode,
  TransmissionMode,
} from './engine/carMechanics';
import { ChallengerStudioScene, type CameraPreset } from './engine/studioScene';

const CAMERA_ORDER: CameraPreset[] = ['chase', 'hood', 'studio', 'engine', 'suspension'];
const CAMERA_LABELS: Record<CameraPreset, string> = {
  chase: 'Perseguição',
  hood: 'Capô',
  studio: 'Estúdio',
  engine: 'Motor V8',
  suspension: 'Suspensão',
};

const INITIAL_TELEMETRY: CarTelemetry = {
  speedKmh: 0,
  rpm: 840,
  gear: 1,
  gearLabel: 'P',
  steerDeg: 0,
  pitchDeg: 0,
  rollDeg: 0,
  suspTravelMm: [0, 0, 0, 0],
  isBraking: false,
  throttle: 0,
  brake: 0,
  posX: 0,
  posZ: 0,
  yawRad: 0,
  impactSpeed: 0,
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

export default function App() {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const sceneRef = useRef<ChallengerStudioScene | null>(null);

  const [loaded, setLoaded] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [contextLost, setContextLost] = useState(false);

  const [telemetry, setTelemetry] = useState<CarTelemetry>(INITIAL_TELEMETRY);
  const [steeringMode, setSteeringMode] = useState<SteeringControlMode>('wheel');
  const [cameraPreset, setCameraPreset] = useState<CameraPreset>('chase');
  const [audioOn, setAudioOn] = useState(false);
  const [hudHidden, setHudHidden] = useState(false);
  const [modesOpen, setModesOpen] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [finishDismissed, setFinishDismissed] = useState(false);
  const [lapBanner, setLapBanner] = useState<string | null>(null);
  const [viewportMetrics, setViewportMetrics] = useState(() => ({
    compactHud:
      typeof window !== 'undefined'
        ? window.innerWidth < 768 || window.innerHeight <= 560
        : false,
    narrowPortrait: typeof window !== 'undefined' ? window.innerWidth < 600 : false,
  }));

  const prevLapRef = useRef(1);
  const bannerTimerRef = useRef<number | null>(null);

  const [flags, setFlags] = useState<CarControlFlags>({
    hoodOpen: false,
    doorsOpen: false,
    headlightsOn: true,
    xrayMode: false,
    hazardsOn: false,
    transmissionMode: 'auto',
    driveMode: 'normal',
  });

  const [virtualThrottle, setVirtualThrottle] = useState(0);
  const [virtualBrake, setVirtualBrake] = useState(0);
  const [handbrakeActive, setHandbrakeActive] = useState(false);

  const updateFlags = useCallback((patch: Partial<CarControlFlags>) => {
    setFlags((prev) => {
      const next = { ...prev, ...patch };
      sceneRef.current?.setFlags(next);
      return next;
    });
  }, []);

  const toggleHandbrake = useCallback(() => {
    setHandbrakeActive((prev) => {
      const next = !prev;
      sceneRef.current?.setVirtualInput({ handbrake: next });
      return next;
    });
  }, []);

  const handleHorn = useCallback(() => {
    sceneRef.current?.playHorn();
  }, []);

  const selectCamera = useCallback((preset: CameraPreset) => {
    setCameraPreset(preset);
    sceneRef.current?.setCameraPreset(preset);
  }, []);

  const cycleCamera = useCallback(() => {
    setCameraPreset((prev) => {
      const idx = CAMERA_ORDER.indexOf(prev);
      const next = CAMERA_ORDER[(idx + 1) % CAMERA_ORDER.length];
      sceneRef.current?.setCameraPreset(next);
      return next;
    });
  }, []);

  const handleRestartRace = useCallback(() => {
    setFinishDismissed(false);
    setLapBanner(null);
    prevLapRef.current = 1;
    sceneRef.current?.resetCar();
  }, []);

  const handleToggleAudio = useCallback(() => {
    setAudioOn((prev) => {
      const next = !prev;
      const active = sceneRef.current?.toggleAudio(next) ?? false;
      return active;
    });
  }, []);

  const handleToggleFullscreen = useCallback(async () => {
    try {
      if (!document.fullscreenElement) {
        await document.documentElement.requestFullscreen();
      } else {
        await document.exitFullscreen();
      }
    } catch {
      // Fullscreen may be restricted inside some embedded mobile WebViews
    }
  }, []);

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const studio = new ChallengerStudioScene(container, {
      onLoaded: () => setLoaded(true),
      onError: (msg) => setErrorMsg(msg),
      onTelemetry: (t) => {
        setTelemetry(t);
        if (t.lap > prevLapRef.current && !t.raceFinished) {
          prevLapRef.current = t.lap;
          const text = t.lap === t.totalLaps ? 'VOLTA FINAL!' : `VOLTA ${t.lap} / ${t.totalLaps}`;
          setLapBanner(text);
          if (bannerTimerRef.current !== null) {
            window.clearTimeout(bannerTimerRef.current);
          }
          bannerTimerRef.current = window.setTimeout(() => {
            setLapBanner(null);
          }, 2400);
        } else if (t.lap < prevLapRef.current) {
          prevLapRef.current = t.lap;
        }
      },
      onContextLost: (lost) => setContextLost(lost),
    });

    sceneRef.current = studio;

    return () => {
      if (bannerTimerRef.current !== null) {
        window.clearTimeout(bannerTimerRef.current);
      }
      studio.dispose();
      sceneRef.current = null;
    };
  }, []);

  useEffect(() => {
    const onFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  useEffect(() => {
    const updateViewport = () => {
      const compactHud = window.innerWidth < 768 || window.innerHeight <= 560;
      const narrowPortrait = window.innerWidth < 600;
      setViewportMetrics((prev) =>
        prev.compactHud === compactHud && prev.narrowPortrait === narrowPortrait
          ? prev
          : { compactHud, narrowPortrait },
      );
    };
    updateViewport();
    window.addEventListener('resize', updateViewport);
    return () => window.removeEventListener('resize', updateViewport);
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.repeat) return;
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (e.code === 'KeyC') {
        cycleCamera();
      } else if (e.code === 'KeyL') {
        updateFlags({ headlightsOn: !flags.headlightsOn });
      } else if (e.code === 'KeyF') {
        updateFlags({ hoodOpen: !flags.hoodOpen });
      } else if (e.code === 'KeyX') {
        updateFlags({ xrayMode: !flags.xrayMode });
      } else if (e.code === 'KeyH') {
        setHudHidden((prev) => !prev);
      } else if (e.code === 'KeyB') {
        handleHorn();
      } else if (e.code === 'Space') {
        toggleHandbrake();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [cycleCamera, flags.headlightsOn, flags.hoodOpen, flags.xrayMode, handleHorn, toggleHandbrake, updateFlags]);

  const handleVirtualSteer = useCallback((value: number) => {
    sceneRef.current?.setVirtualInput({ steerInput: value });
  }, []);

  const handleVirtualThrottle = useCallback((value: number) => {
    setVirtualThrottle(value);
    sceneRef.current?.setVirtualInput({ throttle: value });
  }, []);

  const handleVirtualBrake = useCallback((value: number) => {
    setVirtualBrake(value);
    sceneRef.current?.setVirtualInput({ brake: value });
  }, []);

  return (
    <div className="relative w-full h-full bg-[#0d0f13] overflow-hidden select-none">
      {/* Dedicated Three.js WebGL Mount Container */}
      <div ref={mountRef} className="absolute inset-0 w-full h-full" />

      {/* Initial Loading Overlay */}
      {!loaded && !errorMsg && (
        <div className="absolute inset-0 z-40 flex flex-col items-center justify-center gap-4 bg-[#10131d] px-6 text-center">
          <div className="font-display text-2xl sm:text-3xl font-bold tracking-wide text-white">
            1970 DODGE CHALLENGER R/T
          </div>
          <div className="w-64 h-2 rounded-full bg-zinc-800 overflow-hidden">
            <div className="h-full w-2/3 rounded-full bg-gradient-to-r from-red-600 to-amber-500" />
          </div>
          <p className="text-xs sm:text-sm text-zinc-400">
            Carregando circuito 3D, física V8 e rivais...
          </p>
        </div>
      )}

      {/* Model Load Error Fallback */}
      {errorMsg && (
        <div className="absolute inset-0 z-40 flex flex-col items-center justify-center gap-3 bg-[#10131d] px-6 text-center">
          <div className="font-display text-lg font-bold text-red-400">Erro ao iniciar pista 3D</div>
          <p className="max-w-sm text-sm text-zinc-300">{errorMsg}</p>
        </div>
      )}

      {/* WebGL Context Lost Banner */}
      {contextLost && (
        <div className="absolute inset-0 z-40 flex items-center justify-center bg-black/80 px-6 text-center">
          <div className="rounded-2xl border border-white/15 bg-[#141824] px-6 py-4 text-sm text-zinc-200">
            Contexto gráfico WebGL pausado — restaurando renderização...
          </div>
        </div>
      )}

      {/* Minimal Toggle When HUD Is Hidden (Cinema Mode) */}
      {loaded && hudHidden && (
        <button
          type="button"
          onClick={() => setHudHidden(false)}
          aria-label="Mostrar HUD"
          className="absolute top-3 right-3 z-20 flex items-center gap-1.5 rounded-xl border border-white/15 bg-[#10131a]/90 px-3 py-2 text-xs font-medium text-zinc-200 hover:text-white cursor-pointer"
        >
          <Eye className="w-4 h-4" />
          <span>Mostrar HUD</span>
        </button>
      )}

      {/* Main Race HUD Overlay */}
      {loaded && !hudHidden && (
        <div
          className={`pointer-events-none fixed inset-0 z-10 flex flex-col justify-between ${
            viewportMetrics.compactHud ? 'p-2 sm:p-2.5' : 'p-3 sm:p-4'
          }`}
        >
          {/* Top Row: Race Standings + GPS Minimap (Left) & Quick Actions (Right) */}
          <div className="flex items-start justify-between gap-2">
            <div className={`flex flex-col ${viewportMetrics.compactHud ? 'gap-1.5' : 'gap-2'}`}>
              <RaceHudStrip
                lap={telemetry.lap}
                totalLaps={telemetry.totalLaps}
                position={telemetry.position}
                totalRacers={telemetry.totalRacers}
                lapTimeMs={telemetry.lapTimeMs}
                compact={viewportMetrics.compactHud}
              />
              <MiniMapRadar
                posX={telemetry.posX}
                posZ={telemetry.posZ}
                yawRad={telemetry.yawRad}
                npcDots={telemetry.npcDots}
                compact={viewportMetrics.compactHud}
              />
            </div>

            {/* Top-Right Compact Utility Toolbar */}
            <div
              className={`pointer-events-auto flex flex-wrap items-center justify-end ${
                viewportMetrics.compactHud
                  ? 'gap-1 max-w-[180px] min-[520px]:max-w-none'
                  : 'gap-1.5 max-w-[190px] sm:max-w-none'
              }`}
            >
              <button
                type="button"
                onClick={cycleCamera}
                title={`Câmera: ${CAMERA_LABELS[cameraPreset]} (C)`}
                className={`${
                  viewportMetrics.compactHud ? 'h-8 px-2 text-[11px] rounded-lg' : 'h-9 sm:h-10 px-2.5 sm:px-3 text-xs rounded-xl'
                } border border-white/15 bg-[#10131a]/80 backdrop-blur-sm font-medium text-zinc-200 hover:border-white/30 hover:text-white flex items-center gap-1.5 cursor-pointer whitespace-nowrap`}
              >
                <Camera className={viewportMetrics.compactHud ? 'w-3.5 h-3.5 text-amber-400' : 'w-4 h-4 text-amber-400'} />
                <span className="hidden min-[520px]:inline">{CAMERA_LABELS[cameraPreset]}</span>
              </button>

              <button
                type="button"
                onClick={() => updateFlags({ headlightsOn: !flags.headlightsOn })}
                aria-label="Alternar faróis"
                title="Faróis (L)"
                className={`${
                  viewportMetrics.compactHud ? 'w-8 h-8 rounded-lg' : 'w-9 h-9 sm:w-10 sm:h-10 rounded-xl'
                } border flex items-center justify-center transition-colors cursor-pointer backdrop-blur-sm ${
                  flags.headlightsOn
                    ? 'bg-amber-500/20 border-amber-400/50 text-amber-300'
                    : 'bg-[#10131a]/80 border-white/15 text-zinc-400 hover:text-white'
                }`}
              >
                <Lightbulb className={viewportMetrics.compactHud ? 'w-3.5 h-3.5' : 'w-4 h-4'} />
              </button>

              <button
                type="button"
                onClick={handleToggleAudio}
                aria-label={audioOn ? 'Desativar som V8' : 'Ativar som V8'}
                title="Som do Motor V8"
                className={`${
                  viewportMetrics.compactHud ? 'w-8 h-8 rounded-lg' : 'w-9 h-9 sm:w-10 sm:h-10 rounded-xl'
                } border flex items-center justify-center transition-colors cursor-pointer backdrop-blur-sm ${
                  audioOn
                    ? 'bg-red-600/25 border-red-400/50 text-red-300'
                    : 'bg-[#10131a]/80 border-white/15 text-zinc-300 hover:text-white'
                }`}
              >
                {audioOn ? (
                  <Volume2 className={viewportMetrics.compactHud ? 'w-3.5 h-3.5' : 'w-4 h-4'} />
                ) : (
                  <VolumeX className={viewportMetrics.compactHud ? 'w-3.5 h-3.5' : 'w-4 h-4'} />
                )}
              </button>

              <button
                type="button"
                onClick={handleRestartRace}
                aria-label="Reiniciar corrida"
                title="Reiniciar Corrida"
                className={`${
                  viewportMetrics.compactHud ? 'w-8 h-8 rounded-lg' : 'w-9 h-9 sm:w-10 sm:h-10 rounded-xl'
                } border border-white/15 bg-[#10131a]/80 backdrop-blur-sm text-zinc-300 hover:text-white hover:border-white/30 flex items-center justify-center cursor-pointer`}
              >
                <RotateCcw className={viewportMetrics.compactHud ? 'w-3.5 h-3.5' : 'w-4 h-4'} />
              </button>

              <button
                type="button"
                onClick={() => setModesOpen((v) => !v)}
                aria-label="Abrir modos de direção"
                title="Modos de Direção e Câmbio"
                className={`${
                  viewportMetrics.compactHud ? 'h-8 px-2 text-[11px] rounded-lg' : 'h-9 sm:h-10 px-2.5 sm:px-3 text-xs rounded-xl'
                } border font-semibold flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap backdrop-blur-sm ${
                  modesOpen
                    ? 'bg-red-600 border-red-400 text-white'
                    : 'bg-[#10131a]/80 border-white/15 text-zinc-200 hover:border-white/30'
                }`}
              >
                <SlidersHorizontal className={viewportMetrics.compactHud ? 'w-3.5 h-3.5' : 'w-4 h-4'} />
                <span>Modos</span>
              </button>

              <button
                type="button"
                onClick={() => setHudHidden(true)}
                aria-label="Ocultar HUD"
                title="Ocultar HUD (H)"
                className={`hidden min-[520px]:flex ${
                  viewportMetrics.compactHud ? 'w-8 h-8 rounded-lg' : 'w-10 h-10 rounded-xl'
                } border border-white/15 bg-[#10131a]/80 backdrop-blur-sm text-zinc-300 hover:text-white items-center justify-center cursor-pointer`}
              >
                <EyeOff className={viewportMetrics.compactHud ? 'w-3.5 h-3.5' : 'w-4 h-4'} />
              </button>

              <button
                type="button"
                onClick={handleToggleFullscreen}
                aria-label={isFullscreen ? 'Sair da tela cheia' : 'Tela cheia'}
                title="Tela Cheia"
                className={`${
                  viewportMetrics.compactHud ? 'w-8 h-8 rounded-lg' : 'w-9 h-9 sm:w-10 sm:h-10 rounded-xl'
                } border border-white/15 bg-[#10131a]/80 backdrop-blur-sm text-zinc-300 hover:text-white flex items-center justify-center cursor-pointer`}
              >
                {isFullscreen ? (
                  <Minimize2 className={viewportMetrics.compactHud ? 'w-3.5 h-3.5' : 'w-4 h-4'} />
                ) : (
                  <Maximize2 className={viewportMetrics.compactHud ? 'w-3.5 h-3.5' : 'w-4 h-4'} />
                )}
              </button>
            </div>
          </div>

          {/* Lap Notification Banner */}
          {lapBanner && (
            <div className="pointer-events-none self-center rounded-2xl border border-amber-400/50 bg-[#10131a]/90 backdrop-blur-sm px-5 py-2 shadow-[0_14px_32px_rgba(0,0,0,0.75)]">
              <span className="font-display text-base sm:text-xl font-bold tracking-wider text-amber-300">
                {lapBanner}
              </span>
            </div>
          )}

          {/* Collapsible Driving & Mechanics Configuration Drawer */}
          {modesOpen && (
            <div className="pointer-events-auto fixed top-12 sm:top-14 right-2 sm:right-4 z-20 w-[calc(100vw-16px)] max-w-xs sm:max-w-sm max-h-[calc(100vh-64px)] overflow-y-auto rounded-2xl border border-white/15 bg-[#10131a]/92 backdrop-blur-md p-3.5 sm:p-4 shadow-[0_20px_50px_rgba(0,0,0,0.85)] space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="font-display text-sm font-bold tracking-wide text-white">
                  Configuração de Direção & Carro
                </h2>
                <button
                  type="button"
                  onClick={() => setModesOpen(false)}
                  aria-label="Fechar painel"
                  className="p-1 rounded-lg text-zinc-400 hover:text-white cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {/* Steering Mode */}
              <div className="space-y-1.5">
                <div className="text-[11px] font-medium text-zinc-400">Controle de Direção</div>
                <div className="grid grid-cols-3 gap-1.5">
                  {(
                    [
                      ['wheel', 'Volante'],
                      ['arrows', 'Setas'],
                      ['slider', 'Barra'],
                    ] as [SteeringControlMode, string][]
                  ).map(([val, label]) => (
                    <button
                      key={val}
                      type="button"
                      onClick={() => setSteeringMode(val)}
                      className={`py-2 px-2 rounded-lg text-xs font-medium border transition-colors cursor-pointer ${
                        steeringMode === val
                          ? 'bg-red-600 border-red-400 text-white'
                          : 'bg-[#181d29] border-white/10 text-zinc-300 hover:border-white/25'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Transmission Mode */}
              <div className="space-y-1.5">
                <div className="text-[11px] font-medium text-zinc-400">Câmbio (Botões + / − ou E / Q)</div>
                <div className="grid grid-cols-2 gap-1.5">
                  {(
                    [
                      ['auto', 'Automático'],
                      ['manual', 'Manual (Botão)'],
                    ] as [TransmissionMode, string][]
                  ).map(([val, label]) => (
                    <button
                      key={val}
                      type="button"
                      onClick={() => updateFlags({ transmissionMode: val })}
                      className={`py-2 px-2 rounded-lg text-xs font-medium border transition-colors cursor-pointer ${
                        flags.transmissionMode === val
                          ? 'bg-amber-500/90 border-amber-300 text-zinc-950 font-semibold'
                          : 'bg-[#181d29] border-white/10 text-zinc-300 hover:border-white/25'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Drive Physics Mode */}
              <div className="space-y-1.5">
                <div className="text-[11px] font-medium text-zinc-400">Estilo de Pilotagem</div>
                <div className="grid grid-cols-3 gap-1.5">
                  {(
                    [
                      ['normal', 'Normal'],
                      ['sport', 'Sport'],
                      ['drift', 'Drift'],
                    ] as [DriveMode, string][]
                  ).map(([val, label]) => (
                    <button
                      key={val}
                      type="button"
                      onClick={() => updateFlags({ driveMode: val })}
                      className={`py-2 px-2 rounded-lg text-xs font-medium border transition-colors cursor-pointer ${
                        flags.driveMode === val
                          ? 'bg-red-600 border-red-400 text-white'
                          : 'bg-[#181d29] border-white/10 text-zinc-300 hover:border-white/25'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Camera Presets */}
              <div className="space-y-1.5">
                <div className="text-[11px] font-medium text-zinc-400">Câmera (C)</div>
                <div className="flex flex-wrap gap-1.5">
                  {CAMERA_ORDER.map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => selectCamera(preset)}
                      className={`py-1.5 px-2.5 rounded-lg text-xs font-medium border transition-colors cursor-pointer ${
                        cameraPreset === preset
                          ? 'bg-white text-zinc-950 border-white font-semibold'
                          : 'bg-[#181d29] border-white/10 text-zinc-300 hover:border-white/25'
                      }`}
                    >
                      {CAMERA_LABELS[preset]}
                    </button>
                  ))}
                </div>
              </div>

              {/* Body & Cutaway Toggles */}
              <div className="space-y-1.5">
                <div className="text-[11px] font-medium text-zinc-400">Mecânica & Luzes</div>
                <div className="grid grid-cols-4 gap-1.5">
                  <button
                    type="button"
                    onClick={() => updateFlags({ hoodOpen: !flags.hoodOpen })}
                    className={`py-1.5 px-2 rounded-lg text-xs font-medium border cursor-pointer ${
                      flags.hoodOpen
                        ? 'bg-amber-500/25 border-amber-400 text-amber-200'
                        : 'bg-[#181d29] border-white/10 text-zinc-300'
                    }`}
                  >
                    Capô
                  </button>
                  <button
                    type="button"
                    onClick={() => updateFlags({ doorsOpen: !flags.doorsOpen })}
                    className={`py-1.5 px-2 rounded-lg text-xs font-medium border cursor-pointer ${
                      flags.doorsOpen
                        ? 'bg-amber-500/25 border-amber-400 text-amber-200'
                        : 'bg-[#181d29] border-white/10 text-zinc-300'
                    }`}
                  >
                    Portas
                  </button>
                  <button
                    type="button"
                    onClick={() => updateFlags({ xrayMode: !flags.xrayMode })}
                    className={`py-1.5 px-2 rounded-lg text-xs font-medium border cursor-pointer ${
                      flags.xrayMode
                        ? 'bg-amber-500/25 border-amber-400 text-amber-200'
                        : 'bg-[#181d29] border-white/10 text-zinc-300'
                    }`}
                  >
                    Raio-X
                  </button>
                  <button
                    type="button"
                    onClick={() => updateFlags({ hazardsOn: !flags.hazardsOn })}
                    className={`py-1.5 px-2 rounded-lg text-xs font-medium border cursor-pointer ${
                      flags.hazardsOn
                        ? 'bg-red-500/25 border-red-400 text-red-200'
                        : 'bg-[#181d29] border-white/10 text-zinc-300'
                    }`}
                  >
                    Alerta
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* Bottom Controls Dock: Left = Steering, Center = Cluster, Right = Manual Buttons + Pedals */}
          <div className="flex flex-col gap-2">
            {/* On narrow portrait screens (<600px), place sleek compact SpeedCluster above steering/pedals */}
            {viewportMetrics.narrowPortrait && (
              <div className="flex justify-center">
                <SpeedCluster
                  speedKmh={telemetry.speedKmh}
                  rpm={telemetry.rpm}
                  gearLabel={telemetry.gearLabel}
                  transmissionMode={flags.transmissionMode}
                  driveMode={flags.driveMode}
                  isBraking={telemetry.isBraking || virtualBrake > 0.05}
                  throttle={Math.max(virtualThrottle, telemetry.throttle)}
                  headlightsOn={flags.headlightsOn}
                  hazardsOn={flags.hazardsOn}
                  handbrake={handbrakeActive}
                  compact
                  onHorn={handleHorn}
                  onToggleHandbrake={toggleHandbrake}
                />
              </div>
            )}

            <div className="flex items-end justify-between gap-2 sm:gap-3">
              {/* Left: Active Steering Control */}
              <div className="pointer-events-auto">
                {steeringMode === 'wheel' && (
                  <SteeringWheelControl
                    steerDeg={telemetry.steerDeg}
                    onSteerChange={handleVirtualSteer}
                    onHorn={handleHorn}
                    compact={viewportMetrics.compactHud}
                  />
                )}
                {steeringMode === 'arrows' && (
                  <ArrowSteeringControl
                    steerDeg={telemetry.steerDeg}
                    onSteerChange={handleVirtualSteer}
                    onHorn={handleHorn}
                    compact={viewportMetrics.compactHud}
                  />
                )}
                {steeringMode === 'slider' && (
                  <SliderSteeringControl
                    steerDeg={telemetry.steerDeg}
                    onSteerChange={handleVirtualSteer}
                    onHorn={handleHorn}
                    compact={viewportMetrics.compactHud}
                  />
                )}
              </div>

              {/* Center (Landscape Mobile & Desktop): Speed & RPM Cluster */}
              {!viewportMetrics.narrowPortrait && (
                <div className="flex flex-col items-center gap-1">
                  <SpeedCluster
                    speedKmh={telemetry.speedKmh}
                    rpm={telemetry.rpm}
                    gearLabel={telemetry.gearLabel}
                    transmissionMode={flags.transmissionMode}
                    driveMode={flags.driveMode}
                    isBraking={telemetry.isBraking || virtualBrake > 0.05}
                    throttle={Math.max(virtualThrottle, telemetry.throttle)}
                    headlightsOn={flags.headlightsOn}
                    hazardsOn={flags.hazardsOn}
                    handbrake={handbrakeActive}
                    compact={viewportMetrics.compactHud}
                    onHorn={handleHorn}
                    onToggleHandbrake={toggleHandbrake}
                  />
                  {!viewportMetrics.compactHud && (
                    <div className="hidden lg:block text-[11px] text-zinc-400/90">
                      WASD / Setas para dirigir · Espaço freio de mão · B buzina · C câmera
                    </div>
                  )}
                </div>
              )}

              {/* Right: Pushbutton Manual Shifter (if manual) + Pedals */}
              <div className="pointer-events-auto flex items-end gap-1.5 sm:gap-2.5">
                {flags.transmissionMode === 'manual' && (
                  <ManualShiftButtons
                    gearLabel={telemetry.gearLabel}
                    onShiftUp={() => sceneRef.current?.shiftUp()}
                    onShiftDown={() => sceneRef.current?.shiftDown()}
                    compact={viewportMetrics.compactHud}
                  />
                )}
                <PedalsControl
                  throttleActive={Math.max(virtualThrottle, telemetry.throttle)}
                  brakeActive={Math.max(virtualBrake, telemetry.brake)}
                  onThrottleChange={handleVirtualThrottle}
                  onBrakeChange={handleVirtualBrake}
                  handbrakeActive={handbrakeActive}
                  onToggleHandbrake={toggleHandbrake}
                  compact={viewportMetrics.compactHud}
                />
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Race Finish / Victory Modal */}
      {loaded && telemetry.raceFinished && !finishDismissed && (
        <RaceFinishOverlay
          isVictory={telemetry.isVictory}
          position={telemetry.position}
          totalRaceMs={telemetry.totalRaceMs}
          bestLapMs={telemetry.bestLapMs}
          standings={telemetry.standings}
          onRestart={handleRestartRace}
          onContinue={() => setFinishDismissed(true)}
        />
      )}
    </div>
  );
}

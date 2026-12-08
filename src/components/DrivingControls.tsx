import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Flag,
  Radio,
  RotateCcw,
  Trophy,
} from 'lucide-react';
import type {
  DriveMode,
  RaceNpcDot,
  RaceStandingEntry,
  TransmissionMode,
} from '../engine/carMechanics';
import { getMiniMapData } from '../engine/mapLayout';

/* -------------------------------------------------------------------------- */
/*                                SOUND HELPER                                */
/* -------------------------------------------------------------------------- */

let hornAudioCtx: AudioContext | null = null;

function triggerHornSound() {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    if (!hornAudioCtx) {
      hornAudioCtx = new AudioCtx();
    }
    if (hornAudioCtx.state === 'suspended') {
      void hornAudioCtx.resume();
    }
    const now = hornAudioCtx.currentTime;
    const freqs = [349.2, 440.0, 698.4];
    const durSec = 0.36;

    const master = hornAudioCtx.createGain();
    master.gain.setValueAtTime(0.001, now);
    master.gain.linearRampToValueAtTime(0.22, now + 0.02);
    master.gain.setValueAtTime(0.22, now + durSec - 0.04);
    master.gain.exponentialRampToValueAtTime(0.001, now + durSec);

    freqs.forEach((f, idx) => {
      if (!hornAudioCtx) return;
      const osc = hornAudioCtx.createOscillator();
      osc.type = idx === 2 ? 'sawtooth' : 'triangle';
      osc.frequency.setValueAtTime(f, now);

      const toneGain = hornAudioCtx.createGain();
      toneGain.gain.value = idx === 2 ? 0.09 : 0.45;

      osc.connect(toneGain);
      toneGain.connect(master);
      osc.start(now);
      osc.stop(now + durSec + 0.02);
    });

    master.connect(hornAudioCtx.destination);
  } catch {
    // audio fallback
  }
}

function triggerGearClickSound() {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    if (!hornAudioCtx) {
      hornAudioCtx = new AudioCtx();
    }
    if (hornAudioCtx.state === 'suspended') {
      void hornAudioCtx.resume();
    }
    const now = hornAudioCtx.currentTime;
    const osc = hornAudioCtx.createOscillator();
    const gain = hornAudioCtx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(320, now);
    osc.frequency.exponentialRampToValueAtTime(50, now + 0.04);

    gain.gain.setValueAtTime(0.14, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.05);

    osc.connect(gain);
    gain.connect(hornAudioCtx.destination);
    osc.start(now);
    osc.stop(now + 0.06);
  } catch {
    // audio fallback
  }
}

/* -------------------------------------------------------------------------- */
/*                     1970 CHALLENGER R/T STEERING WHEEL                     */
/* -------------------------------------------------------------------------- */

interface SteeringWheelProps {
  steerDeg: number;
  onSteerChange: (value: number) => void;
  onHorn?: () => void;
  compact?: boolean;
}

export function SteeringWheelControl({
  steerDeg,
  onSteerChange,
  onHorn,
  compact = false,
}: SteeringWheelProps) {
  const wheelRef = useRef<HTMLDivElement | null>(null);
  const [dragging, setDragging] = useState(false);
  const [dragSteer, setDragSteer] = useState(0);
  const [hornPressed, setHornPressed] = useState(false);

  // Progressive visual steering wheel rotation
  const visualAngle = dragging ? -dragSteer * 350 : -steerDeg * 12.8;

  const updateFromPointer = (clientX: number, clientY: number) => {
    const el = wheelRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const dx = clientX - cx;
    const normalized = Math.max(-1, Math.min(1, -dx / (rect.width * 0.76)));
    void clientY;
    setDragSteer(normalized);
    onSteerChange(normalized);
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    // If user clicked the center horn button, do not capture wheel drag
    const target = e.target as HTMLElement;
    if (target.closest('.horn-button')) return;

    e.currentTarget.setPointerCapture(e.pointerId);
    setDragging(true);
    updateFromPointer(e.clientX, e.clientY);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragging) return;
    updateFromPointer(e.clientX, e.clientY);
  };

  const handlePointerEnd = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragging) return;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    setDragging(false);
    setDragSteer(0);
    onSteerChange(0);
  };

  const handleHornClick = (e: React.PointerEvent) => {
    e.stopPropagation();
    setHornPressed(true);
    triggerHornSound();
    onHorn?.();
    setTimeout(() => setHornPressed(false), 380);
  };

  return (
    <div className="select-none touch-none flex flex-col items-center">
      <div
        ref={wheelRef}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerEnd}
        onPointerCancel={handlePointerEnd}
        role="slider"
        aria-label="Volante Muscle Car"
        aria-valuemin={-28}
        aria-valuemax={28}
        aria-valuenow={steerDeg}
        title="Arraste para esterçar · Clique no centro R/T para buzinar"
        className={`relative cursor-grab active:cursor-grabbing drop-shadow-[0_14px_28px_rgba(0,0,0,0.85)] ${
          compact ? 'w-[134px] h-[134px]' : 'w-[180px] h-[180px] sm:w-[200px] sm:h-[200px]'
        }`}
      >
        <svg
          viewBox="0 0 200 200"
          className="w-full h-full will-change-transform"
          style={{
            transform: `rotate(${visualAngle.toFixed(1)}deg)`,
            transition: dragging ? 'none' : 'transform 60ms linear',
          }}
        >
          <defs>
            <radialGradient id="walnutRim" cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor="#5d2812" />
              <stop offset="68%" stopColor="#3d180b" />
              <stop offset="88%" stopColor="#220d06" />
              <stop offset="100%" stopColor="#4f210e" />
            </radialGradient>
            <linearGradient id="walnutHighlight" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="rgba(255,180,120,0.35)" />
              <stop offset="50%" stopColor="rgba(255,180,120,0.02)" />
              <stop offset="100%" stopColor="rgba(0,0,0,0.5)" />
            </linearGradient>
            <linearGradient id="chromeSpoke" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#f3f4f6" />
              <stop offset="42%" stopColor="#cbd5e1" />
              <stop offset="52%" stopColor="#94a3b8" />
              <stop offset="100%" stopColor="#e2e8f0" />
            </linearGradient>
            <radialGradient id="hornBezel" cx="40%" cy="35%" r="65%">
              <stop offset="0%" stopColor="#333842" />
              <stop offset="70%" stopColor="#181a20" />
              <stop offset="100%" stopColor="#0b0c10" />
            </radialGradient>
            <radialGradient id="hornCenter" cx="35%" cy="30%" r="70%">
              <stop offset="0%" stopColor="#c5221f" />
              <stop offset="60%" stopColor="#871311" />
              <stop offset="100%" stopColor="#4a0807" />
            </radialGradient>
            <filter id="wheelShadow" x="-15%" y="-15%" width="130%" height="130%">
              <feDropShadow dx="0" dy="4" stdDeviation="5" floodColor="#000" floodOpacity="0.75" />
            </filter>
          </defs>

          {/* Cast Drop Shadow */}
          <circle cx="100" cy="104" r="85" fill="none" stroke="rgba(0,0,0,0.4)" strokeWidth="16" />

          {/* Outer Walnut Woodgrain Rim */}
          <circle
            cx="100"
            cy="100"
            r="84"
            fill="none"
            stroke="url(#walnutRim)"
            strokeWidth="18"
            filter="url(#wheelShadow)"
          />
          {/* Gloss Sheen Over Rim */}
          <circle
            cx="100"
            cy="100"
            r="84"
            fill="none"
            stroke="url(#walnutHighlight)"
            strokeWidth="18"
          />
          {/* Inner Chrome Trim Bead */}
          <circle
            cx="100"
            cy="100"
            r="75"
            fill="none"
            stroke="rgba(255,255,255,0.4)"
            strokeWidth="1.6"
          />
          {/* Outer Rim Chrome Edge */}
          <circle
            cx="100"
            cy="100"
            r="92.5"
            fill="none"
            stroke="rgba(255,255,255,0.18)"
            strokeWidth="1"
          />

          {/* Top Center Red Leather Sight Ring */}
          <rect x="97" y="8" width="6" height="16" rx="2" fill="#ef4444" />
          <line x1="97" y1="12" x2="103" y2="12" stroke="#fff" strokeWidth="0.8" opacity="0.6" />

          {/* 3 Brushed Stainless Steel Slotted Muscle Spokes */}
          {/* Left Spoke */}
          <path d="M 24 94 L 84 93 L 84 107 L 24 106 Z" fill="url(#chromeSpoke)" />
          <line x1="24" y1="94" x2="84" y2="93" stroke="rgba(255,255,255,0.7)" strokeWidth="1" />
          <circle cx="44" cy="100" r="3.4" fill="#0f1115" stroke="#fff" strokeWidth="0.6" />
          <circle cx="58" cy="100" r="3.4" fill="#0f1115" stroke="#fff" strokeWidth="0.6" />
          <circle cx="72" cy="100" r="3.0" fill="#0f1115" stroke="#fff" strokeWidth="0.6" />

          {/* Right Spoke */}
          <path d="M 116 93 L 176 94 L 176 106 L 116 107 Z" fill="url(#chromeSpoke)" />
          <line x1="116" y1="93" x2="176" y2="94" stroke="rgba(255,255,255,0.7)" strokeWidth="1" />
          <circle cx="156" cy="100" r="3.4" fill="#0f1115" stroke="#fff" strokeWidth="0.6" />
          <circle cx="142" cy="100" r="3.4" fill="#0f1115" stroke="#fff" strokeWidth="0.6" />
          <circle cx="128" cy="100" r="3.0" fill="#0f1115" stroke="#fff" strokeWidth="0.6" />

          {/* Bottom Spoke */}
          <path d="M 93 116 L 107 116 L 106 176 L 94 176 Z" fill="url(#chromeSpoke)" />
          <line x1="93" y1="116" x2="94" y2="176" stroke="rgba(255,255,255,0.7)" strokeWidth="1" />
          <circle cx="100" cy="138" r="3.4" fill="#0f1115" stroke="#fff" strokeWidth="0.6" />
          <circle cx="100" cy="154" r="3.4" fill="#0f1115" stroke="#fff" strokeWidth="0.6" />

          {/* Center Hub & Clickable Horn Pad */}
          <circle
            cx="100"
            cy="100"
            r="26"
            fill="url(#hornBezel)"
            stroke="url(#chromeSpoke)"
            strokeWidth="3.6"
          />
          <circle
            cx="100"
            cy="100"
            r="23"
            fill="none"
            stroke="rgba(0,0,0,0.8)"
            strokeWidth="1.2"
          />

          {/* Clickable R/T Center Emblem */}
          <g
            className="horn-button cursor-pointer"
            onPointerDown={handleHornClick}
            transform={hornPressed ? 'scale(0.94) translate(6, 6)' : undefined}
          >
            <circle
              cx="100"
              cy="100"
              r="15"
              fill="url(#hornCenter)"
              stroke="#e2e8f0"
              strokeWidth="1.8"
            />
            <text
              x="100"
              y="103.5"
              textAnchor="middle"
              fill="#ffffff"
              fontSize="9.5"
              fontWeight="800"
              fontFamily="Chakra Petch, sans-serif"
              letterSpacing="0.8"
            >
              R/T
            </text>
          </g>
        </svg>
      </div>
    </div>
  );
}

export function ArrowSteeringControl({
  steerDeg,
  onSteerChange,
  compact = false,
}: SteeringWheelProps) {
  const [heldDir, setHeldDir] = useState<-1 | 0 | 1>(0);
  const leftActive = heldDir === 1 || steerDeg > 2;
  const rightActive = heldDir === -1 || steerDeg < -2;

  const bindSteerDir = (dir: 1 | -1) => ({
    onPointerDown: (e: React.PointerEvent<HTMLButtonElement>) => {
      e.currentTarget.setPointerCapture(e.pointerId);
      setHeldDir(dir);
      onSteerChange(dir);
    },
    onPointerUp: (e: React.PointerEvent<HTMLButtonElement>) => {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
      setHeldDir(0);
      onSteerChange(0);
    },
    onPointerCancel: () => {
      setHeldDir(0);
      onSteerChange(0);
    },
    onLostPointerCapture: () => {
      setHeldDir(0);
      onSteerChange(0);
    },
  });

  return (
    <div className={`select-none touch-none flex items-center ${compact ? 'gap-2' : 'gap-2.5 sm:gap-3'}`}>
      <button
        type="button"
        aria-label="Virar à Esquerda"
        title="Esquerda (A ou ←)"
        {...bindSteerDir(1)}
        className={`${
          compact ? 'w-[68px] h-[68px] rounded-2xl' : 'w-20 h-20 sm:w-[90px] sm:h-[90px] rounded-2xl'
        } border flex items-center justify-center transition-all duration-75 cursor-pointer shadow-[0_12px_24px_rgba(0,0,0,0.7)] ${
          leftActive
            ? 'scale-95 bg-red-600 border-red-300 text-white'
            : 'bg-[#141720]/90 backdrop-blur-sm border-white/15 text-zinc-200 hover:border-white/30'
        }`}
      >
        <ChevronLeft className={compact ? 'w-8 h-8' : 'w-10 h-10 sm:w-11 sm:h-11'} strokeWidth={2.8} />
      </button>

      <button
        type="button"
        aria-label="Virar à Direita"
        title="Direita (D ou →)"
        {...bindSteerDir(-1)}
        className={`${
          compact ? 'w-[68px] h-[68px] rounded-2xl' : 'w-20 h-20 sm:w-[90px] sm:h-[90px] rounded-2xl'
        } border flex items-center justify-center transition-all duration-75 cursor-pointer shadow-[0_12px_24px_rgba(0,0,0,0.7)] ${
          rightActive
            ? 'scale-95 bg-red-600 border-red-300 text-white'
            : 'bg-[#141720]/90 backdrop-blur-sm border-white/15 text-zinc-200 hover:border-white/30'
        }`}
      >
        <ChevronRight className={compact ? 'w-8 h-8' : 'w-10 h-10 sm:w-11 sm:h-11'} strokeWidth={2.8} />
      </button>
    </div>
  );
}

export function SliderSteeringControl({
  steerDeg,
  onSteerChange,
  compact = false,
}: SteeringWheelProps) {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const [dragging, setDragging] = useState(false);
  const [dragValue, setDragValue] = useState(0);

  const activeVal = dragging ? dragValue : Math.max(-1, Math.min(1, steerDeg / 28));
  const thumbPct = 50 - activeVal * 38;

  const updateFromPointer = (clientX: number) => {
    const el = trackRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const rel = (clientX - rect.left) / rect.width;
    const normalized = Math.max(-1, Math.min(1, (0.5 - rel) / 0.42));
    setDragValue(normalized);
    onSteerChange(normalized);
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    setDragging(true);
    updateFromPointer(e.clientX);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragging) return;
    updateFromPointer(e.clientX);
  };

  const handlePointerEnd = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragging) return;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    setDragging(false);
    setDragValue(0);
    onSteerChange(0);
  };

  return (
    <div className="select-none touch-none">
      <div
        ref={trackRef}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerEnd}
        onPointerCancel={handlePointerEnd}
        role="slider"
        aria-label="Barra de Direção"
        aria-valuemin={-28}
        aria-valuemax={28}
        aria-valuenow={steerDeg}
        title="Deslize para esterçar (ou use A / D)"
        className={`relative bg-[#141720]/90 backdrop-blur-sm border border-white/15 shadow-[0_12px_26px_rgba(0,0,0,0.7)] flex items-center justify-between cursor-ew-resize ${
          compact ? 'w-[180px] h-14 rounded-2xl px-3' : 'w-[202px] sm:w-[246px] h-[68px] rounded-2xl px-4'
        }`}
      >
        <ChevronLeft className={`${compact ? 'w-5 h-5' : 'w-6 h-6'} text-zinc-500 pointer-events-none`} />
        <div className="absolute left-1/2 top-2.5 bottom-2.5 w-px -translate-x-1/2 bg-white/15 pointer-events-none" />
        <ChevronRight className={`${compact ? 'w-5 h-5' : 'w-6 h-6'} text-zinc-500 pointer-events-none`} />

        <div
          className={`absolute top-1/2 -translate-y-1/2 -translate-x-1/2 border flex items-center justify-center pointer-events-none shadow-lg ${
            compact ? 'w-10 h-10 rounded-xl' : 'w-12 h-12 rounded-xl'
          } ${
            dragging || Math.abs(activeVal) > 0.08
              ? 'bg-red-600 border-red-300 text-white'
              : 'bg-[#2a303f] border-white/25 text-zinc-100'
          }`}
          style={{ left: `${thumbPct.toFixed(1)}%` }}
        >
          <span className="w-1.5 h-5 rounded-full bg-white/80" />
        </div>
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*                     AUTHENTIC HURST PISTOL GRIP SHIFTER                    */
/* -------------------------------------------------------------------------- */

interface HurstShifterProps {
  gearLabel: string;
  onShiftUp: () => void;
  onShiftDown: () => void;
  compact?: boolean;
}

export function HurstShifterControl({
  gearLabel,
  onShiftUp,
  onShiftDown,
  compact = false,
}: HurstShifterProps) {
  const canUp = gearLabel !== '4';
  const canDown = gearLabel !== 'R';
  const [shiftDirection, setShiftDirection] = useState<'up' | 'down' | null>(null);

  const handleUp = () => {
    if (!canUp) return;
    setShiftDirection('up');
    triggerGearClickSound();
    onShiftUp();
    setTimeout(() => setShiftDirection(null), 180);
  };

  const handleDown = () => {
    if (!canDown) return;
    setShiftDirection('down');
    triggerGearClickSound();
    onShiftDown();
    setTimeout(() => setShiftDirection(null), 180);
  };

  return (
    <div
      className={`select-none touch-none flex flex-col items-center bg-[#10131a]/90 backdrop-blur-sm border border-white/15 shadow-[0_14px_30px_rgba(0,0,0,0.8)] ${
        compact ? 'rounded-xl p-1.5' : 'rounded-2xl p-2'
      }`}
    >
      {/* Shift Up Tap Zone */}
      <button
        type="button"
        onClick={handleUp}
        disabled={!canUp}
        aria-label="Subir Marcha (+)"
        title="Subir marcha (E)"
        className={`${
          compact ? 'w-10 h-7 rounded-lg' : 'w-12 h-9 rounded-xl'
        } border flex items-center justify-center transition-all cursor-pointer ${
          canUp
            ? 'bg-[#1e2330] border-white/15 text-amber-300 hover:bg-amber-500/25 active:scale-90 active:bg-amber-500'
            : 'bg-zinc-900/60 border-white/5 text-zinc-600 cursor-not-allowed'
        }`}
      >
        <ChevronUp className={compact ? 'w-4 h-4' : 'w-5 h-5'} strokeWidth={2.8} />
      </button>

      {/* 1970 Hurst Pistol Grip Handle Graphic */}
      <div
        className={`relative flex items-center justify-center ${
          compact ? 'my-0.5 w-11 h-12' : 'my-1 w-14 h-16'
        }`}
      >
        <svg
          viewBox="0 0 60 70"
          className="w-full h-full will-change-transform drop-shadow-[0_4px_8px_rgba(0,0,0,0.7)]"
          style={{
            transform:
              shiftDirection === 'up'
                ? 'translateY(-6px) rotate(-6deg)'
                : shiftDirection === 'down'
                  ? 'translateY(6px) rotate(6deg)'
                  : 'none',
            transition: 'transform 90ms ease-out',
          }}
        >
          <defs>
            <linearGradient id="hurstWood" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#7a3418" />
              <stop offset="50%" stopColor="#481c0c" />
              <stop offset="100%" stopColor="#6e2d14" />
            </linearGradient>
            <linearGradient id="hurstChrome" x1="0" y1="0" x2="1" y2="0">
              <stop offset="0%" stopColor="#e5e7eb" />
              <stop offset="50%" stopColor="#9ca3af" />
              <stop offset="100%" stopColor="#ffffff" />
            </linearGradient>
          </defs>

          {/* Stitched Accordion Leather Boot Base */}
          <path
            d="M 12 56 Q 30 50 48 56 L 52 68 L 8 68 Z"
            fill="#14161b"
            stroke="#2e3340"
            strokeWidth="1.5"
          />
          <path d="M 15 62 Q 30 58 45 62" stroke="#4b5563" strokeWidth="0.8" fill="none" />

          {/* Chrome Shifter Stick */}
          <rect x="27" y="24" width="6" height="34" rx="2" fill="url(#hurstChrome)" />

          {/* Woodgrain Pistol Grip Handle */}
          <path
            d="M 22 6 C 22 2, 38 2, 38 6 L 36 26 C 36 29, 24 29, 24 26 Z"
            fill="url(#hurstWood)"
            stroke="#2b1108"
            strokeWidth="1.2"
          />
          {/* Finger Scallops on Left Edge */}
          <circle cx="21" cy="11" r="2.2" fill="#301309" />
          <circle cx="21" cy="17" r="2.2" fill="#301309" />
          <circle cx="21" cy="23" r="2.2" fill="#301309" />

          {/* Top Inset Hurst Badge */}
          <rect x="27" y="5" width="6" height="8" rx="1.5" fill="#e5e7eb" />
          <text
            x="30"
            y="11.5"
            textAnchor="middle"
            fill="#111827"
            fontSize="4.5"
            fontWeight="900"
            fontFamily="sans-serif"
          >
            H
          </text>
        </svg>

        {/* Current Gear Badge */}
        <div
          className={`absolute right-0 top-1/2 -translate-y-1/2 rounded-md bg-[#0a0c10] border border-white/20 flex items-center justify-center ${
            compact ? 'w-5 h-5' : 'w-6 h-6'
          }`}
        >
          <span
            className={`font-display font-bold ${compact ? 'text-[10px]' : 'text-xs'} ${
              gearLabel === 'R'
                ? 'text-red-400'
                : gearLabel === 'N'
                  ? 'text-emerald-400'
                  : 'text-amber-300'
            }`}
          >
            {gearLabel}
          </span>
        </div>
      </div>

      {/* Shift Down Tap Zone */}
      <button
        type="button"
        onClick={handleDown}
        disabled={!canDown}
        aria-label="Reduzir Marcha (−)"
        title="Reduzir marcha (Q)"
        className={`${
          compact ? 'w-10 h-7 rounded-lg' : 'w-12 h-9 rounded-xl'
        } border flex items-center justify-center transition-all cursor-pointer ${
          canDown
            ? 'bg-[#1e2330] border-white/15 text-red-300 hover:bg-red-500/25 active:scale-90 active:bg-red-500'
            : 'bg-zinc-900/60 border-white/5 text-zinc-600 cursor-not-allowed'
        }`}
      >
        <ChevronDown className={compact ? 'w-4 h-4' : 'w-5 h-5'} strokeWidth={2.8} />
      </button>
    </div>
  );
}

export const ManualShiftButtons = HurstShifterControl;

/* -------------------------------------------------------------------------- */
/*                      AUTHENTIC AUTOMOTIVE CAR PEDALS                       */
/* -------------------------------------------------------------------------- */

interface PedalsProps {
  throttleActive: number;
  brakeActive: number;
  onThrottleChange: (value: number) => void;
  onBrakeChange: (value: number) => void;
  handbrakeActive?: boolean;
  onToggleHandbrake?: () => void;
  compact?: boolean;
}

export function PedalsControl({
  throttleActive,
  brakeActive,
  onThrottleChange,
  onBrakeChange,
  handbrakeActive = false,
  onToggleHandbrake,
  compact = false,
}: PedalsProps) {
  const isBraking = brakeActive > 0.05;
  const isGassing = throttleActive > 0.05;

  const bindHold = (onChange: (v: number) => void) => ({
    onPointerDown: (e: React.PointerEvent<HTMLButtonElement>) => {
      e.currentTarget.setPointerCapture(e.pointerId);
      onChange(1);
    },
    onPointerUp: (e: React.PointerEvent<HTMLButtonElement>) => {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
      onChange(0);
    },
    onPointerCancel: () => onChange(0),
    onLostPointerCapture: () => onChange(0),
  });

  return (
    <div className={`select-none touch-none flex items-end ${compact ? 'gap-1' : 'gap-2 sm:gap-3'}`}>
      {/* Handbrake / Emergency Brake Button */}
      {onToggleHandbrake && (
        <button
          type="button"
          onClick={onToggleHandbrake}
          aria-label="Freio de Mão"
          title="Freio de Mão (Espaço)"
          className={`${
            compact ? 'h-14 w-8 rounded-xl gap-0.5' : 'h-20 w-14 sm:h-24 sm:w-16 rounded-2xl gap-1'
          } border flex flex-col items-center justify-center transition-all cursor-pointer shadow-[0_12px_24px_rgba(0,0,0,0.7)] ${
            handbrakeActive
              ? 'bg-red-600/90 border-red-300 text-white scale-95 shadow-[0_0_16px_rgba(239,68,68,0.5)]'
              : 'bg-[#151922]/90 backdrop-blur-sm border-white/15 text-zinc-400 hover:border-white/30'
          }`}
        >
          <div
            className={`${
              compact ? 'w-4 h-4 text-[9px]' : 'w-6 h-6 text-[11px]'
            } rounded-full border-2 border-current flex items-center justify-center font-display font-bold`}
          >
            P
          </div>
          <span className={`${compact ? 'text-[7px]' : 'text-[9px]'} font-bold tracking-wider`}>
            PARK
          </span>
        </button>
      )}

      {/* Heavy-Duty Cast Brake Pedal */}
      <button
        type="button"
        aria-label="Pedal do Freio"
        title="Freio (S ou ↓)"
        {...bindHold(onBrakeChange)}
        className={`relative ${
          compact ? 'w-[78px] h-[90px] rounded-2xl p-2' : 'w-[90px] h-[112px] sm:w-[112px] sm:h-[136px] rounded-2xl p-2.5'
        } border transition-all duration-75 cursor-pointer flex flex-col items-center justify-between shadow-[0_14px_28px_rgba(0,0,0,0.75)] ${
          isBraking
            ? 'translate-y-2 scale-[0.93] bg-gradient-to-b from-[#2e1215] to-[#12080a] border-red-500 shadow-[0_0_20px_rgba(239,68,68,0.4)]'
            : 'bg-gradient-to-b from-[#2d323f] via-[#1c202a] to-[#13161e] border-white/20 hover:border-white/35'
        }`}
      >
        {/* Steel Pedal Hanging Arm */}
        <div
          className={`absolute left-1/2 -translate-x-1/2 bg-zinc-700 rounded-t-sm border-t border-x border-white/20 ${
            compact ? '-top-2.5 w-4 h-2.5' : '-top-3.5 w-5 h-3.5'
          }`}
        />

        {/* Non-Slip Heavy Rubber Tread Blocks */}
        <div className={`w-full flex flex-col ${compact ? 'gap-1.5 pt-1 px-0.5' : 'gap-2 pt-1.5 px-1'}`}>
          <div className="h-2 w-full rounded bg-zinc-950/90 border-b border-white/20 shadow-inner" />
          <div className="h-2 w-full rounded bg-zinc-950/90 border-b border-white/20 shadow-inner" />
          <div className="h-2 w-full rounded bg-zinc-950/90 border-b border-white/20 shadow-inner" />
          {!compact && (
            <div className="h-2 w-full rounded bg-zinc-950/90 border-b border-white/20 shadow-inner" />
          )}
        </div>

        {/* Brushed Metal Plaque */}
        <div
          className={`w-full py-0.5 rounded border text-center font-display font-black tracking-widest ${
            compact ? 'text-[9px]' : 'text-[10px]'
          } ${
            isBraking
              ? 'bg-red-500/20 border-red-400 text-red-200'
              : 'bg-black/40 border-white/10 text-zinc-300'
          }`}
        >
          {compact ? 'BRAKE' : 'DISC BRAKE'}
        </div>
      </button>

      {/* Tall Muscle-Car Billet Aluminum Organ Throttle Pedal */}
      <button
        type="button"
        aria-label="Pedal do Acelerador"
        title="Acelerador (W ou ↑)"
        {...bindHold(onThrottleChange)}
        className={`relative ${
          compact ? 'w-[68px] h-[136px] rounded-2xl p-2' : 'w-[78px] h-[156px] sm:w-[90px] sm:h-[180px] rounded-2xl p-2.5'
        } border transition-all duration-75 cursor-pointer flex flex-col items-center justify-between shadow-[0_14px_28px_rgba(0,0,0,0.75)] ${
          isGassing
            ? 'translate-y-2.5 scale-[0.93] bg-gradient-to-b from-[#3a2211] to-[#140c06] border-amber-400 shadow-[0_0_20px_rgba(245,158,11,0.4)]'
            : 'bg-gradient-to-b from-[#363c4c] via-[#212634] to-[#141721] border-white/20 hover:border-white/35'
        }`}
      >
        {/* Longitudinal Aluminum Ribs with Countersunk Screws */}
        <div className={`w-full flex flex-col ${compact ? 'gap-2 pt-1.5 px-0.5' : 'gap-2.5 pt-2.5 px-1'}`}>
          {(compact ? [0, 1, 2, 3, 4] : [0, 1, 2, 3, 4, 5, 6]).map((idx) => (
            <div
              key={idx}
              className="h-2 w-full rounded-full bg-zinc-950/90 border-b border-white/20 flex items-center justify-between px-1.5"
            >
              <span className="w-1 h-1 rounded-full bg-white/40" />
              <span className="w-1 h-1 rounded-full bg-white/40" />
            </div>
          ))}
        </div>

        {/* Floor Hinge Bracket Detail */}
        <div
          className={`w-full py-0.5 rounded border text-center font-display font-black tracking-widest ${
            compact ? 'text-[9px]' : 'text-[10px]'
          } ${
            isGassing
              ? 'bg-amber-500/20 border-amber-400 text-amber-200'
              : 'bg-black/40 border-white/10 text-zinc-300'
          }`}
        >
          GAS
        </div>
      </button>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*            AUTHENTIC AUTOMOTIVE DUAL ANALOG INSTRUMENT CLUSTER            */
/* -------------------------------------------------------------------------- */

export interface SpeedClusterProps {
  speedKmh: number;
  rpm: number;
  gearLabel: string;
  transmissionMode?: TransmissionMode;
  driveMode?: DriveMode;
  isBraking?: boolean;
  throttle?: number;
  brake?: number;
  headlightsOn?: boolean;
  hazardsOn?: boolean;
  handbrake?: boolean;
  compact?: boolean;
  onHorn?: () => void;
  onToggleHazards?: () => void;
  onToggleHandbrake?: () => void;
}

export function CarInstrumentCluster({
  speedKmh,
  rpm,
  gearLabel,
  transmissionMode = 'auto',
  driveMode = 'normal',
  isBraking = false,
  throttle = 0,
  headlightsOn = true,
  hazardsOn = false,
  handbrake = false,
  compact = false,
}: SpeedClusterProps) {
  const uid = useId().replace(/:/g, '');
  const [blinkOn, setBlinkOn] = useState(false);

  useEffect(() => {
    if (!hazardsOn) {
      setBlinkOn(false);
      return;
    }
    const timer = setInterval(() => {
      setBlinkOn((v) => !v);
    }, 380);
    return () => clearInterval(timer);
  }, [hazardsOn]);

  // Tachometer Needle Angle: 0 to 7000 RPM mapped from -130 deg to +125 deg (255 deg sweep)
  const rpmClamp = Math.min(7000, Math.max(0, rpm));
  const rpmRatio = rpmClamp / 7000;
  const rpmAngle = -130 + rpmRatio * 255;
  const isShiftWarning = rpm > 5600;

  // Speedometer Needle Angle: 0 to 240 km/h mapped from -125 deg to +125 deg (250 deg sweep)
  const speedClamp = Math.min(240, Math.max(0, speedKmh));
  const speedRatio = speedClamp / 240;
  const speedAngle = -125 + speedRatio * 250;

  // Outer NFSU2 curved throttle/boost arc fill (driven by throttle + high-RPM load)
  const boostLoad = Math.min(1, Math.max(throttle * 0.85, (rpmClamp - 840) / 5800));

  // Helper to compute SVG arc path (angles in degrees where 0 = 12 o'clock, clockwise)
  const describeArc = (cx: number, cy: number, r: number, startDeg: number, endDeg: number) => {
    const startRad = ((startDeg - 90) * Math.PI) / 180;
    const endRad = ((endDeg - 90) * Math.PI) / 180;
    const x1 = cx + r * Math.cos(startRad);
    const y1 = cy + r * Math.sin(startRad);
    const x2 = cx + r * Math.cos(endRad);
    const y2 = cy + r * Math.sin(endRad);
    const largeArc = Math.abs(endDeg - startDeg) > 180 ? 1 : 0;
    const sweep = endDeg >= startDeg ? 1 : 0;
    return `M ${x1.toFixed(2)} ${y1.toFixed(2)} A ${r} ${r} 0 ${largeArc} ${sweep} ${x2.toFixed(2)} ${y2.toFixed(2)}`;
  };

  // Main Tachometer Ticks (0..7 major + 0.5 minor)
  const tachTicks = useMemo(() => {
    const list = [];
    for (let i = 0; i <= 14; i++) {
      const val = i * 0.5;
      const isMajor = i % 2 === 0;
      const angle = -130 + (val / 7) * 255;
      const rad = ((angle - 90) * Math.PI) / 180;
      const xOuter = 100 + Math.cos(rad) * 76;
      const yOuter = 100 + Math.sin(rad) * 76;
      const xInner = 100 + Math.cos(rad) * (isMajor ? 63 : 69);
      const yInner = 100 + Math.sin(rad) * (isMajor ? 63 : 69);
      const xText = 100 + Math.cos(rad) * 51;
      const yText = 100 + Math.sin(rad) * 51;
      const isRed = val >= 5.5;
      list.push({ val, label: Math.round(val), isMajor, xOuter, yOuter, xInner, yInner, xText, yText, isRed });
    }
    return list;
  }, []);

  // Companion Speedometer Ticks (0..240 km/h)
  const speedTicks = useMemo(() => {
    const list = [];
    for (let i = 0; i <= 12; i++) {
      const val = i * 20;
      const isMajor = i % 2 === 0;
      const angle = -125 + (i / 12) * 250;
      const rad = ((angle - 90) * Math.PI) / 180;
      const xOuter = 80 + Math.cos(rad) * 63;
      const yOuter = 80 + Math.sin(rad) * 63;
      const xInner = 80 + Math.cos(rad) * (isMajor ? 52 : 57);
      const yInner = 80 + Math.sin(rad) * (isMajor ? 52 : 57);
      const xText = 80 + Math.cos(rad) * 41;
      const yText = 80 + Math.sin(rad) * 41;
      list.push({ val, isMajor, xOuter, yOuter, xInner, yInner, xText, yText });
    }
    return list;
  }, []);

  const rpmArcEnd = -130 + Math.max(0.01, rpmRatio) * 255;
  // Boost arc wraps cleanly along the outer-left ring from bottom-left (-142°) up toward top-left (-22°)
  const boostArcStart = -142;
  const boostArcMax = -32;
  const boostArcEnd = boostArcStart + Math.max(0.02, boostLoad) * (boostArcMax - boostArcStart);

  return (
    <div className="pointer-events-none select-none relative flex items-end justify-center">
      {/* PRIMARY NFSU2 TACHOMETER + DIGITAL SPEEDO + CURVED BOOST ARC */}
      <div
        className={`relative z-10 rounded-full shrink-0 drop-shadow-[0_14px_28px_rgba(0,0,0,0.88)] ${
          compact ? 'w-[114px] h-[114px]' : 'w-[148px] h-[148px] lg:w-[164px] lg:h-[164px]'
        }`}
      >
        <svg viewBox="0 0 200 200" className="w-full h-full overflow-visible">
          <defs>
            <radialGradient id={`dialFace_${uid}`} cx="50%" cy="46%" r="54%">
              <stop offset="0%" stopColor="#141c2b" stopOpacity="0.95" />
              <stop offset="68%" stopColor="#080b12" stopOpacity="0.96" />
              <stop offset="100%" stopColor="#04060a" stopOpacity="0.98" />
            </radialGradient>
            <linearGradient id={`cyanRim_${uid}`} x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#38bdf8" />
              <stop offset="50%" stopColor="#0284c7" />
              <stop offset="100%" stopColor="#0f172a" />
            </linearGradient>
            <linearGradient id={`rpmSweep_${uid}`} x1="0" y1="1" x2="1" y2="0">
              <stop offset="0%" stopColor="#06b6d4" />
              <stop offset="65%" stopColor="#38bdf8" />
              <stop offset="100%" stopColor={isShiftWarning ? '#ef4444' : '#f59e0b'} />
            </linearGradient>
            <linearGradient id={`boostArc_${uid}`} x1="0" y1="1" x2="0" y2="0">
              <stop offset="0%" stopColor="#0284c7" />
              <stop offset="100%" stopColor="#22d3ee" />
            </linearGradient>
            <linearGradient id={`hubMetal_${uid}`} x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#475569" />
              <stop offset="50%" stopColor="#1e293b" />
              <stop offset="100%" stopColor="#0f172a" />
            </linearGradient>
          </defs>

          {/* Outer Brushed Titanium Bezel & Neon Cyan Ring */}
          <circle
            cx="100"
            cy="100"
            r="90"
            fill={`url(#dialFace_${uid})`}
            stroke={`url(#cyanRim_${uid})`}
            strokeWidth="3.5"
          />
          <circle
            cx="100"
            cy="100"
            r="84"
            fill="none"
            stroke="rgba(56,189,248,0.18)"
            strokeWidth="1.2"
          />

          {/* Outer Left Curved Boost / Throttle Sweep Track (NFSU2 signature arc) */}
          <path
            d={describeArc(100, 100, 96, boostArcStart, boostArcMax)}
            fill="none"
            stroke="rgba(15,23,42,0.85)"
            strokeWidth="6"
            strokeLinecap="round"
          />
          <path
            d={describeArc(100, 100, 96, boostArcStart, boostArcEnd)}
            fill="none"
            stroke={`url(#boostArc_${uid})`}
            strokeWidth="4.5"
            strokeLinecap="round"
          />

          {/* Subtle Dynamic RPM Glow Trail */}
          <path
            d={describeArc(100, 100, 70, -130, rpmArcEnd)}
            fill="none"
            stroke={`url(#rpmSweep_${uid})`}
            strokeWidth="8"
            strokeLinecap="butt"
            opacity="0.22"
          />

          {/* Redline Zone Arc (5.5k to 7k RPM) */}
          <path
            d={describeArc(100, 100, 74, 70, 125)}
            fill="none"
            stroke="#ef4444"
            strokeWidth="4.5"
            strokeLinecap="round"
            opacity="0.92"
          />

          {/* Radial Ticks & Scale Numbers */}
          {tachTicks.map((t) => (
            <g key={t.val}>
              <line
                x1={t.xOuter}
                y1={t.yOuter}
                x2={t.xInner}
                y2={t.yInner}
                stroke={t.isRed ? '#ef4444' : t.isMajor ? '#e2e8f0' : '#64748b'}
                strokeWidth={t.isRed ? 2.4 : t.isMajor ? 2 : 1.1}
              />
              {t.isMajor && (
                <text
                  x={t.xText}
                  y={t.yText + 4}
                  textAnchor="middle"
                  fill={t.isRed ? '#f87171' : '#f1f5f9'}
                  fontSize="12"
                  fontWeight="700"
                  fontFamily="Chakra Petch, sans-serif"
                >
                  {t.label}
                </text>
              )}
            </g>
          ))}

          {/* Top RPM x1000 Engraving + Shift Warning LED */}
          <text
            x="100"
            y="64"
            textAnchor="middle"
            fill="#38bdf8"
            fontSize="8.2"
            fontWeight="700"
            fontFamily="Chakra Petch, sans-serif"
            letterSpacing="1"
          >
            RPM ×1000
          </text>
          <circle
            cx="100"
            cy="35"
            r={isShiftWarning ? 3.8 : 2.6}
            fill={isShiftWarning ? '#ef4444' : '#1e293b'}
            stroke={isShiftWarning ? '#fca5a5' : '#334155'}
            strokeWidth="1"
          />

          {/* Micro Tell-Tales inside lower dial (Headlights, Brake, Hazards) */}
          <g transform="translate(100, 123)">
            <text
              x="-24"
              y="0"
              textAnchor="middle"
              fill={headlightsOn ? '#38bdf8' : '#334155'}
              fontSize="8"
              fontWeight="800"
              fontFamily="JetBrains Mono, monospace"
            >
              ≡D
            </text>
            <text
              x="0"
              y="0"
              textAnchor="middle"
              fill={handbrake || isBraking ? '#ef4444' : '#334155'}
              fontSize="7.5"
              fontWeight="800"
              fontFamily="Chakra Petch, sans-serif"
            >
              BRK
            </text>
            <text
              x="24"
              y="0"
              textAnchor="middle"
              fill={hazardsOn && blinkOn ? '#34d399' : '#334155'}
              fontSize="7.5"
              fontWeight="800"
              fontFamily="sans-serif"
            >
              ◀▶
            </text>
          </g>

          {/* Integrated Crisp Digital Speedometer Window (Bottom Center of Tach) */}
          <rect
            x="66"
            y="131"
            width="68"
            height="34"
            rx="6"
            fill="#04070d"
            stroke="rgba(56,189,248,0.35)"
            strokeWidth="1.2"
          />
          <text
            x="100"
            y="153"
            textAnchor="middle"
            fill="#f8fafc"
            fontSize="21"
            fontWeight="700"
            fontFamily="JetBrains Mono, monospace"
            style={{ fontVariantNumeric: 'tabular-nums' }}
          >
            {String(speedKmh).padStart(3, '0')}
          </text>
          <text
            x="100"
            y="162"
            textAnchor="middle"
            fill="#38bdf8"
            fontSize="6.5"
            fontWeight="700"
            fontFamily="Chakra Petch, sans-serif"
            letterSpacing="1.1"
          >
            KM/H
          </text>

          {/* Glowing Neon Orange Racing Needle */}
          <g
            transform={`rotate(${rpmAngle.toFixed(1)}, 100, 100)`}
            style={{
              transition: 'transform 55ms cubic-bezier(0.16, 1, 0.3, 1)',
              willChange: 'transform',
            }}
          >
            <polygon
              points="97.2,104 98.9,25 101.1,25 102.8,104 101.6,118 98.4,118"
              fill={isShiftWarning ? '#ef4444' : '#f97316'}
            />
            <polygon points="99.3,96 99.6,27 100.4,27 100.7,96" fill="#fed7aa" />
          </g>

          {/* Center Machined Hub */}
          <circle
            cx="100"
            cy="100"
            r="14"
            fill={`url(#hubMetal_${uid})`}
            stroke="#38bdf8"
            strokeOpacity="0.45"
            strokeWidth="1.4"
          />
          <circle cx="100" cy="100" r="5" fill="#090d16" />

          {/* NFSU2 Overlapping Circular Gear Satellite Badge (Upper-Right Rim) */}
          <g transform="translate(174, 38)">
            <circle
              cx="0"
              cy="0"
              r="20"
              fill="#070a12"
              stroke={
                gearLabel === 'R'
                  ? '#ef4444'
                  : gearLabel === 'N'
                    ? '#34d399'
                    : isShiftWarning
                      ? '#ef4444'
                      : '#f59e0b'
              }
              strokeWidth="2.6"
            />
            <text
              x="0"
              y="7"
              textAnchor="middle"
              fill={
                gearLabel === 'R'
                  ? '#f87171'
                  : gearLabel === 'N'
                    ? '#34d399'
                    : '#fde68a'
              }
              fontSize="21"
              fontWeight="700"
              fontFamily="Chakra Petch, sans-serif"
            >
              {gearLabel}
            </text>
          </g>
        </svg>
      </div>

      {/* COMPANION NFSU2 ANALOG SPEEDOMETER DIAL (Nested Beside Main Tachometer on Wide & Desktop) */}
      <div
        className={`relative z-0 rounded-full shrink-0 drop-shadow-[0_12px_24px_rgba(0,0,0,0.85)] ${
          compact
            ? 'hidden min-[680px]:block -ml-5 w-[86px] h-[86px]'
            : '-ml-6 w-[112px] h-[112px] lg:w-[124px] lg:h-[124px]'
        }`}
      >
        <svg viewBox="0 0 160 160" className="w-full h-full overflow-visible">
          <defs>
            <radialGradient id={`speedFace_${uid}`} cx="50%" cy="48%" r="54%">
              <stop offset="0%" stopColor="#121826" stopOpacity="0.93" />
              <stop offset="72%" stopColor="#070a11" stopOpacity="0.95" />
              <stop offset="100%" stopColor="#04060a" stopOpacity="0.97" />
            </radialGradient>
          </defs>

          <circle
            cx="80"
            cy="80"
            r="73"
            fill={`url(#speedFace_${uid})`}
            stroke="rgba(56,189,248,0.55)"
            strokeWidth="2.8"
          />
          <circle
            cx="80"
            cy="80"
            r="68"
            fill="none"
            stroke="rgba(255,255,255,0.08)"
            strokeWidth="1"
          />

          {/* Speed Scale Ticks */}
          {speedTicks.map((t) => (
            <g key={t.val}>
              <line
                x1={t.xOuter}
                y1={t.yOuter}
                x2={t.xInner}
                y2={t.yInner}
                stroke={t.val >= 180 ? '#f59e0b' : t.isMajor ? '#e2e8f0' : '#64748b'}
                strokeWidth={t.isMajor ? 2 : 1.1}
              />
              {t.isMajor && (
                <text
                  x={t.xText}
                  y={t.yText + 3.2}
                  textAnchor="middle"
                  fill={t.val >= 180 ? '#fbbf24' : '#cbd5e1'}
                  fontSize={t.val >= 100 ? '8.5' : '9.5'}
                  fontWeight="700"
                  fontFamily="Chakra Petch, sans-serif"
                >
                  {t.val}
                </text>
              )}
            </g>
          ))}

          <text
            x="80"
            y="53"
            textAnchor="middle"
            fill="#94a3b8"
            fontSize="7.2"
            fontWeight="700"
            fontFamily="Chakra Petch, sans-serif"
            letterSpacing="0.8"
          >
            KM/H
          </text>

          {/* Subtle Mode Tag Engraved Inside Dial */}
          <text
            x="80"
            y="124"
            textAnchor="middle"
            fill={
              driveMode === 'drift'
                ? '#f87171'
                : driveMode === 'sport'
                  ? '#fbbf24'
                  : '#38bdf8'
            }
            fontSize="7.4"
            fontWeight="700"
            fontFamily="Chakra Petch, sans-serif"
            letterSpacing="0.8"
          >
            {transmissionMode === 'manual' ? 'MAN' : 'AUTO'} · {driveMode.toUpperCase()}
          </text>

          {/* Speedometer Needle */}
          <g
            transform={`rotate(${speedAngle.toFixed(1)}, 80, 80)`}
            style={{
              transition: 'transform 55ms cubic-bezier(0.16, 1, 0.3, 1)',
              willChange: 'transform',
            }}
          >
            <polygon points="77.8,82 79.1,21 80.9,21 82.2,82 81.2,94 78.8,94" fill="#38bdf8" />
            <polygon points="79.5,78 79.7,23 80.3,23 80.5,78" fill="#e0f2fe" />
          </g>

          <circle
            cx="80"
            cy="80"
            r="10.5"
            fill={`url(#hubMetal_${uid})`}
            stroke="rgba(56,189,248,0.45)"
            strokeWidth="1.2"
          />
          <circle cx="80" cy="80" r="3.8" fill="#090d16" />
        </svg>
      </div>
    </div>
  );
}

// Export backward compatible alias
export const SpeedCluster = CarInstrumentCluster;

/* -------------------------------------------------------------------------- */
/*                       COCKPIT GPS MINIMAP & RADAR                          */
/* -------------------------------------------------------------------------- */

interface MiniMapProps {
  posX: number;
  posZ: number;
  yawRad: number;
  npcDots?: RaceNpcDot[];
  compact?: boolean;
}

export function MiniMapRadar({
  posX,
  posZ,
  yawRad,
  npcDots = [],
  compact = false,
}: MiniMapProps) {
  const mapData = useMemo(() => getMiniMapData(), []);
  const carSvgX = posX;
  const carSvgY = -posZ;
  const carRotDeg = -(yawRad * 180) / Math.PI;

  return (
    <div
      className={`pointer-events-none select-none bg-[#0f1218]/80 backdrop-blur-sm border border-white/15 shadow-[0_10px_24px_rgba(0,0,0,0.65)] flex flex-col justify-between ${
        compact ? 'w-24 h-28 rounded-xl p-1.5' : 'w-28 h-36 sm:w-32 sm:h-40 rounded-2xl p-2'
      }`}
    >
      <div
        className={`flex items-center justify-between font-mono font-bold text-zinc-400 px-0.5 ${
          compact ? 'text-[8px]' : 'text-[9px]'
        }`}
      >
        <span className="flex items-center gap-1 text-emerald-400">
          <Radio className={compact ? 'w-2.5 h-2.5 animate-pulse' : 'w-3 h-3 animate-pulse'} />
          {compact ? 'GPS' : 'GPS CIRCUITO'}
        </span>
        <span>3.7K</span>
      </div>

      <svg viewBox={mapData.viewBox} className="w-full h-full overflow-visible">
        {/* Coastal Bay Water Silhouette */}
        <path d={mapData.bayPath} fill="#13334c" opacity="0.85" />
        {/* Road Outer Asphalt */}
        <path
          d={mapData.svgPath}
          fill="none"
          stroke="#272c38"
          strokeWidth="44"
          strokeLinejoin="round"
        />
        {/* Track Racing Line */}
        <path
          d={mapData.svgPath}
          fill="none"
          stroke="#55617a"
          strokeWidth="20"
          strokeLinejoin="round"
        />
        {/* Start / Finish Line */}
        <rect x="-34" y="-28" width="42" height="56" rx="6" fill="#2e3442" />
        <line x1="-18" y1="0" x2="18" y2="0" stroke="#ef4444" strokeWidth="9" />

        {/* Rival Racers Dots */}
        {npcDots.map((npc) => (
          <circle
            key={npc.id}
            cx={npc.posX.toFixed(1)}
            cy={(-npc.posZ).toFixed(1)}
            r="20"
            fill={npc.colorHex}
            stroke="#0f172a"
            strokeWidth="5"
          />
        ))}

        {/* Player Challenger Live Triangle */}
        <g transform={`translate(${carSvgX.toFixed(1)}, ${carSvgY.toFixed(1)}) rotate(${carRotDeg.toFixed(1)})`}>
          <polygon points="0,-38 25,28 0,14 -25,28" fill="#ef4444" stroke="#ffffff" strokeWidth="4.8" />
        </g>
      </svg>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*                               RACE HUD STRIP                               */
/* -------------------------------------------------------------------------- */

export function formatRaceTime(ms: number): string {
  const safe = Math.max(0, ms);
  const totalSec = Math.floor(safe / 1000);
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  const tenths = Math.floor((safe % 1000) / 100);
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${tenths}`;
}

interface RaceHudStripProps {
  lap: number;
  totalLaps: number;
  position: number;
  totalRacers: number;
  lapTimeMs: number;
  compact?: boolean;
}

export function RaceHudStrip({
  lap,
  totalLaps,
  position,
  totalRacers,
  lapTimeMs,
  compact = false,
}: RaceHudStripProps) {
  return (
    <div
      className={`pointer-events-none select-none bg-[#0f1218]/80 backdrop-blur-sm border border-white/15 shadow-[0_10px_24px_rgba(0,0,0,0.65)] flex items-center whitespace-nowrap shrink-0 ${
        compact ? 'rounded-xl px-2.5 py-1 gap-2' : 'rounded-2xl px-3.5 py-1.5 gap-3'
      }`}
    >
      <div className="flex items-baseline gap-0.5 whitespace-nowrap">
        <span
          className={`font-display font-black ${compact ? 'text-sm sm:text-base' : 'text-lg sm:text-xl'} ${
            position === 1 ? 'text-amber-400' : 'text-white'
          }`}
        >
          {position}º
        </span>
        <span className="text-[10px] font-medium text-zinc-400 whitespace-nowrap">/ {totalRacers}</span>
      </div>

      <div className="h-4 w-px bg-white/12 shrink-0" />

      <div className="flex items-baseline gap-1 whitespace-nowrap">
        <span className="text-[9px] font-bold tracking-wider text-zinc-400">VOLTA</span>
        <span className={`font-display font-bold text-white ${compact ? 'text-sm' : 'text-base sm:text-lg'}`}>
          {lap}/{totalLaps}
        </span>
      </div>

      <div className="hidden min-[520px]:block h-4 w-px bg-white/12 shrink-0" />

      <div className="hidden min-[520px]:flex items-baseline gap-1 whitespace-nowrap">
        <span className="text-[9px] font-bold tracking-wider text-zinc-400">TEMPO</span>
        <span className={`font-mono font-semibold text-zinc-200 ${compact ? 'text-xs' : 'text-sm'}`}>
          {formatRaceTime(lapTimeMs)}
        </span>
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*                            RACE FINISH OVERLAY                             */
/* -------------------------------------------------------------------------- */

interface RaceFinishOverlayProps {
  isVictory: boolean;
  position: number;
  totalRaceMs: number;
  bestLapMs: number | null;
  standings: RaceStandingEntry[];
  onRestart: () => void;
  onContinue: () => void;
}

export function RaceFinishOverlay({
  isVictory,
  position,
  totalRaceMs,
  bestLapMs,
  standings,
  onRestart,
  onContinue,
}: RaceFinishOverlayProps) {
  return (
    <div className="fixed inset-0 z-30 flex items-center justify-center bg-[#090b12]/85 p-4">
      <div className="w-full max-w-md rounded-2xl border border-white/20 bg-[#121622] p-6 shadow-[0_24px_60px_rgba(0,0,0,0.9)]">
        <div className="flex items-center gap-3">
          <div
            className={`w-12 h-12 rounded-xl flex items-center justify-center ${
              isVictory
                ? 'bg-amber-500/20 text-amber-400 border border-amber-400/40'
                : 'bg-red-500/15 text-red-400 border border-red-400/30'
            }`}
          >
            {isVictory ? <Trophy className="w-6 h-6" /> : <Flag className="w-6 h-6" />}
          </div>
          <div>
            <h2 className="font-display text-2xl font-bold tracking-tight text-white">
              {isVictory ? 'VITÓRIA!' : `FIM DE CORRIDA · ${position}º LUGAR`}
            </h2>
            <p className="text-xs text-zinc-400">
              {isVictory
                ? 'Você venceu a corrida de 3 voltas no Challenger R/T 426!'
                : 'Bandeira quadriculada! Tente novamente para alcançar a liderança.'}
            </p>
          </div>
        </div>

        <div className="mt-4 grid grid-cols-2 gap-3">
          <div className="rounded-xl bg-[#181d2c] border border-white/10 px-3.5 py-2.5">
            <div className="text-[10px] font-semibold tracking-wider text-zinc-400">TEMPO TOTAL</div>
            <div className="mt-0.5 font-mono text-lg font-bold text-white">
              {formatRaceTime(totalRaceMs)}
            </div>
          </div>
          <div className="rounded-xl bg-[#181d2c] border border-white/10 px-3.5 py-2.5">
            <div className="text-[10px] font-semibold tracking-wider text-zinc-400">MELHOR VOLTA</div>
            <div className="mt-0.5 font-mono text-lg font-bold text-amber-300">
              {bestLapMs ? formatRaceTime(bestLapMs) : '--:--.-'}
            </div>
          </div>
        </div>

        <div className="mt-4 rounded-xl bg-[#181d2c] border border-white/10 divide-y divide-white/8">
          {standings.map((entry) => (
            <div
              key={entry.name}
              className={`flex items-center justify-between px-3.5 py-2 text-xs ${
                entry.isPlayer ? 'bg-red-500/10 font-semibold text-white' : 'text-zinc-300'
              }`}
            >
              <div className="flex items-center gap-2.5">
                <span className="font-mono w-5 text-zinc-400">{entry.position}º</span>
                <span
                  className="w-2.5 h-2.5 rounded-full"
                  style={{ backgroundColor: entry.colorHex }}
                />
                <span>{entry.name}</span>
              </div>
              {entry.isPlayer && (
                <span className="text-[10px] font-bold tracking-wider text-red-400">VOCÊ</span>
              )}
            </div>
          ))}
        </div>

        <div className="mt-5 flex items-center gap-2.5">
          <button
            type="button"
            onClick={onRestart}
            className="flex-1 flex items-center justify-center gap-2 rounded-xl bg-red-600 hover:bg-red-500 text-white font-display font-semibold text-sm py-2.5 transition-colors cursor-pointer"
          >
            <RotateCcw className="w-4 h-4" />
            <span>Correr Novamente</span>
          </button>
          <button
            type="button"
            onClick={onContinue}
            className="px-4 py-2.5 rounded-xl bg-white/10 hover:bg-white/15 text-zinc-200 text-sm font-medium transition-colors cursor-pointer"
          >
            Continuar
          </button>
        </div>
      </div>
    </div>
  );
}

import React, { useEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, ArrowUp, Check, Move, OctagonAlert, RotateCcw, X } from 'lucide-react';
import {
  ControlLayout,
  ControlPos,
  DEFAULT_CONTROL_LAYOUT,
  DriveControlStyle,
} from '../shared/types.ts';

interface ControlLayoutEditorProps {
  layout: ControlLayout;
  scale: number;
  driveControl?: DriveControlStyle;
  onChangeScale: (nextScale: number) => void;
  onSave: (nextLayout: ControlLayout) => void;
  onClose: () => void;
}

type DragTarget = 'joystick' | 'grab' | 'jump';

export function getResponsiveControlScale(
  baseScale: number,
  vw: number,
  vh: number,
): number {
  const minDim = Math.min(vw, vh);
  const factor =
    vw < 380 || minDim < 380
      ? 0.78
      : vw < 460 || minDim < 440
        ? 0.86
        : vh <= 580
          ? 0.9
          : 1.0;
  return Math.max(0.65, Math.min(1.6, baseScale * factor));
}

export function clampControlPos(
  pos: ControlPos,
  halfPx: number,
  vw: number,
  vh: number,
): ControlPos {
  const safeW = Math.max(1, vw);
  const safeH = Math.max(1, vh);
  const minX = Math.min(0.45, (halfPx + 10) / safeW);
  const maxX = Math.max(0.55, 1 - (halfPx + 10) / safeW);
  const minY = Math.min(0.45, (halfPx + 58) / safeH);
  const maxY = Math.max(0.55, 1 - (halfPx + 12) / safeH);

  return {
    x: Math.min(maxX, Math.max(minX, pos.x)),
    y: Math.min(maxY, Math.max(minY, pos.y)),
  };
}

export const ControlLayoutEditor: React.FC<ControlLayoutEditorProps> = ({
  layout,
  scale,
  driveControl = 'joystick',
  onChangeScale,
  onSave,
  onClose,
}) => {
  const stageRef = useRef<HTMLDivElement>(null);
  const [draft, setDraft] = useState<ControlLayout>(layout);
  const [dragging, setDragging] = useState<DragTarget | null>(null);
  const [viewport, setViewport] = useState(() => ({
    w: typeof window !== 'undefined' ? window.innerWidth : 800,
    h: typeof window !== 'undefined' ? window.innerHeight : 450,
  }));

  useEffect(() => {
    const onResize = () => {
      setViewport({ w: window.innerWidth, h: window.innerHeight });
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const effScale = getResponsiveControlScale(scale, viewport.w, viewport.h);
  const joyRadius = Math.round(52 * effScale);
  const grabRadius = Math.round(32 * effScale);
  const jumpRadius = Math.round(42 * effScale);

  const clampedJoy = clampControlPos(draft.joystick, joyRadius, viewport.w, viewport.h);
  const clampedGrab = clampControlPos(draft.grab, grabRadius, viewport.w, viewport.h);
  const clampedJump = clampControlPos(draft.jump, jumpRadius, viewport.w, viewport.h);

  const startDrag = (target: DragTarget, e: React.PointerEvent<HTMLElement>) => {
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    setDragging(target);
  };

  const moveDrag = (target: DragTarget, halfPx: number, e: React.PointerEvent<HTMLElement>) => {
    if (dragging !== target) return;
    e.stopPropagation();
    const rect = stageRef.current?.getBoundingClientRect();
    const w = rect?.width || viewport.w;
    const h = rect?.height || viewport.h;
    const left = rect?.left || 0;
    const top = rect?.top || 0;
    const nx = (e.clientX - left) / Math.max(1, w);
    const ny = (e.clientY - top) / Math.max(1, h);
    const clamped = clampControlPos({ x: nx, y: ny }, halfPx, w, h);
    setDraft((prev) => ({ ...prev, [target]: clamped }));
  };

  const endDrag = () => {
    setDragging(null);
  };

  const resetDefaults = () => {
    setDraft(DEFAULT_CONTROL_LAYOUT);
    onChangeScale(1.0);
  };

  return (
    <div
      ref={stageRef}
      className="fixed inset-0 z-50 bg-[#07153D]/96 text-white select-none overflow-hidden touch-none"
      style={{
        backgroundImage:
          'linear-gradient(to right, rgba(56,189,248,0.14) 1px, transparent 1px), linear-gradient(to bottom, rgba(56,189,248,0.14) 1px, transparent 1px)',
        backgroundSize: '36px 36px',
      }}
    >
      {/* Top Toolbar */}
      <div className="absolute top-0 left-0 right-0 z-20 game-topbar px-3 sm:px-5 pt-safe pb-2 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <Move className="w-5 h-5 text-sky-300 shrink-0" />
          <span className="font-display text-sm sm:text-base font-extrabold uppercase text-stroke-sm truncate">
            Trascina i Comandi
          </span>
        </div>

        {/* Live Size Slider */}
        <div className="flex items-center gap-2 bg-[#06133A]/90 border-2 border-[#07153D] rounded-xl px-2.5 py-1">
          <span className="text-[11px] font-extrabold text-sky-100 whitespace-nowrap">
            Scala
          </span>
          <input
            type="range"
            min={0.75}
            max={1.6}
            step={0.05}
            value={scale}
            onChange={(e) => onChangeScale(Number(e.target.value))}
            className="w-20 min-[400px]:w-24 sm:w-32 accent-sky-400"
          />
          <span className="font-mono-num text-xs font-extrabold text-amber-300 w-10 text-right">
            {Math.round(scale * 100)}%
          </span>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={resetDefaults}
            className="game-btn game-btn-blue px-2.5 py-1.5 rounded-xl font-display text-xs font-extrabold text-stroke-sm flex items-center gap-1"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Ripristina</span>
          </button>

          <button
            type="button"
            onClick={onClose}
            className="game-btn game-btn-red w-9 h-9 rounded-xl flex items-center justify-center"
            aria-label="Annulla"
          >
            <X className="w-4 h-4 stroke-[3]" />
          </button>

          <button
            type="button"
            onClick={() =>
              onSave({
                joystick: clampedJoy,
                grab: clampedGrab,
                jump: clampedJump,
              })
            }
            className="game-btn game-btn-green px-3 py-1.5 rounded-xl font-display text-xs font-extrabold uppercase text-stroke-sm flex items-center gap-1"
          >
            <Check className="w-4 h-4 stroke-[3]" />
            <span>Salva</span>
          </button>
        </div>
      </div>

      {/* Subtle center guide */}
      <div className="pointer-events-none absolute inset-0 hidden min-[440px]:flex items-center justify-center p-6">
        <div className="game-badge-dark rounded-2xl px-4 py-2 text-center max-w-xs opacity-80">
          <p className="text-xs font-bold text-sky-100">
            Trascina Sterzo, Freno e Gas dove preferisci sullo schermo.
          </p>
        </div>
      </div>

      {/* Draggable Sterzo Preview */}
      <div
        onPointerDown={(e) => startDrag('joystick', e)}
        onPointerMove={(e) => moveDrag('joystick', joyRadius, e)}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        style={{
          left: `${clampedJoy.x * 100}%`,
          top: `${clampedJoy.y * 100}%`,
          transform: `translate(-50%, -50%) scale(${effScale})`,
        }}
        className={`absolute cursor-grab active:cursor-grabbing touch-none ${
          dragging === 'joystick' ? 'ring-4 ring-sky-300 rounded-2xl' : ''
        }`}
      >
        {driveControl === 'arrows' ? (
          <div className="flex items-center gap-3">
            <div className="game-btn game-btn-blue w-16 h-16 rounded-2xl flex items-center justify-center">
              <ArrowLeft className="w-8 h-8 stroke-[3.2]" />
            </div>
            <div className="game-btn game-btn-blue w-16 h-16 rounded-2xl flex items-center justify-center">
              <ArrowRight className="w-8 h-8 stroke-[3.2]" />
            </div>
          </div>
        ) : (
          <div className="relative w-26 h-26 rounded-full bg-white/25 border-[2.5px] border-[#07153D] flex items-center justify-center shadow-[0_4px_0_#07153D]">
            <div className="w-11 h-11 rounded-full border-2 border-dashed border-[#07153D]/50" />
            <div className="absolute w-11 h-11 rounded-full bg-sky-400 border-[2.5px] border-[#07153D] shadow-[0_3px_0_#07153D]" />
          </div>
        )}
      </div>

      {/* Draggable Freno Preview */}
      <button
        type="button"
        onPointerDown={(e) => startDrag('grab', e)}
        onPointerMove={(e) => moveDrag('grab', grabRadius, e)}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        style={{
          left: `${clampedGrab.x * 100}%`,
          top: `${clampedGrab.y * 100}%`,
          transform: `translate(-50%, -50%) scale(${effScale})`,
        }}
        className={`absolute game-btn game-btn-red w-16 h-16 rounded-full font-display font-extrabold text-[10px] uppercase text-stroke-sm flex flex-col items-center justify-center gap-0.5 cursor-grab active:cursor-grabbing touch-none ${
          dragging === 'grab' ? 'ring-4 ring-amber-300' : ''
        }`}
      >
        <OctagonAlert className="w-5 h-5 stroke-[2.8]" />
        <span>Freno</span>
      </button>

      {/* Draggable Gas Preview */}
      <button
        type="button"
        onPointerDown={(e) => startDrag('jump', e)}
        onPointerMove={(e) => moveDrag('jump', jumpRadius, e)}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        style={{
          left: `${clampedJump.x * 100}%`,
          top: `${clampedJump.y * 100}%`,
          transform: `translate(-50%, -50%) scale(${effScale})`,
        }}
        className={`absolute game-btn game-btn-green w-21 h-21 rounded-full font-display font-extrabold text-stroke-sm flex flex-col items-center justify-center cursor-grab active:cursor-grabbing touch-none ${
          dragging === 'jump' ? 'ring-4 ring-white' : ''
        }`}
      >
        <ArrowUp className="w-7 h-7 stroke-[3.2]" />
        <span className="text-xs tracking-wide leading-none uppercase">Gas</span>
      </button>
    </div>
  );
};

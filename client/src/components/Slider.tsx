/**
 * Slider.tsx — horizontal touch slider with its label and value above the track.
 *
 * A finger can start a page scroll on top of it without changing the value:
 * touches only count once they move sideways or lift as a tap.
 * Keyboard: arrows ±1 step, PageUp/PageDown ±10%, Home/End.
 */
import React, { useRef } from 'react';
import { T } from '../theme.js';
import { useCoarsePointer } from '../useViewport.js';

interface Props {
  label: string;
  value: number;
  min?: number;
  max: number;
  /** Text shown for the value, e.g. "50%" */
  display?: string;
  /** >1 gives the low end more room (speeds) */
  curve?: number;
  /** CSS background for the track, replacing the plain fill */
  track?: string;
  /** Tall rounded track with the label and value inside it */
  pill?: boolean;
  onChange: (value: number) => void;
}

export default function Slider({ label, value, min = 0, max, display, curve = 1, track, pill, onChange }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const start = useRef<{ x: number; live: boolean } | null>(null);
  const last = useRef(value);
  last.current = value;
  const coarse = useCoarsePointer();

  const emit = (v: number) => {
    const next = Math.max(min, Math.min(max, Math.round(v)));
    if (next === last.current) return;
    last.current = next;
    onChange(next);
  };
  const setFrom = (clientX: number) => {
    const r = ref.current!.getBoundingClientRect();
    const f = Math.max(0, Math.min(1, (clientX - r.left) / r.width));
    emit(min + Math.pow(f, curve) * (max - min));
  };

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    const live = e.pointerType !== 'touch';
    start.current = { x: e.clientX, live };
    e.currentTarget.setPointerCapture(e.pointerId);
    if (live) setFrom(e.clientX);
  };
  const onPointerMove = (e: React.PointerEvent) => {
    const s = start.current;
    if (!s) return;
    if (!s.live && Math.abs(e.clientX - s.x) > 6) s.live = true;
    if (s.live) setFrom(e.clientX);
  };
  const onPointerUp = (e: React.PointerEvent) => {
    if (start.current) setFrom(e.clientX);
    start.current = null;
  };
  const onKeyDown = (e: React.KeyboardEvent) => {
    const page = Math.max(1, Math.round((max - min) / 10));
    const step = { ArrowUp: 1, ArrowRight: 1, ArrowDown: -1, ArrowLeft: -1, PageUp: page, PageDown: -page }[e.key];
    if (step !== undefined) emit(value + step);
    else if (e.key === 'Home') emit(min);
    else if (e.key === 'End') emit(max);
    else return;
    e.preventDefault();
  };

  const pct = Math.pow(Math.max(0, Math.min(1, (value - min) / (max - min))), 1 / curve) * 100;
  const text = display ?? String(value);
  return (
    <div style={{ minWidth: 0 }}>
      {!pill && <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, marginBottom: 5, fontSize: 14 }}>
        <span style={{ color: T.textSub }}>{label}</span>
        <span style={{ color: T.text, fontFamily: T.font }}>{text}</span>
      </div>}
      <div
        ref={ref}
        role="slider"
        tabIndex={0}
        aria-label={label}
        aria-valuemin={min}
        aria-valuemax={max}
        aria-valuenow={value}
        aria-valuetext={text}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={() => { start.current = null; }}
        onKeyDown={onKeyDown}
        style={{
          position: 'relative', height: coarse ? 40 : 28, borderRadius: T.radiusSm, overflow: 'hidden',
          background: track ?? T.surface3, border: `1px solid ${T.border2}`,
          ...(pill ? { height: 52, borderRadius: 26, background: T.surface2, border: 0 } : {}),
          cursor: 'ew-resize', touchAction: 'pan-y', userSelect: 'none',
        }}
      >
        {!track && (
          <div style={{ position: 'absolute', inset: 0, right: 'auto', width: `${pct}%`, background: T.border2 }} />
        )}
        {pill ? (
          <div style={{ position: 'absolute', inset: 0, padding: '0 20px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: 16, fontWeight: 600 }}>
            <span>{label}</span><span>{text}</span>
          </div>
        ) : <div style={{
          position: 'absolute', top: 3, bottom: 3, left: `clamp(2px, calc(${pct}% - 2px), calc(100% - 6px))`,
          width: 4, borderRadius: 2, background: '#fff', boxShadow: '0 0 0 1px rgba(0,0,0,0.5)',
        }} />}
      </div>
    </div>
  );
}

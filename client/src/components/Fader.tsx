/**
 * Fader.tsx — vertical touch fader.
 *
 * Press anywhere on the track to jump there, then drag; the whole track is
 * the hit target, so it works with a fingertip on a phone and with a mouse.
 * Keyboard: arrows ±1, PageUp/PageDown ±10%, Home/End.
 */
import React, { useCallback, useRef } from 'react';
import { T } from '../theme.js';

interface Props {
  value: number;      // 0–max
  max?: number;       // default 255
  onChange: (value: number) => void;
  color?: string;
  width?: number | string;
  label?: string;     // accessible name
  /** Big fader: the value sits in a badge at the top instead of a thumb line */
  badge?: string;
}

export default function Fader({ value, max = 255, onChange, color = T.accent, width = 28, label, badge }: Props) {
  const trackRef = useRef<HTMLDivElement>(null);
  const last = useRef(value);
  last.current = value;

  const setFromPointer = useCallback((clientY: number) => {
    const el = trackRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const frac = 1 - (clientY - r.top) / r.height;
    const v = Math.round(Math.max(0, Math.min(1, frac)) * max);
    if (v !== last.current) {
      last.current = v;
      onChange(v);
    }
  }, [max, onChange]);

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    e.currentTarget.focus();
    setFromPointer(e.clientY);
  };
  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.currentTarget.hasPointerCapture(e.pointerId)) setFromPointer(e.clientY);
  };
  const onKeyDown = (e: React.KeyboardEvent) => {
    const step = { ArrowUp: 1, ArrowRight: 1, ArrowDown: -1, ArrowLeft: -1, PageUp: Math.round(max / 10), PageDown: -Math.round(max / 10) }[e.key];
    let v: number | undefined;
    if (step !== undefined) v = value + step;
    if (e.key === 'Home') v = 0;
    if (e.key === 'End') v = max;
    if (v === undefined) return;
    e.preventDefault();
    onChange(Math.max(0, Math.min(max, v)));
  };

  const pct = (value / max) * 100;
  return (
    <div
      ref={trackRef}
      role="slider"
      tabIndex={0}
      aria-label={label}
      aria-orientation="vertical"
      aria-valuemin={0}
      aria-valuemax={max}
      aria-valuenow={value}
      aria-valuetext={badge}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onKeyDown={onKeyDown}
      style={{
        position: 'relative',
        width,
        flex: 1,
        minHeight: 80,
        borderRadius: badge ? 18 : T.radiusSm,
        background: T.surface3,
        border: badge ? 0 : `1px solid ${T.border2}`,
        overflow: 'hidden',
        cursor: 'ns-resize',
        touchAction: 'none',
        userSelect: 'none',
        outlineOffset: 2,
      }}
    >
      <div
        style={{
          position: 'absolute', left: 0, right: 0, bottom: 0,
          height: `${pct}%`,
          background: color, opacity: badge ? 1 : 0.85,
        }}
      />
      {badge ? (
        <div style={{
          position: 'absolute', left: 8, right: 8, top: 8, height: 36, borderRadius: 11, background: T.surface,
          display: 'grid', placeItems: 'center', fontFamily: T.font, fontSize: 18, fontWeight: 700, color: T.text,
        }}>{badge}</div>
      ) : <div
        style={{
          position: 'absolute', left: 3, right: 3,
          bottom: `calc(${pct}% - 2px)`,
          height: 4, borderRadius: 2,
          background: value > 0 ? '#fff' : T.muted,
          boxShadow: '0 1px 4px rgba(0,0,0,0.6)',
        }}
      />}
    </div>
  );
}

/**
 * AimPad.tsx — aims moving lights. Left to right is pan, top to bottom is tilt.
 *
 * Normally the light goes where you touch. With `fine` on, dragging nudges it
 * from where it is, ten times slower, so a fingertip can place a beam exactly.
 */
import React, { useRef } from 'react';
import css from './live.module.css';

const clamp = (v: number) => Math.max(0, Math.min(255, v));
const FINE = 0.1;

interface Props {
  pan: number;  // 0–255, may carry a fraction
  tilt: number;
  fine: boolean;
  onAim: (pan: number, tilt: number) => void;
  onNudge: (pan: number, tilt: number) => void;
}

export default function AimPad({ pan, tilt, fine, onAim, onNudge }: Props) {
  const last = useRef({ x: 0, y: 0 });

  const move = (e: React.PointerEvent<HTMLDivElement>, start: boolean) => {
    const r = e.currentTarget.getBoundingClientRect();
    if (!fine) onAim(clamp(((e.clientX - r.left) / r.width) * 255), clamp(((e.clientY - r.top) / r.height) * 255));
    else if (!start) onNudge(((e.clientX - last.current.x) / r.width) * 255 * FINE, ((e.clientY - last.current.y) / r.height) * 255 * FINE);
    last.current = { x: e.clientX, y: e.clientY };
  };
  const onKeyDown = (e: React.KeyboardEvent) => {
    const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    if (!step) return;
    e.preventDefault();
    const k = fine ? FINE : 2;
    onNudge(step[0] * k, step[1] * k);
  };
  const pct = (v: number) => `${((v / 255) * 100).toFixed(fine ? 1 : 0)}%`;

  return (
    <div
      className={`${css.pad} ${css.aim}`}
      role="slider"
      tabIndex={0}
      aria-label="Aim. Left and right pan, up and down tilt"
      aria-valuemin={0}
      aria-valuemax={255}
      aria-valuenow={Math.round(pan)}
      aria-valuetext={`Pan ${pct(pan)}, tilt ${pct(tilt)}`}
      onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); move(e, true); }}
      onPointerMove={(e) => { if (e.currentTarget.hasPointerCapture(e.pointerId)) move(e, false); }}
      onKeyDown={onKeyDown}
    >
      <span className={css.cursor} data-fine={fine || undefined} style={{ left: `${(pan / 255) * 100}%`, top: `${(tilt / 255) * 100}%` }} />
      <small>{pct(pan)}, {pct(tilt)}</small>
    </div>
  );
}

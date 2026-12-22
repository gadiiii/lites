/** Color field: left to right is hue, bottom (white) to top is strength. */
import React from 'react';
import css from './live.module.css';

const HUES = 'linear-gradient(90deg,#f00,#ff0 16.67%,#0f0 33.33%,#0ff 50%,#00f 66.67%,#f0f 83.33%,#f00)';
const clamp = (v: number) => Math.max(0, Math.min(1, v));

interface Props {
  hue: number;  // 0–360
  sat: number;  // 0–1
  color: string;
  onChange: (hue: number, sat: number) => void;
}

export default function ColorPad({ hue, sat, color, onChange }: Props) {
  const pick = (e: React.PointerEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    onChange(clamp((e.clientX - r.left) / r.width) * 359.9, 1 - clamp((e.clientY - r.top) / r.height));
  };
  const onKeyDown = (e: React.KeyboardEvent) => {
    const step = { ArrowLeft: [-3, 0], ArrowRight: [3, 0], ArrowUp: [0, 0.03], ArrowDown: [0, -0.03] }[e.key];
    if (!step) return;
    e.preventDefault();
    onChange((hue + step[0] + 360) % 360, clamp(sat + step[1]));
  };
  return (
    <div
      className={css.pad}
      style={{ background: `linear-gradient(transparent,#fff), ${HUES}` }}
      role="slider"
      tabIndex={0}
      aria-label="Color. Left and right change hue, up and down change strength"
      aria-valuemin={0}
      aria-valuemax={360}
      aria-valuenow={Math.round(hue)}
      aria-valuetext={`Hue ${Math.round(hue)}, strength ${Math.round(sat * 100)}%`}
      onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); pick(e); }}
      onPointerMove={(e) => { if (e.currentTarget.hasPointerCapture(e.pointerId)) pick(e); }}
      onKeyDown={onKeyDown}
    >
      <span className={css.cursor} style={{ left: `${(hue / 360) * 100}%`, top: `${(1 - sat) * 100}%`, background: color }} />
    </div>
  );
}

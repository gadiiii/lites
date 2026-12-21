/**
 * XYPad.tsx — 2D position control for moving-head pan/tilt.
 *
 * X → pan (0–255 left→right), Y → tilt (0 at top → 255 at bottom, matching
 * raw DMX orientation). Pointer-capture drag pattern shared with ColorWheel.
 */

import React, { useRef } from 'react';
import { T } from '../theme.js';

interface Props {
  pan: number;   // 0–255
  tilt: number;  // 0–255
  onChange: (pan: number, tilt: number) => void;
  size?: number; // px, square
}

const clamp255 = (v: number) => Math.max(0, Math.min(255, Math.round(v)));

export default function XYPad({ pan, tilt, onChange, size = 150 }: Props) {
  const dragging = useRef(false);

  const applyPointer = (e: React.PointerEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const nextPan = clamp255(((e.clientX - rect.left) / rect.width) * 255);
    const nextTilt = clamp255(((e.clientY - rect.top) / rect.height) * 255);
    onChange(nextPan, nextTilt);
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6 }}>
      <div
        onPointerDown={(e) => {
          dragging.current = true;
          e.currentTarget.setPointerCapture(e.pointerId);
          applyPointer(e);
        }}
        onPointerMove={(e) => { if (dragging.current) applyPointer(e); }}
        onPointerUp={() => { dragging.current = false; }}
        style={{
          position: 'relative',
          width: size,
          height: size,
          background: T.panel,
          border: `1px solid ${T.border2}`,
          borderRadius: T.radiusSm,
          cursor: 'crosshair',
          touchAction: 'none',
          flexShrink: 0,
        }}
      >
        {/* Crosshair grid */}
        <div style={{ position: 'absolute', left: '50%', top: 0, bottom: 0, width: 1, background: T.border, pointerEvents: 'none' }} />
        <div style={{ position: 'absolute', top: '50%', left: 0, right: 0, height: 1, background: T.border, pointerEvents: 'none' }} />

        {/* Position indicator */}
        <div
          style={{
            position: 'absolute',
            left: `${(pan / 255) * 100}%`,
            top: `${(tilt / 255) * 100}%`,
            width: 10,
            height: 10,
            borderRadius: '50%',
            background: T.accent,
            border: '2px solid #fff',
            transform: 'translate(-50%, -50%)',
            pointerEvents: 'none',
            boxShadow: `0 0 8px ${T.accent}`,
          }}
        />
      </div>

      <span style={{ fontFamily: T.mono, fontSize: 10, color: T.muted, letterSpacing: '0.06em', userSelect: 'none' }}>
        PAN {String(pan).padStart(3, '0')} · TILT {String(tilt).padStart(3, '0')}
      </span>
    </div>
  );
}

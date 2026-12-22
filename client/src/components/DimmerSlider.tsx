import React from 'react';
import { T } from '../theme.js';
import Fader from './Fader.js';
import { useCoarsePointer } from '../useViewport.js';

interface Props {
  value: number; // 0–255
  onChange: (value: number) => void;
  orientation?: 'vertical' | 'horizontal';
  /** Color for the thumb and value label. Defaults to T.accent. */
  color?: string;
  /** Show raw 0-255 DMX value instead of percentage */
  showRaw?: boolean;
  /** Track width in px */
  width?: number;
  /** Accessible name */
  label?: string;
}

export default function DimmerSlider({ value, onChange, orientation = 'vertical', color, showRaw = false, label, width }: Props) {
  const pct = Math.round((value / 255) * 100);
  const accent = color ?? T.accent;
  const displayValue = showRaw ? value : pct;
  const displayUnit = showRaw ? '' : '%';
  const coarse = useCoarsePointer();

  if (orientation === 'vertical') {
    return (
      <div
        style={{
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          gap: 8,
          height: '100%',
          padding: '4px 0',
        }}
      >
        <Fader value={value} onChange={onChange} color={accent} width={width ?? (coarse ? 40 : 28)} label={label} />

        <span style={{ fontFamily: T.font, fontSize: 16, fontWeight: 600, color: value > 0 ? T.text : T.dim, lineHeight: 1 }}>
          {displayValue}{displayUnit}
        </span>
      </div>
    );
  }

  // Horizontal fallback
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between' }}>
        <span style={{ fontFamily: T.font, fontSize: 12, color: T.dim, }}>Dimmer</span>
        <span style={{ fontFamily: T.font, fontSize: 12, color: T.muted }}>{value} <span style={{ color: T.dim }}>({pct}%)</span></span>
      </div>
      <input
        type="range"
        min={0}
        max={255}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        style={{ width: '100%', accentColor: accent, cursor: 'pointer' }}
      />
    </div>
  );
}

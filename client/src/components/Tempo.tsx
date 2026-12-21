/** Show tempo: a tap button that blinks on the beat, and the full tempo bar. */
import React, { useEffect, useMemo, useState } from 'react';
import { TEMPO_MAX, TEMPO_MIN } from '@lites/shared';
import { T } from '../theme.js';
import { Btn, Input } from '../ui.js';
import { useShowStore } from '../store/useShowStore.js';
import { useCoarsePointer } from '../useViewport.js';
import type { useWebSocket } from '../ws/useWebSocket.js';

type Ws = ReturnType<typeof useWebSocket>;

const fmt = (bpm: number) => String(Math.round(bpm * 10) / 10);

function BeatDot() {
  const tempo = useShowStore((s) => s.tempo);
  // Start the CSS animation part-way in, so it lands on the server's beat
  const anim = useMemo(() => {
    const period = 60000 / tempo.bpm;
    const into = (tempo.beat % 1) * period + (performance.now() - tempo.at);
    return { period, delay: -(into % period) };
  }, [tempo]);
  return (
    <span
      key={tempo.at}
      aria-hidden
      className="lites-beat"
      style={{
        width: 9, height: 9, borderRadius: '50%', background: T.accent, flexShrink: 0,
        animationDuration: `${anim.period}ms`, animationDelay: `${anim.delay}ms`,
      }}
    />
  );
}

/** Taps are sent on press, not release: release timing is sloppy. */
export function TapButton({ ws, large, showBpm }: { ws: Ws; large?: boolean; showBpm?: boolean }) {
  const bpm = useShowStore((s) => s.tempo.bpm);
  const coarse = useCoarsePointer();
  const tap = () => ws.send({ type: 'tapTempo' });
  return (
    <button
      className="lites-tap"
      onPointerDown={(e) => { if (e.button === 0) tap(); }}
      onClick={(e) => { if (e.detail === 0) tap(); /* keyboard */ }}
      title="Tap along with the music to set the tempo"
      aria-label={`Tap tempo, now ${fmt(bpm)} BPM`}
      style={{
        display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 8, flexShrink: 0,
        minHeight: large ? 48 : coarse ? 36 : 26, minWidth: large ? 110 : undefined, padding: large ? '0 20px' : '0 10px',
        border: `1px solid ${large ? T.accent : T.border2}`, borderRadius: large ? T.radius : T.radiusSm,
        background: large ? T.accentDim : 'transparent', color: large ? T.text : T.muted,
        fontFamily: T.mono, fontSize: large ? 14 : 11, fontWeight: 600, letterSpacing: '0.08em',
        cursor: 'pointer', touchAction: 'manipulation', userSelect: 'none',
      }}
    >
      <BeatDot />
      TAP
      {showBpm && <span style={{ color: T.text }}>{fmt(bpm)}</span>}
    </button>
  );
}

export function TempoBar({ ws }: { ws: Ws }) {
  const bpm = useShowStore((s) => s.tempo.bpm);
  const [text, setText] = useState(fmt(bpm));
  const [editing, setEditing] = useState(false);
  useEffect(() => { if (!editing) setText(fmt(bpm)); }, [bpm, editing]);

  const commit = () => {
    setEditing(false);
    const v = parseFloat(text);
    if (Number.isFinite(v)) ws.send({ type: 'setTempo', bpm: Math.max(TEMPO_MIN, Math.min(TEMPO_MAX, v)) });
    setText(fmt(bpm));
  };
  const nudge = (delta: number) => ws.send({ type: 'adjustTempo', delta });
  const step: React.CSSProperties = { width: 44, height: 44, fontSize: 18, padding: 0, color: T.text };

  return (
    <div style={{
      display: 'flex', alignItems: 'center', gap: 8, padding: '8px 12px', flexShrink: 0,
      background: T.surface, borderBottom: `1px solid ${T.border}`,
    }}>
      <Btn onClick={() => nudge(-1)} aria-label="Slower by 1 BPM" style={step}>−</Btn>
      <label style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 1 }}>
        <Input
          inputMode="decimal"
          aria-label="Tempo in BPM"
          value={text}
          onFocus={(e) => { setEditing(true); e.target.select(); }}
          onChange={(e) => setText(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }}
          style={{ width: 78, textAlign: 'center', fontFamily: T.mono, fontSize: 18, fontWeight: 600, padding: '2px 4px' }}
        />
        <span style={{ fontSize: 11, color: T.muted }}>BPM</span>
      </label>
      <Btn onClick={() => nudge(1)} aria-label="Faster by 1 BPM" style={step}>+</Btn>
      <div style={{ marginLeft: 'auto' }}><TapButton ws={ws} large /></div>
    </div>
  );
}

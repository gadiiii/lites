/** Settings for one effect. Used both when adding it and while it runs. */
import React from 'react';
import type { EffectOptions, SpreadMode } from '@lites/shared';
import { T } from '../theme.js';
import Slider from './Slider.js';
import { useShowStore } from '../store/useShowStore.js';
import { useCoarsePointer } from '../useViewport.js';
import type { EffectTemplate, FixtureDef, Profile } from '../types.js';

// ── What can this fixture do? ─────────────────────────────────────────────────

export function supportsEffect(tmpl: EffectTemplate, fixture: FixtureDef, profiles: Record<string, Profile>): boolean {
  const params: Record<string, unknown> = profiles[fixture.profileId]?.params ?? {};
  switch (tmpl.kind ?? 'param') {
    case 'hue': return 'red' in params && 'green' in params && 'blue' in params;
    case 'move': return (tmpl.shape !== 'tilt' && 'pan' in params) || (tmpl.shape !== 'pan' && 'tilt' in params);
    default: return tmpl.param in params;
  }
}

// ── Small parts ───────────────────────────────────────────────────────────────

export function Chip({ on, children, ...rest }: { on: boolean } & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  const coarse = useCoarsePointer();
  return (
    <button
      aria-pressed={on}
      {...rest}
      style={{
        minHeight: coarse ? 40 : 28, padding: '0 12px', borderRadius: T.radiusSm,
        border: `1px solid ${on ? T.select : T.border2}`, background: on ? T.selectDim : 'transparent',
        color: on ? T.text : T.textSub, fontFamily: T.font, fontSize: 14, fontWeight: 500, cursor: 'pointer',
      }}
    >
      {children}
    </button>
  );
}

function Group({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div role="group" aria-label={title} style={{ display: 'flex', flexDirection: 'column', gap: 10, minWidth: 0 }}>
      <div style={{ fontSize: 14, fontWeight: 600, color: T.text }}>{title}</div>
      {children}
    </div>
  );
}

const Row = ({ children }: { children: React.ReactNode }) => (
  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>{children}</div>
);

// ── Fixtures ──────────────────────────────────────────────────────────────────

export function FixturePicker({ template, selected, onChange }: {
  template: EffectTemplate; selected: string[]; onChange: (ids: string[]) => void;
}) {
  const fixtures = useShowStore((s) => s.fixtures);
  const profiles = useShowStore((s) => s.profiles);
  const groups = useShowStore((s) => s.groups);
  const usable = Object.values(fixtures).filter((f) => supportsEffect(template, f, profiles));
  const usableIds = new Set(usable.map((f) => f.id));
  const hidden = Object.keys(fixtures).length - usable.length;
  const same = (ids: string[]) => ids.length === selected.length && ids.every((id) => selected.includes(id));
  const needs = template.kind === 'hue' ? 'red, green and blue' : template.kind === 'move' ? 'pan or tilt' : template.param;

  if (usable.length === 0) {
    return <Group title="Fixtures"><div style={{ fontSize: 14, color: T.muted }}>No fixture in this show has {needs}.</div></Group>;
  }
  const groupChips = Object.values(groups)
    .map((g) => ({ g, ids: g.fixtureIds.filter((id) => usableIds.has(id)) }))
    .filter(({ ids }) => ids.length > 0);
  return (
    <Group title="Fixtures">
      <Row>
        <Chip on={same([...usableIds])} onClick={() => onChange([...usableIds])}>All</Chip>
        {groupChips.map(({ g, ids }) => <Chip key={g.id} on={same(ids)} onClick={() => onChange(ids)}>{g.name}</Chip>)}
      </Row>
      <Row>
        {usable.map((f) => {
          const on = selected.includes(f.id);
          return (
            <Chip key={f.id} on={on} onClick={() => onChange(on ? selected.filter((id) => id !== f.id) : [...selected, f.id])}>
              {f.name}
            </Chip>
          );
        })}
      </Row>
      {hidden > 0 && <div style={{ fontSize: 13, color: T.muted }}>{hidden} not shown: no {needs}.</div>}
    </Group>
  );
}

// ── Options ───────────────────────────────────────────────────────────────────

export const BEATS: { mult: number; label: string }[] = [
  { mult: 1 / 8, label: '8 beats' }, { mult: 1 / 4, label: '4 beats' }, { mult: 1 / 2, label: '2 beats' },
  { mult: 1, label: '1 beat' }, { mult: 2, label: '½ beat' }, { mult: 4, label: '¼ beat' },
];

const SPREADS: { id: SpreadMode; label: string }[] = [
  { id: 'left-right', label: 'Left to right' }, { id: 'right-left', label: 'Right to left' },
  { id: 'center-out', label: 'Center out' }, { id: 'random', label: 'Random' }, { id: 'order', label: 'Patch order' },
];

const RAINBOW = 'linear-gradient(to right, #f00, #ff0 16.7%, #0f0 33.3%, #0ff 50%, #00f 66.7%, #f0f 83.3%, #f00)';

/** The colors an effect passes through; mirrors mixHue in the server engine. */
export function hueSweep(from: number, to: number, saturation: number): string {
  let d = to - from;
  if (Math.abs(d) < 360) d = d > 180 ? d - 360 : d < -180 ? d + 360 : d;
  const light = 100 - saturation / 2;
  const stops = Array.from({ length: 13 }, (_, i) => `hsl(${(((from + (d * i) / 12) % 360) + 360) % 360} 100% ${light}%)`);
  return `linear-gradient(to right, ${stops.join(', ')})`;
}

const pct = (v: number) => `${Math.round((v / 255) * 100)}%`;

export function EffectControls({ template: t, options: o, onChange }: {
  template: EffectTemplate; options: EffectOptions; onChange: (changes: EffectOptions) => void;
}) {
  const kind = t.kind ?? 'param';
  const sync = o.tempoSync ?? t.tempoSync ?? false;
  const mult = o.tempoMultiplier ?? t.tempoMultiplier ?? 1;
  const rate = o.rateBpm ?? t.rateBpm;
  const spread = o.phaseSpread ?? t.phaseSpread;
  const mode = o.spreadMode ?? t.spreadMode ?? 'order';
  const from = o.hueFrom ?? t.hueFrom ?? 0;
  const to = o.hueTo ?? t.hueTo ?? 360;
  const sat = o.saturation ?? t.saturation ?? 100;

  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(260px, 100%), 1fr))', gap: 22 }}>
      <Group title="Speed">
        <Row>
          <Chip on={!sync} onClick={() => onChange({ tempoSync: false })}>Own speed</Chip>
          <Chip on={sync} onClick={() => onChange({ tempoSync: true })}>Follow tempo</Chip>
        </Row>
        {sync ? (
          <>
            <div style={{ fontSize: 14, color: T.muted }}>One cycle every</div>
            <Row>{BEATS.map((b) => <Chip key={b.mult} on={mult === b.mult} onClick={() => onChange({ tempoMultiplier: b.mult })}>{b.label}</Chip>)}</Row>
          </>
        ) : (
          <Slider label="Cycles per minute" value={Math.round(rate)} min={1} max={600} curve={2} onChange={(rateBpm) => onChange({ rateBpm })} />
        )}
      </Group>

      {kind === 'hue' && (
        <Group title="Color">
          <div aria-hidden style={{ height: 12, borderRadius: T.radiusSm, background: hueSweep(from, to, sat) }} />
          <Slider label="From" value={Math.round(from)} max={360} display={`${Math.round(from)}°`} track={RAINBOW} onChange={(hueFrom) => onChange({ hueFrom })} />
          <Slider label="To" value={Math.round(to)} max={360} display={`${Math.round(to)}°`} track={RAINBOW} onChange={(hueTo) => onChange({ hueTo })} />
          <Slider label="Saturation" value={sat} max={100} display={`${sat}%`} onChange={(saturation) => onChange({ saturation })} />
        </Group>
      )}
      {kind === 'move' && (
        <Group title="Movement">
          <Slider label="Size" value={o.size ?? t.size ?? 25} max={100} display={`${o.size ?? t.size ?? 25}%`} onChange={(size) => onChange({ size })} />
          <div style={{ fontSize: 13, color: T.muted }}>Moves around where each fixture is aimed now.</div>
        </Group>
      )}
      {kind === 'param' && (
        <Group title="Level">
          <Slider label="Low" value={o.min ?? t.min} max={255} display={pct(o.min ?? t.min)} onChange={(min) => onChange({ min })} />
          <Slider label="High" value={o.max ?? t.max} max={255} display={pct(o.max ?? t.max)} onChange={(max) => onChange({ max })} />
        </Group>
      )}

      <Group title="Spread across fixtures">
        <Slider label="Delay between fixtures" value={Math.max(0, spread)} max={360} display={spread === 0 ? 'Together' : `${spread}°`} onChange={(phaseSpread) => onChange({ phaseSpread })} />
        {spread !== 0 && <Row>{SPREADS.map((s) => <Chip key={s.id} on={mode === s.id} onClick={() => onChange({ spreadMode: s.id })}>{s.label}</Chip>)}</Row>}
      </Group>
    </div>
  );
}

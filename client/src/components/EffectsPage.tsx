import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { EffectOptions } from '@lites/shared';
import { T } from '../theme.js';
import { Btn } from '../ui.js';
import { useShowStore } from '../store/useShowStore.js';
import { useCoarsePointer, useViewportClass } from '../useViewport.js';
import type { EffectTemplate, EffectInstance } from '../types.js';
import type { useWebSocket } from '../ws/useWebSocket.js';
import { BEATS, Chip, EffectControls, FixturePicker, hueSweep, supportsEffect } from './EffectControls.js';
import { TempoBar } from './Tempo.js';

type Ws = ReturnType<typeof useWebSocket>;
interface Props { ws: Ws; }

const CATEGORIES: { id: EffectTemplate['category']; label: string; color: string }[] = [
  { id: 'rgb',      label: 'Color',          color: '#4ade80' },
  { id: 'movement', label: 'Movement',       color: '#60a5fa' },
  { id: 'dimmer',   label: 'Dimmer',         color: '#d4d4d4' },
  { id: 'color',    label: 'Single channel', color: '#f97316' },
];
const categoryRank = new Map(CATEGORIES.map((c, i) => [c.id, i]));

const WAVEFORM_ICONS: Record<string, string> = {
  sine: '∿', square: '⊓', triangle: '⋀', sawtooth: '⟋', random: '⚡',
};
const SHAPE_ICONS: Record<string, string> = {
  circle: '○', figure8: '∞', pan: '↔', tilt: '↕', random: '⚡',
};

/** A look at the effect: its colors, its path, or its waveform. */
function EffectIcon({ template: t }: { template: EffectTemplate }) {
  if (t.kind === 'hue') {
    return <span aria-hidden style={{ width: 28, height: 14, borderRadius: 4, flexShrink: 0, background: hueSweep(t.hueFrom ?? 0, t.hueTo ?? 360, t.saturation ?? 100) }} />;
  }
  const color = CATEGORIES.find((c) => c.id === t.category)?.color;
  return <span aria-hidden style={{ width: 28, textAlign: 'center', fontSize: 16, flexShrink: 0, color }}>{t.kind === 'move' ? SHAPE_ICONS[t.shape ?? 'circle'] : WAVEFORM_ICONS[t.waveform]}</span>;
}

// ── Adding ────────────────────────────────────────────────────────────────────
function AddEffectPanel({ template, onAdd, onClose }: {
  template: EffectTemplate;
  onAdd: (fixtureIds: string[], options: EffectOptions) => void;
  onClose: () => void;
}) {
  // Start from what's selected on the stage, if this effect works on it
  const [ids, setIds] = useState<string[]>(() => {
    const { fixtures, profiles, selectedFixtureIds } = useShowStore.getState();
    const usable = Object.values(fixtures).filter((f) => supportsEffect(template, f, profiles)).map((f) => f.id);
    const picked = usable.filter((id) => selectedFixtureIds.includes(id));
    return picked.length ? picked : usable;
  });
  const [options, setOptions] = useState<EffectOptions>({});
  return (
    <section
      aria-label={`Add ${template.name}`}
      onKeyDown={(e) => { if (e.key === 'Escape') onClose(); }}
      style={{ background: T.surface, border: `1px solid ${T.accent}`, borderRadius: T.radius, padding: 16, marginBottom: 16, display: 'flex', flexDirection: 'column', gap: 22 }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
        <EffectIcon template={template} />
        <h3 style={{ margin: 0, fontWeight: 600, fontSize: 16, color: T.text }}>{template.name}</h3>
      </div>
      <FixturePicker template={template} selected={ids} onChange={setIds} />
      <EffectControls template={template} options={options} onChange={(c) => setOptions((o) => ({ ...o, ...c }))} />
      {/* Pinned, so starting never needs a scroll to the end of the settings */}
      <div style={{ display: 'flex', gap: 8, position: 'sticky', bottom: 0, margin: '0 -16px -16px', padding: '12px 16px', background: T.surface, borderTop: `1px solid ${T.border}`, borderRadius: `0 0 ${T.radius}px ${T.radius}px` }}>
        <Btn variant="primary" disabled={ids.length === 0} onClick={() => onAdd(ids, options)} style={{ minHeight: 44, padding: '0 20px', opacity: ids.length ? 1 : 0.4 }}>
          Start effect
        </Btn>
        <Btn onClick={onClose} style={{ minHeight: 44, padding: '0 16px' }}>Cancel</Btn>
      </div>
    </section>
  );
}

// ── Running effects ───────────────────────────────────────────────────────────
const SEND_EVERY_MS = 60;

/**
 * Local edits win until the server has caught up, so a slider being dragged
 * doesn't jump back to an older echoed value.
 */
function useLiveEdit(ws: Ws, instance: EffectInstance) {
  const [draft, setDraft] = useState<EffectOptions>({});
  const pending = useRef<EffectOptions>({});
  const sendTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const settleTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const id = instance.id;

  const flush = useRef(() => {});
  flush.current = () => {
    sendTimer.current = null;
    if (Object.keys(pending.current).length === 0) return;
    ws.send({ type: 'updateEffect', instanceId: id, changes: pending.current });
    pending.current = {};
  };
  useEffect(() => () => {
    if (sendTimer.current) clearTimeout(sendTimer.current);
    if (settleTimer.current) clearTimeout(settleTimer.current);
    flush.current(); // don't lose the last move of a drag
  }, []);

  const edit = (changes: EffectOptions) => {
    setDraft((d) => ({ ...d, ...changes }));
    pending.current = { ...pending.current, ...changes };
    sendTimer.current ??= setTimeout(() => flush.current(), SEND_EVERY_MS);
    if (settleTimer.current) clearTimeout(settleTimer.current);
    settleTimer.current = setTimeout(() => setDraft({}), 600);
  };
  return { options: { ...instance, ...draft } as EffectOptions, edit };
}

function EffectInstanceRow({ ws, instance, template, open, onOpen }: {
  ws: Ws; instance: EffectInstance; template: EffectTemplate | undefined; open: boolean; onOpen: () => void;
}) {
  const fixtures = useShowStore((s) => s.fixtures);
  const coarse = useCoarsePointer();
  const { options, edit } = useLiveEdit(ws, instance);
  const name = template?.name ?? instance.templateId;
  const { active } = instance;
  const names = instance.fixtureIds.map((id) => fixtures[id]?.name ?? 'deleted fixture');
  const speed = (options.tempoSync ?? template?.tempoSync)
    ? `Tempo, ${BEATS.find((b) => b.mult === (options.tempoMultiplier ?? template?.tempoMultiplier ?? 1))?.label ?? 'custom'}`
    : `${options.rateBpm ?? template?.rateBpm}/min`;
  const size = coarse ? 44 : 34;

  return (
    <li style={{ borderBottom: `1px solid ${T.border}`, background: open ? T.surface : undefined }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '6px 12px' }}>
        <button
          onClick={() => ws.send({ type: 'toggleEffect', instanceId: instance.id, active: !active })}
          aria-label={`${active ? 'Pause' : 'Start'} ${name}`}
          title={active ? 'Pause' : 'Start'}
          style={{
            width: size, height: size, borderRadius: '50%', flexShrink: 0, cursor: 'pointer', fontSize: 13,
            border: `2px solid ${active ? T.accent : T.border2}`, background: active ? T.accentDim : 'none', color: active ? '#fff' : T.muted,
          }}
        >
          {active ? '❚❚' : '▶'}
        </button>
        <button
          onClick={onOpen}
          aria-expanded={open}
          disabled={!template}
          style={{ flex: 1, minWidth: 0, minHeight: 44, display: 'flex', alignItems: 'center', gap: 10, background: 'none', border: 'none', padding: 0, textAlign: 'left', cursor: 'pointer', fontFamily: T.font }}
        >
          <span style={{ flex: 1, minWidth: 0 }}>
            <span style={{ display: 'block', fontSize: 14, fontWeight: 600, color: active ? T.text : T.muted }}>{name}</span>
            <span style={{ display: 'block', fontSize: 12, color: T.muted, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {active ? '' : 'Paused · '}{speed} · {names.length > 2 ? `${names.length} fixtures` : names.join(', ')}
            </span>
          </span>
          <span aria-hidden style={{ color: T.muted, fontSize: 12, transform: open ? 'rotate(90deg)' : undefined }}>▶</span>
        </button>
      </div>
      {open && template && (
        <div style={{ padding: '10px 14px 18px', display: 'flex', flexDirection: 'column', gap: 22 }}>
          <EffectControls template={template} options={options} onChange={edit} />
          <FixturePicker
            template={template}
            selected={instance.fixtureIds}
            onChange={(fixtureIds) => { if (fixtureIds.length) ws.send({ type: 'updateEffect', instanceId: instance.id, changes: { fixtureIds } }); }}
          />
        </div>
      )}
      {(open || !template) && (
        <div style={{ padding: '0 14px 14px' }}>
          <Btn variant="danger" onClick={() => ws.send({ type: 'removeEffect', instanceId: instance.id })} style={{ minHeight: size }}>Remove effect</Btn>
        </div>
      )}
    </li>
  );
}

// ── Template families ─────────────────────────────────────────────────────────
// "Breathe Slow/Medium/Fast" and "Fire (Red)/(Green)" are one look at different
// speeds or colours — show each family once, with its variants as choices.
const SPEED_ORDER = ['Slow', 'Med', 'Medium', '', 'Fast', 'Rapid'];
export function templateFamily(name: string): { family: string; variant: string } {
  const m = name.match(/^(.*?)\s*(?:\(([^)]+)\)|\b(Slow|Medium|Med|Fast|Rapid))$/);
  return m ? { family: m[1], variant: m[2] ?? m[3] } : { family: name, variant: '' };
}

interface Family { family: string; category: string; variants: { tmpl: EffectTemplate; label: string }[] }

function groupFamilies(templates: EffectTemplate[]): Family[] {
  const byKey = new Map<string, Family>();
  for (const t of templates) {
    const { family, variant } = templateFamily(t.name);
    const key = `${t.category}:${family}`;
    let f = byKey.get(key);
    if (!f) byKey.set(key, (f = { family, category: t.category, variants: [] }));
    f.variants.push({ tmpl: t, label: variant });
  }
  for (const f of byKey.values()) {
    if (f.variants.length > 1) for (const v of f.variants) v.label ||= 'Normal';
    f.variants.sort((a, b) => {
      const ia = SPEED_ORDER.indexOf(a.label === 'Normal' ? '' : a.label);
      const ib = SPEED_ORDER.indexOf(b.label === 'Normal' ? '' : b.label);
      return ia !== -1 && ib !== -1 ? ia - ib : a.label.localeCompare(b.label);
    });
  }
  return [...byKey.values()];
}

// ── Main EffectsPage ──────────────────────────────────────────────────────────
const SectionHead = ({ children }: { children: React.ReactNode }) => (
  <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 8, padding: '10px 12px', background: T.panel, borderBottom: `1px solid ${T.border}` }}>{children}</div>
);
const headText: React.CSSProperties = { margin: 0, fontSize: 14, fontWeight: 600, color: T.text };

export default function EffectsPage({ ws }: Props) {
  const templates = useShowStore((s) => s.effectTemplates);
  const instances = useShowStore((s) => s.effectInstances);
  const wide = useViewportClass() === 'wide';
  const coarse = useCoarsePointer();

  const [category, setCategory] = useState<EffectTemplate['category'] | 'all'>('all');
  const [query, setQuery] = useState('');
  const [adding, setAdding] = useState<EffectTemplate | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const runningRef = useRef<HTMLElement>(null);
  useEffect(() => {
    if (adding) panelRef.current?.scrollIntoView({ block: 'start', behavior: 'smooth' });
  }, [adding]);

  const byId = useMemo(() => new Map(templates.map((t) => [t.id, t])), [templates]);
  const families = useMemo(() => {
    const q = query.trim().toLowerCase();
    return groupFamilies(templates.filter((t) =>
      !t.legacy && (category === 'all' || t.category === category) &&
      (!q || t.name.toLowerCase().includes(q) || t.param.toLowerCase().includes(q))))
      .sort((a, b) => categoryRank.get(a.variants[0].tmpl.category)! - categoryRank.get(b.variants[0].tmpl.category)!);
  }, [templates, category, query]);

  const running = instances.filter((i) => i.active);

  const handleAdd = (template: EffectTemplate, fixtureIds: string[], options: EffectOptions) => {
    ws.send({ type: 'addEffect', templateId: template.id, fixtureIds, ...options });
    setAdding(null);
    runningRef.current?.scrollIntoView({ block: 'start', behavior: 'smooth' });
  };

  const runningList = (
    <section
      ref={runningRef}
      aria-label="Effects in this show"
      style={wide ? { width: 380, flexShrink: 0, overflowY: 'auto', borderRight: `1px solid ${T.border}` } : undefined}
    >
      <SectionHead>
        <h2 style={headText}>In this show</h2>
        <span style={{ fontSize: 12, color: T.muted }}>{instances.length > 0 && `${running.length} running`}</span>
        {running.length > 1 && (
          <Btn
            onClick={() => running.forEach((i) => ws.send({ type: 'toggleEffect', instanceId: i.id, active: false }))}
            style={{ marginLeft: 'auto', minHeight: coarse ? 40 : undefined }}
          >
            Pause all
          </Btn>
        )}
      </SectionHead>
      {instances.length === 0 ? (
        <div style={{ padding: 16, color: T.muted, fontSize: 13 }}>No effects yet. Pick one from the library to start it.</div>
      ) : (
        <ul style={{ listStyle: 'none', margin: 0, padding: 0 }}>
          {instances.map((inst) => (
            <EffectInstanceRow
              key={inst.id} ws={ws} instance={inst} template={byId.get(inst.templateId)}
              open={openId === inst.id} onOpen={() => setOpenId((o) => (o === inst.id ? null : inst.id))}
            />
          ))}
        </ul>
      )}
    </section>
  );

  const library = (
    <section aria-label="Effect library" style={wide ? { flex: 1, minWidth: 0, overflowY: 'auto' } : undefined}>
      <SectionHead>
        <h2 style={headText}>Library</h2>
        <input
          type="search" value={query} onChange={(e) => setQuery(e.target.value)}
          placeholder="Search effects…" aria-label="Search effects"
          style={{
            flex: '1 1 140px', minWidth: 0, maxWidth: wide ? 260 : undefined, minHeight: coarse ? 40 : 28,
            background: T.surface2, border: `1px solid ${T.border2}`, borderRadius: T.radiusSm,
            color: T.text, fontFamily: T.font, fontSize: 13, padding: '0 10px',
          }}
        />
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
          <Chip on={category === 'all'} onClick={() => setCategory('all')}>All</Chip>
          {CATEGORIES.map((c) => <Chip key={c.id} on={category === c.id} onClick={() => setCategory(c.id)}>{c.label}</Chip>)}
        </div>
      </SectionHead>
      <div style={{ padding: 12 }}>
        <div ref={panelRef} style={{ scrollMarginTop: 12 }} />
        {adding && (
          <AddEffectPanel key={adding.id} template={adding} onAdd={(ids, options) => handleAdd(adding, ids, options)} onClose={() => setAdding(null)} />
        )}
        {families.length === 0 && <div style={{ color: T.muted, fontSize: 13, padding: 12 }}>No effects match{query ? ` “${query}”` : ''}.</div>}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(min(220px, 100%), 1fr))', gap: 8 }}>
          {families.map((f) => (
            <div key={`${f.category}:${f.family}`} style={{ background: T.surface, border: `1px solid ${T.border}`, borderRadius: T.radius, padding: 12, display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <EffectIcon template={f.variants[0].tmpl} />
                <span style={{ fontSize: 14, color: T.text, fontWeight: 600, flex: 1, minWidth: 0 }}>{f.family}</span>
                {!f.variants[0].tmpl.kind && <span style={{ fontSize: 11, color: T.muted }}>{f.variants[0].tmpl.param}</span>}
              </div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                {f.variants.map(({ tmpl, label }) => (
                  <Chip key={tmpl.id} on={adding?.id === tmpl.id} aria-label={`Set up ${tmpl.name}`} onClick={() => setAdding(adding?.id === tmpl.id ? null : tmpl)}>
                    {label || 'Set up'}
                  </Chip>
                ))}
              </div>
            </div>
          ))}
        </div>
      </div>
    </section>
  );

  return (
    <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
      <TempoBar ws={ws} />
      <div style={{ flex: 1, minHeight: 0, display: wide ? 'flex' : 'block', overflowY: wide ? 'hidden' : 'auto' }}>
        {runningList}
        {library}
      </div>
    </div>
  );
}

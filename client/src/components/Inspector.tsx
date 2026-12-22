/**
 * Inspector.tsx — controls for the selected lights.
 *
 * Shows only what the selection can do: a fixture without a dimmer gets no
 * intensity fader, one without RGB opens on its raw channels, and moving
 * heads get a position pad. Edits go to every selected fixture; the readouts
 * follow the first one.
 */
import React, { useMemo, useRef, useState } from 'react';
import { CENTER, isFineChannel } from '@lites/shared';
import { X } from 'lucide-react';
import { T } from '../theme.js';
import { hsvToRgb, rgbToHsv } from '../color.js';
import { useShowStore } from '../store/useShowStore.js';
import type { useWebSocket } from '../ws/useWebSocket.js';
import type { FixtureParams, Profile } from '../types.js';
import ColorPad from './ColorPad.js';
import Fader from './Fader.js';
import AimPad from './AimPad.js';
import Positions from './Positions.js';
import css from './live.module.css';

// Only channels that make colored light get a color; the rest stay neutral
const CHANNEL_COLORS: Record<string, string> = {
  red: '#ff5b50', green: '#5fd07a', blue: '#5a8bff', amber: '#ffa62b', white: '#f4f4f4', uv: '#a06bff',
  warmwhite: '#ffd9a0', coldwhite: '#d3ebff', cyan: '#3fd6e6', magenta: '#f252b0', yellow: '#ffe54a', lime: '#c9ec4b',
};
const CHANNEL_LABELS: Record<string, string> = {
  uv: 'UV', warmwhite: 'Warm wh.', coldwhite: 'Cold wh.', goboRot: 'Gobo rot.',
  colorWheel: 'Color wh.', colorTemp: 'Temp.', maintenance: 'Maint.',
};
const channelLabel = (name: string) => CHANNEL_LABELS[name] ?? name[0].toUpperCase() + name.slice(1);

/** Hue, saturation */
const SWATCHES: [string, number, number][] = [
  ['Warm white', 36, 0.4], ['Cool white', 210, 0.14], ['Amber', 28, 0.88], ['Red', 2, 0.95],
  ['Magenta', 318, 0.85], ['Violet', 276, 0.85], ['Blue', 222, 0.95], ['Teal', 176, 0.86],
];
const css3 = (c: readonly number[]) => `rgb(${c.join(',')})`;

const has = (p: Profile | undefined, ...names: string[]) => !!p && names.every((n) => p.params[n] !== undefined);
const isRgb = (p: Profile | undefined) => has(p, 'red', 'green', 'blue');

const clamp255 = (v: number) => Math.max(0, Math.min(255, v));

type Tab = 'color' | 'channels' | 'position';

interface Props {
  ws: ReturnType<typeof useWebSocket>;
  /** Sits under the stage instead of floating over it */
  docked?: boolean;
}

export default function Inspector({ ws, docked }: Props) {
  const ids = useShowStore((s) => s.selectedFixtureIds);
  const fixtures = useShowStore((s) => s.fixtures);
  const profiles = useShowStore((s) => s.profiles);
  const groupName = useShowStore((s) => (s.selectedGroupId ? s.groups[s.selectedGroupId]?.name : undefined));
  const [wanted, setTab] = useState<Tab>('color');
  const [fine, setFine] = useState(false);
  /** Hue survives going through white, where RGB alone can't tell it */
  const picked = useRef({ h: 0, s: 0, rgb: '' });

  const selected = ids.filter((id) => fixtures[id]);
  const profileOf = (id: string) => profiles[fixtures[id]?.profileId];
  const colorId = selected.find((id) => isRgb(profileOf(id)));
  const dimId = selected.find((id) => has(profileOf(id), 'dimmer'));
  const movers = useMemo(() => ids.filter((id) => has(profiles[fixtures[id]?.profileId], 'pan', 'tilt')), [ids, fixtures, profiles]);
  const moveId = movers[0] as string | undefined;
  const first = selected[0];

  const firstParams = useShowStore((s) => (first ? s.fixtureParams[first] : undefined)) as Record<string, number> | undefined;
  const colorParams = useShowStore((s) => (colorId ? s.fixtureParams[colorId] : undefined));
  const dimmer = useShowStore((s) => (dimId ? s.fixtureParams[dimId]?.dimmer : undefined)) ?? 0;
  const moveParams = useShowStore((s) => (moveId ? s.fixtureParams[moveId] : undefined)) as Record<string, number> | undefined;

  if (!first) return null;

  /** Send each selected fixture its own change (null = leave it alone) */
  const edit = (change: (p: Profile | undefined, now: FixtureParams) => Partial<FixtureParams> | null) => {
    const { fixtureParams, optimisticSetParams } = useShowStore.getState();
    for (const id of selected) {
      const partial = change(profileOf(id), fixtureParams[id]);
      if (!partial) continue;
      optimisticSetParams(id, partial);
      ws.setParams(id, partial);
    }
  };
  const aim = (change: (now: FixtureParams) => { pan: number; tilt: number }) =>
    edit((p, now) => (has(p, 'pan', 'tilt') ? change(now) as Partial<FixtureParams> : null));
  const setChannel = (name: string, v: number) => edit((p) => (has(p, name) ? { [name]: v } as Partial<FixtureParams> : null));

  // ── Color ──────────────────────────────────────────────────────────────────
  const rgb = [colorParams?.red ?? 0, colorParams?.green ?? 0, colorParams?.blue ?? 0] as const;
  let [hue, sat] = rgbToHsv(...rgb);
  if (picked.current.rgb === rgb.join()) ({ h: hue, s: sat } = picked.current);
  else if (sat < 0.01) hue = picked.current.h;
  const setColor = (h: number, s: number) => {
    picked.current = { h, s, rgb: hsvToRgb(h, s, 1).join() };
    edit((p, now) => {
      if (!isRgb(p)) return null;
      // Without a dimmer channel, brightness lives in the color: keep it
      const v = has(p, 'dimmer') ? 1 : rgbToHsv(now?.red ?? 0, now?.green ?? 0, now?.blue ?? 0)[2] || 1;
      const [red, green, blue] = hsvToRgb(h, s, v);
      return { red, green, blue };
    });
  };

  // ── Off / Full / Flash ─────────────────────────────────────────────────────
  const setLevel = (on: boolean) => edit((p, now) => {
    if (has(p, 'dimmer')) return { dimmer: on ? 255 : 0 };
    if (!isRgb(p)) return null;
    if (!on) return { red: 0, green: 0, blue: 0 };
    const [h, s, v] = rgbToHsv(now?.red ?? 0, now?.green ?? 0, now?.blue ?? 0);
    const [red, green, blue] = hsvToRgb(h, v ? s : 0, 1);
    return { red, green, blue };
  });
  const flash = (active: boolean) => ws.send({ type: 'flash', fixtureIds: selected, active });

  // ── What to show ───────────────────────────────────────────────────────────
  const profile = profileOf(first);
  const channels = Object.entries(profile?.params ?? {})
    .filter(([name]) => name !== 'dimmer' && !isFineChannel(profile?.params ?? {}, name) && !(moveId && (name === 'pan' || name === 'tilt')))
    .sort(([, a], [, b]) => a - b)
    .map(([name]) => name);
  const tabs: { id: Tab; label: string }[] = [
    ...(colorId ? [{ id: 'color' as const, label: 'Color' }] : []),
    ...(moveId ? [{ id: 'position' as const, label: 'Position' }] : []),
    ...(channels.length ? [{ id: 'channels' as const, label: 'Channels' }] : []),
  ];
  const tab = tabs.some((t) => t.id === wanted) ? wanted : tabs[0]?.id;

  const one = selected.length === 1 ? fixtures[first] : null;
  const title = one ? one.name : groupName ?? `${selected.length} lights`;
  const detail = one
    ? `${(one.universe ?? 1) > 1 ? `Universe ${one.universe}, channel` : 'Channel'} ${one.address}–${one.address + (profile?.channelCount ?? 1) - 1}, ${profile?.name ?? one.profileId}`
    : selected.map((id) => fixtures[id].name).join(', ');
  const pct = `${Math.round((dimmer / 255) * 100)}%`;
  const colorNow = css3(hsvToRgb(hue, sat, 1));

  return (
    <section aria-label="Selected lights" className={`${css.inspector} ${docked ? css.dock : css.float}`}>
      <div className={css.head}>
        <div className={css.name}><h2>{title}</h2><p title={detail}>{detail}</p></div>
        <button className={css.close} aria-label="Clear selection" onClick={() => useShowStore.getState().setSelectedFixture(null)}>
          <X size={20} aria-hidden />
        </button>
      </div>

      {tabs.length > 1 && (
        <div className={css.segments}>
          {tabs.map((t) => <button key={t.id} aria-pressed={t.id === tab} onClick={() => setTab(t.id)}>{t.label}</button>)}
        </div>
      )}

      <div className={css.controls}>
        {dimId && (
          <div className={css.intensity}>
            <Fader value={dimmer} badge={pct} label="Intensity" width="100%" color={colorId ? colorNow : T.accent} onChange={(v) => setChannel('dimmer', v)} />
          </div>
        )}
        {tab === 'color' && <ColorPad hue={hue} sat={sat} color={colorNow} onChange={setColor} />}
        {tab === 'channels' && (
          <div className={css.channels}>
            {channels.map((name) => (
              <div key={name} className={css.channel}>
                <span style={{ color: CHANNEL_COLORS[name] ?? T.muted }}>{channelLabel(name)}</span>
                <Fader value={firstParams?.[name] ?? 0} width={44} color={CHANNEL_COLORS[name] ?? T.muted} label={channelLabel(name)} onChange={(v) => setChannel(name, v)} />
                {Math.round(firstParams?.[name] ?? 0)}
              </div>
            ))}
          </div>
        )}
        {tab === 'position' && (
          <div className={css.position}>
            <AimPad
              pan={moveParams?.pan ?? CENTER} tilt={moveParams?.tilt ?? CENTER} fine={fine}
              onAim={(pan, tilt) => aim(() => ({ pan, tilt }))}
              onNudge={(pan, tilt) => aim((now) => ({ pan: clamp255((now.pan ?? CENTER) + pan), tilt: clamp255((now.tilt ?? CENTER) + tilt) }))}
            />
            <div className={css.aimTools}>
              <button aria-pressed={fine} onClick={() => setFine(!fine)} title="Drag to nudge each light from where it is">Fine</button>
              <button onClick={() => aim(() => ({ pan: CENTER, tilt: CENTER }))}>Center</button>
            </div>
          </div>
        )}
        {!tab && !dimId && <div className={css.empty}>This profile has no channels. Edit it in Setup, under Patch.</div>}
      </div>

      {tab === 'color' && (
        <div className={css.swatches}>
          {SWATCHES.map(([name, h, s]) => (
            <button key={name} aria-label={name} title={name} style={{ background: css3(hsvToRgb(h, s, 1)) }} onClick={() => setColor(h, s)} />
          ))}
        </div>
      )}

      {tab === 'position' && <Positions movers={movers} ws={ws} />}

      <div className={css.quick}>
        <button onClick={() => setLevel(false)}>Off</button>
        <button onClick={() => setLevel(true)}>Full</button>
        <button
          onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); flash(true); }}
          onPointerUp={() => flash(false)}
          onPointerCancel={() => flash(false)}
          title="Full while you hold it"
        >Flash</button>
      </div>
    </section>
  );
}

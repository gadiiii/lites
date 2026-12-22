/** Live: the stage fills the screen; controls appear for whatever you pick. */
import React, { useMemo, useState } from 'react';
import { List } from 'lucide-react';
import { useShowStore } from '../store/useShowStore.js';
import { useViewportClass } from '../useViewport.js';
import type { useWebSocket } from '../ws/useWebSocket.js';
import TopBar from './TopBar.js';
import StageView from './StageView.js';
import FixtureList from './FixtureList.js';
import Inspector from './Inspector.js';
import CueBar from './CueBar.js';
import shell from './shell.module.css';
import css from './live.module.css';

export default function LivePage({ ws }: { ws: ReturnType<typeof useWebSocket> }) {
  const vp = useViewportClass();
  const wide = vp === 'wide';
  const [listOpen, setListOpen] = useState(false);
  const fixtures = useShowStore((s) => s.fixtures);
  const groups = useShowStore((s) => s.groups);
  const groupId = useShowStore((s) => s.selectedGroupId);
  const selected = useShowStore((s) => s.selectedFixtureIds);
  const { selectGroup, setSelectedFixtures } = useShowStore.getState();

  const ids = useMemo(() => Object.keys(fixtures), [fixtures]);
  const sorted = useMemo(() => Object.values(groups).sort((a, b) => a.name.localeCompare(b.name)), [groups]);
  const all = ids.length > 0 && !groupId && selected.length === ids.length;
  const inspecting = selected.some((id) => fixtures[id]);

  const pills = ids.length > 0 && (
    <>
      <button className={`${shell.pill} ${shell.round} ${shell.group}`} aria-label="List of fixtures" aria-pressed={listOpen} onClick={() => setListOpen((o) => !o)}>
        <List size={21} aria-hidden />
      </button>
      <button className={`${shell.pill} ${shell.group}`} aria-pressed={all} onClick={() => setSelectedFixtures(all ? [] : ids)}>All</button>
      {sorted.map((g) => (
        <button key={g.id} className={`${shell.pill} ${shell.group}`} aria-pressed={groupId === g.id} onClick={() => selectGroup(groupId === g.id ? null : g.id)}>
          {g.name}
        </button>
      ))}
    </>
  );

  return (
    <div className={css.page}>
      <TopBar ws={ws} floating={wide}>{wide && pills}</TopBar>
      {!wide && pills && <div className={css.groups} data-phone={vp === 'narrow' || undefined}>{pills}</div>}
      <div className={css.stage} data-inspecting={inspecting || undefined}>
        <StageView ws={ws} insets={wide ? { top: 76, right: inspecting ? 370 : 0 } : undefined} />
        {ids.length === 0 && <p className={css.hint}>No lights yet. Add them in Setup, under Patch.</p>}
        {listOpen && <FixtureList onClose={() => setListOpen(false)} top={wide ? 76 : 0} />}
        {wide && inspecting && <Inspector ws={ws} />}
      </div>
      {!wide && inspecting && <Inspector ws={ws} docked />}
      <CueBar ws={ws} />
    </div>
  );
}

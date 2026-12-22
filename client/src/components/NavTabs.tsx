import React from 'react';
import { Ellipsis, LayoutGrid, ListVideo, SlidersHorizontal, Smartphone, Sun, type LucideIcon } from 'lucide-react';
import { useShowStore } from '../store/useShowStore.js';
import type { useWebSocket } from '../ws/useWebSocket.js';
import MoreMenu from './MoreMenu.js';
import css from './shell.module.css';

export type View = 'live' | 'presets' | 'show' | 'settings' | 'performer';

const TABS: { id: View; label: string; Icon: LucideIcon }[] = [
  { id: 'live',      label: 'Live',      Icon: Sun },
  { id: 'presets',   label: 'Presets',   Icon: LayoutGrid },
  { id: 'show',      label: 'Show',      Icon: ListVideo },
  { id: 'performer', label: 'Performer', Icon: Smartphone },
  { id: 'settings',  label: 'Setup',     Icon: SlidersHorizontal },
];

interface Props {
  ws: ReturnType<typeof useWebSocket>;
  activeView: View;
  onNavigate: (view: View) => void;
  /** Phones and upright tablets: a tab bar along the bottom edge */
  bottom?: boolean;
}

export default function NavTabs({ ws, activeView, onNavigate, bottom = false }: Props) {
  const connected = useShowStore((s) => s.connected);
  const tabs = TABS.map(({ id, label, Icon }) => (
    <button key={id} className={css.tab} aria-current={id === activeView ? 'page' : undefined} onClick={() => onNavigate(id)}>
      <Icon size={22} strokeWidth={1.9} aria-hidden />
      {label}
    </button>
  ));

  if (bottom) return <nav aria-label="Views" className={css.bottom}>{tabs}</nav>;
  return (
    <nav aria-label="Views" className={css.rail}>
      <div className={css.logo} title={connected ? 'Connected' : 'Reconnecting…'}>
        lites<span className={`${css.dot} ${connected ? '' : css.dotOff}`} />
      </div>
      {tabs}
      <div className={css.spacer} />
      <MoreMenu ws={ws} side="right">
        <button className={css.tab}><Ellipsis size={22} aria-hidden />More</button>
      </MoreMenu>
    </nav>
  );
}

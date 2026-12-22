/** Master, tempo, undo and Blackout. On every screen, always in the same place. */
import React from 'react';
import { Ellipsis, Undo2 } from 'lucide-react';
import { useShowStore } from '../store/useShowStore.js';
import type { useWebSocket } from '../ws/useWebSocket.js';
import { useViewportClass } from '../useViewport.js';
import { TapButton } from './Tempo.js';
import Slider from './Slider.js';
import MoreMenu, { useUndo } from './MoreMenu.js';
import css from './shell.module.css';

interface Props {
  ws: ReturnType<typeof useWebSocket>;
  /** Lies over the page instead of taking its own row (Live) */
  floating?: boolean;
  /** Page controls on the left */
  children?: React.ReactNode;
}

export default function TopBar({ ws, floating, children }: Props) {
  const blackout = useShowStore((s) => s.blackout);
  const master = useShowStore((s) => s.masterDimmer);
  const connected = useShowStore((s) => s.connected);
  const { available, label, undo } = useUndo(ws);
  const vp = useViewportClass();
  const phone = vp === 'narrow';

  const toggleBlackout = () => {
    useShowStore.getState().setBlackout(!blackout);
    ws.send({ type: 'setBlackout', active: !blackout });
  };
  const setMaster = (value: number) => {
    useShowStore.getState().setMasterDimmer(value);
    ws.send({ type: 'setMasterDimmer', value });
  };

  return (
    <header className={`${css.bar} ${floating ? css.floating : ''} ${phone ? css.barNarrow : ''}`}>
      {!phone && <div className={css.left}>{children}</div>}
      {!connected && <span role="status" className={`${css.pill} ${css.offline}`}>{phone ? 'Offline' : 'Reconnecting…'}</span>}
      {/* On phones, tap tempo is on the Effects page and undo is in the menu */}
      {!phone && <TapButton ws={ws} showBpm />}
      {!phone && (
        <button
          className={`${css.pill} ${css.round}`} onClick={undo} disabled={!available}
          aria-label={available ? `Undo ${label ?? ''}` : 'Nothing to undo'} title={available ? `Undo ${label ?? ''}` : 'Nothing to undo'}
        >
          <Undo2 size={21} aria-hidden />
        </button>
      )}
      <div className={css.master}>
        <Slider pill label="Master" value={master} max={255} display={`${Math.round((master / 255) * 100)}%`} onChange={setMaster} />
      </div>
      <button className={`${css.pill} ${css.blackout}`} aria-pressed={blackout} onClick={toggleBlackout}>
        {blackout ? 'Restore' : 'Blackout'}
      </button>
      {vp !== 'wide' && (
        <MoreMenu ws={ws} side="bottom">
          <button className={`${css.pill} ${css.round}`} aria-label="More"><Ellipsis size={22} aria-hidden /></button>
        </MoreMenu>
      )}
    </header>
  );
}

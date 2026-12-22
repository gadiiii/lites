/** What's on now, what's next, and the button that gets there. */
import React, { useState } from 'react';
import { ChevronLeft } from 'lucide-react';
import { useShowStore } from '../store/useShowStore.js';
import { useViewportClass } from '../useViewport.js';
import type { useWebSocket } from '../ws/useWebSocket.js';
import css from './live.module.css';

const KEY = 'lites_live_cuelist';

export default function CueBar({ ws }: { ws: ReturnType<typeof useWebSocket> }) {
  const cuelists = useShowStore((s) => s.cuelists);
  const playback = useShowStore((s) => s.cuelistPlayback);
  const [chosen, setChosen] = useState(() => localStorage.getItem(KEY));
  const phone = useViewportClass() === 'narrow';

  const lists = Object.values(cuelists).filter((l) => l.cues.length > 0);
  // The one picked here, else whichever is running, else the first
  const list = lists.find((l) => l.id === chosen) ?? lists.find((l) => playback[l.id]?.activeCueId) ?? lists[0];
  if (!list) return null;

  const at = list.cues.findIndex((c) => c.id === playback[list.id]?.activeCueId);
  const now = list.cues[at], next = list.cues[at + 1];
  const go = () => ws.send({ type: 'cuelistGo', cuelistId: list.id });
  const back = () => ws.send({ type: 'cuelistBack', cuelistId: list.id });

  return (
    <section aria-label="Cues" className={css.cues} data-phone={phone || undefined}>
      {lists.length > 1 && !phone && (
        <select
          className={css.list} aria-label="Cuelist" value={list.id}
          onChange={(e) => { setChosen(e.target.value); localStorage.setItem(KEY, e.target.value); }}
        >
          {lists.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
        </select>
      )}
      <div className={`${css.cue} ${css.now}`} aria-live="polite">
        <small>{phone ? (next ? `Next: ${next.label}` : 'Last cue') : now ? `Now, cue ${at + 1} of ${list.cues.length}` : list.name}</small>
        <strong>{now?.label ?? 'Ready to start'}</strong>
      </div>
      {!phone && (
        <div className={css.cue}>
          <small>{next ? `Next, ${next.fadeIn > 0 ? `${next.fadeIn} s fade` : 'no fade'}` : 'Next'}</small>
          <strong>{next?.label ?? 'End of list'}</strong>
        </div>
      )}
      <button className={css.prev} onClick={back} disabled={at < 1} aria-label="Previous cue">{phone ? <ChevronLeft size={24} aria-hidden /> : 'Previous'}</button>
      <button className={css.go} onClick={go} disabled={!next}>Go</button>
    </section>
  );
}

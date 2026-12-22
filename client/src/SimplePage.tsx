/**
 * SimplePage.tsx — the Performer page, served at /simple.
 *
 * Connects with ?role=simple (no password). The server accepts only a few
 * messages from it: setBlackout, recallPreset, cuelistGo, flash, applyScene,
 * recallPosition.
 * What appears here is set up on the Performer page of the main app.
 */
import React, { useCallback, useEffect, useRef } from 'react';
import type { ClientMessage, ServerMessage } from './types.js';
import { useShowStore } from './store/useShowStore.js';
import PerformerTile from './components/PerformerTile.js';
import css from './components/looks.module.css';

function buildWsUrl(): string {
  const proto = window.location.protocol === 'https:' ? 'wss' : 'ws';
  return `${proto}://${window.location.host}/ws?role=simple`;
}

function handleMessage(msg: ServerMessage) {
  const s = useShowStore.getState();
  switch (msg.type) {
    case 'state':            s.hydrate(msg.payload); break;
    case 'dmxUpdate':        s.applyDmxUpdate(msg); break;
    case 'patchUpdate':      s.applyPatchUpdate(msg); break;
    case 'presetsUpdate':    s.applyPresetsUpdate(msg.presets); break;
    case 'positionsUpdate':  s.applyPositionsUpdate(msg.positions); break;
    case 'cuelistsUpdate':   s.applyCuelistsUpdate(msg.cuelists, msg.cuelistPlayback); break;
    case 'simplePageUpdate': s.applySimplePageUpdate(msg.config); break;
  }
}

export default function SimplePage() {
  const config = useShowStore((s) => s.simplePageConfig);
  const connected = useShowStore((s) => s.connected);
  const wsRef = useRef<WebSocket | null>(null);

  const send = useCallback((msg: ClientMessage) => {
    if (wsRef.current?.readyState === WebSocket.OPEN) wsRef.current.send(JSON.stringify(msg));
  }, []);

  useEffect(() => {
    const { setConnected } = useShowStore.getState();
    let disposed = false;
    let delay = 500;
    let timer: ReturnType<typeof setTimeout>;
    const connect = () => {
      const ws = new WebSocket(buildWsUrl());
      wsRef.current = ws;
      ws.addEventListener('open', () => { setConnected(true); delay = 500; });
      ws.addEventListener('message', (e: MessageEvent) => {
        try { handleMessage(JSON.parse(e.data as string) as ServerMessage); } catch { /* ignore */ }
      });
      ws.addEventListener('close', () => {
        if (disposed) return; // the page went away; don't reconnect
        setConnected(false);
        timer = setTimeout(connect, delay);
        delay = Math.min(delay * 2, 10_000);
      });
    };
    connect();
    return () => { disposed = true; clearTimeout(timer); wsRef.current?.close(); };
  }, []);

  const tiles = [...config.tiles].sort((a, b) => a.order - b.order);
  return (
    <div className={css.performer}>
      <header className={css.performerHead}>
        <h1>{config.title}</h1>
        {!connected && <span className={css.status} role="status">Reconnecting…</span>}
      </header>
      <main className={`${css.grid} ${css.performerGrid}`} style={{ gridTemplateColumns: `repeat(${config.columns}, minmax(0, 1fr))` }}>
        {tiles.length === 0 && connected && <p className={css.none}>No buttons here yet. Add them on the Performer page of the main app.</p>}
        {tiles.map((tile) => <PerformerTile key={tile.id} tile={tile} send={send} />)}
      </main>
    </div>
  );
}

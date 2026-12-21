/**
 * SimplePage.tsx
 *
 * Touch-optimised performer view served at /simple.
 * Connects to the WebSocket with ?role=simple (no auth token required).
 * Only sends: getState, setBlackout, recallPreset, cuelistGo, flash, applyScene.
 *
 * The admin configures what appears here via the "Simple Page" tab in the
 * main admin UI.
 */

import React, { useEffect, useRef, useState, useCallback } from 'react';
import type { ServerMessage, SimplePageConfig, SimpleTile } from './types.js';
import { T } from './theme.js';
import { Badge } from './ui.js';

// ── Build WS URL with simple role ─────────────────────────────────────────────

function buildWsUrl(): string {
  const proto = window.location.protocol === 'https:' ? 'wss' : 'ws';
  return `${proto}://${window.location.host}/ws?role=simple`;
}

// ── Connection status dot ─────────────────────────────────────────────────────

type ConnStatus = 'connecting' | 'connected' | 'disconnected';

// ── Main component ─────────────────────────────────────────────────────────────

export default function SimplePage() {
  const [config, setConfig] = useState<SimplePageConfig>({
    title: 'Performer View',
    columns: 3,
    tiles: [],
  });
  const [status, setStatus] = useState<ConnStatus>('connecting');
  const [blackout, setBlackout] = useState(false);
  const wsRef = useRef<WebSocket | null>(null);
  const reconnectTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const reconnectDelay = useRef(500);

  const send = useCallback((msg: object) => {
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify(msg));
    }
  }, []);

  const connect = useCallback(() => {
    if (reconnectTimer.current) { clearTimeout(reconnectTimer.current); reconnectTimer.current = null; }

    const ws = new WebSocket(buildWsUrl());
    wsRef.current = ws;

    ws.addEventListener('open', () => {
      setStatus('connected');
      reconnectDelay.current = 500;
    });

    ws.addEventListener('message', (e: MessageEvent) => {
      try {
        const msg = JSON.parse(e.data as string) as ServerMessage;
        if (msg.type === 'state') {
          setConfig(msg.payload.simplePageConfig ?? { title: 'Performer View', columns: 3, tiles: [] });
          setBlackout(msg.payload.blackout);
        } else if (msg.type === 'simplePageUpdate') {
          setConfig(msg.config);
        } else if (msg.type === 'dmxUpdate') {
          setBlackout(msg.blackout);
        }
      } catch { /* ignore */ }
    });

    ws.addEventListener('close', () => {
      setStatus('disconnected');
      wsRef.current = null;
      reconnectTimer.current = setTimeout(() => {
        reconnectDelay.current = Math.min(reconnectDelay.current * 2, 10_000);
        setStatus('connecting');
        connect();
      }, reconnectDelay.current);
    });

    ws.addEventListener('error', () => { /* close fires after error */ });
  }, []);

  useEffect(() => {
    connect();
    return () => {
      if (reconnectTimer.current) clearTimeout(reconnectTimer.current);
      wsRef.current?.close();
    };
  }, [connect]);

  const handleTile = useCallback((tile: SimpleTile) => {
    // Transition fade: per-tile override wins, else the page default, else instant
    const fadeMs = tile.fadeMs ?? config.defaultFadeMs ?? 0;
    switch (tile.type) {
      case 'preset':
        if (tile.presetId) send({ type: 'recallPreset', presetId: tile.presetId, fadeMs });
        break;
      case 'cuelistGo':
        if (tile.cuelistId) send({ type: 'cuelistGo', cuelistId: tile.cuelistId });
        break;
      case 'blackout':
        send({ type: 'setBlackout', active: !blackout });
        break;
      case 'scene':
        // One applyScene message (performer-whitelisted) — the old per-fixture
        // setFixture loop was silently FORBIDDEN for simple connections.
        if (tile.sceneValues) {
          send({ type: 'applyScene', sceneValues: tile.sceneValues, fadeMs });
        }
        break;
      case 'flash':
        // flash is handled via pointer events; onTap is not used for flash
        break;
    }
  }, [send, blackout, config.defaultFadeMs]);

  const sorted = [...config.tiles].sort((a, b) => a.order - b.order);

  const statusColor = status === 'connected' ? T.success : status === 'connecting' ? T.select : T.danger;

  return (
    <div style={{
      width: '100%',
      height: '100%',
      background: T.bg,
      display: 'flex',
      flexDirection: 'column',
      fontFamily: T.font,
      overflow: 'hidden',
      userSelect: 'none',
      WebkitUserSelect: 'none',
    }}>
      {/* ── Top bar ─────────────────────────────────────────────────────────── */}
      <div style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        padding: '12px 16px',
        borderBottom: `1px solid ${T.border}`,
        flexShrink: 0,
      }}>
        <span style={{ fontWeight: 700, fontSize: 15, color: T.text, letterSpacing: '-0.01em' }}>
          {config.title}
        </span>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          {blackout && <Badge variant="danger">Blackout</Badge>}
          <div style={{ width: 8, height: 8, borderRadius: '50%', background: statusColor }} />
        </div>
      </div>

      {/* ── Tile grid ───────────────────────────────────────────────────────── */}
      <div style={{
        flex: 1,
        overflowY: 'auto',
        padding: 12,
        display: 'grid',
        gridTemplateColumns: `repeat(${config.columns}, 1fr)`,
        gap: 10,
        alignContent: 'start',
      }}>
        {sorted.length === 0 ? (
          <div style={{
            gridColumn: `1 / -1`,
            color: T.dim,
            fontSize: 14,
            textAlign: 'center',
            marginTop: 60,
          }}>
            No buttons here yet. Add them on the Performer page of the main app.
          </div>
        ) : (
          sorted.map((tile) => (
            <SimpleTileButton
              key={tile.id}
              tile={tile}
              blackout={blackout}
              onTap={() => handleTile(tile)}
              onFlashDown={() => send({ type: 'flash', fixtureIds: tile.fixtureIds ?? [], active: true })}
              onFlashUp={() => send({ type: 'flash', fixtureIds: tile.fixtureIds ?? [], active: false })}
            />
          ))
        )}
      </div>
    </div>
  );
}

// ── Tile button ───────────────────────────────────────────────────────────────

interface TileProps {
  tile: SimpleTile;
  blackout: boolean;
  onTap: () => void;
  onFlashDown: () => void;
  onFlashUp: () => void;
}

function SimpleTileButton({ tile, blackout, onTap, onFlashDown, onFlashUp }: TileProps) {
  const [pressed, setPressed] = useState(false);
  const isFlash = tile.type === 'flash';
  const isBlackout = tile.type === 'blackout';

  const bg = pressed
    ? lighten(tile.color ?? T.surface3, 0.15)
    : tile.color ?? T.surface3;

  const handlePointerDown = (e: React.PointerEvent) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    setPressed(true);
    if (isFlash) onFlashDown();
  };

  const handlePointerUp = () => {
    setPressed(false);
    if (isFlash) { onFlashUp(); return; }
    onTap();
  };

  const label = isBlackout
    ? (blackout ? 'Blackout is on' : 'Blackout')
    : tile.label;

  return (
    <button
      onPointerDown={handlePointerDown}
      onPointerUp={handlePointerUp}
      onPointerLeave={() => { if (isFlash && pressed) { setPressed(false); onFlashUp(); } }}
      style={{
        aspectRatio: '1',
        background: isBlackout && blackout ? T.danger : bg,
        border: 'none',
        fontFamily: T.font,
        borderRadius: 10,
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        cursor: 'pointer',
        padding: 12,
        transform: pressed ? 'scale(0.94)' : 'scale(1)',
        transition: 'transform 0.08s ease, background 0.08s ease',
        WebkitTapHighlightColor: 'transparent',
      }}
    >
      <span style={{
        fontSize: 19,
        fontWeight: 600,
        color: isLight(isBlackout && blackout ? T.danger : tile.color ?? T.surface3) ? T.onLight : '#fff',
        textAlign: 'center',
        lineHeight: 1.25,
        wordBreak: 'break-word',
      }}>
        {label}
      </span>
    </button>
  );
}

// ── Colour helpers ─────────────────────────────────────────────────────────────

/** Dark text reads better on this color than white does. */
function isLight(hex: string): boolean {
  const n = parseInt(hex.replace('#', ''), 16);
  const lin = (v: number) => Math.pow(v / 255, 2.2);
  return 0.2126 * lin((n >> 16) & 0xff) + 0.7152 * lin((n >> 8) & 0xff) + 0.0722 * lin(n & 0xff) > 0.2;
}

function lighten(hex: string, amount: number): string {
  const n = parseInt(hex.replace('#', ''), 16);
  const r = Math.min(255, ((n >> 16) & 0xff) + Math.round(255 * amount));
  const g = Math.min(255, ((n >> 8) & 0xff) + Math.round(255 * amount));
  const b = Math.min(255, (n & 0xff) + Math.round(255 * amount));
  return `rgb(${r},${g},${b})`;
}

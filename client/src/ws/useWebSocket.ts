/**
 * useWebSocket.ts
 *
 * React hook that manages the WebSocket connection lifecycle and provides
 * a send function with rAF-based throttling for drag-event coalescing.
 *
 * - Reconnects automatically on disconnect (exponential backoff, max 10s)
 * - Dispatches incoming messages to the Zustand store
 * - Exposes `send(msg)` for fire-and-forget outgoing messages
 * - Exposes `setParams(fixtureId, partial)` — merges fixture edits and sends
 *   them as one `setFixtures` message per animation frame
 */

import { useEffect, useRef, useCallback, useMemo } from 'react';
import type { ClientMessage, FixtureParams, ServerMessage } from '../types.js';
import { checkAuth, getToken } from '../auth.js';
import { useShowStore } from '../store/useShowStore.js';
import type { SimplePageConfig } from '../types.js';

function buildWsUrl(): string {
  if (typeof window === 'undefined') return 'ws://localhost:3000/ws';
  const proto = window.location.protocol === 'https:' ? 'wss' : 'ws';
  const token = getToken();
  return `${proto}://${window.location.host}/ws${token ? `?token=${encodeURIComponent(token)}` : ''}`;
}

const BASE_RECONNECT_MS = 500;
const MAX_RECONNECT_MS = 10_000;

/** Emit a browser-level event so components can listen for exported show data. */
function emitShowExport(data: unknown) {
  window.dispatchEvent(new CustomEvent('lites:showExport', { detail: data }));
}

/**
 * Map server error codes to user-facing toast copy. Server messages for
 * NOT_FOUND / CONFLICT / FORBIDDEN are already human-readable — pass through.
 */
function toastForError(code: string, message: string): { kind: 'error' | 'info'; text: string } {
  switch (code) {
    case 'PARSE_ERROR':
    case 'VALIDATION_ERROR':
      return { kind: 'error', text: 'Invalid values — change was rejected' };
    case 'ADDRESS_CONFLICT':
      // A warning, not a failure: the fixture is still added/updated
      return { kind: 'info', text: `DMX address conflict: ${message.replace('Address overlaps: ', '')}` };
    default:
      return { kind: 'error', text: message };
  }
}

export function useWebSocket() {
  const ws = useRef<WebSocket | null>(null);
  const reconnectDelay = useRef(BASE_RECONNECT_MS);
  const reconnectTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const disposed = useRef(false);
  const rafPending = useRef(false);
  /** Fixture edits waiting for the next frame, merged per fixture + param. */
  const pendingParams = useRef<Record<string, Partial<FixtureParams>>>({});
  const hasPendingParams = useRef(false);

  const {
    hydrate,
    applyDmxUpdate,
    applyPatchUpdate,
    applyPresetsUpdate,
    applyPositionsUpdate,
    applyEffectsUpdate,
    applyTempoUpdate,
    applyCuelistsUpdate,
    applySimplePageUpdate,
    applyGroupsUpdate,
    applyMidiMappingsUpdate,
    applyMidiPortsUpdate,
    applyMidiLearnUpdate,
    applyOscConfigUpdate,
    applyOutputDriverUpdate,
    applyTimelinesUpdate,
    applyUndoUpdate,
    applyStageBackgroundUpdate,
    addToast,
    setConnected,
  } = useShowStore.getState();

  const handleMessage = useCallback((event: MessageEvent) => {
    let msg: ServerMessage;
    try {
      msg = JSON.parse(event.data as string) as ServerMessage;
    } catch {
      return;
    }

    switch (msg.type) {
      case 'state':
        hydrate(msg.payload);
        break;
      case 'dmxUpdate':
        applyDmxUpdate(msg);
        break;
      case 'patchUpdate':
        applyPatchUpdate(msg);
        break;
      case 'presetsUpdate':
        applyPresetsUpdate(msg.presets);
        break;
      case 'positionsUpdate':
        applyPositionsUpdate(msg.positions);
        break;
      case 'effectsUpdate':
        applyEffectsUpdate(msg.effectInstances);
        break;
      case 'tempoUpdate':
        applyTempoUpdate(msg.bpm, msg.beat);
        break;
      case 'cuelistsUpdate':
        applyCuelistsUpdate(msg.cuelists, msg.cuelistPlayback);
        break;
      case 'simplePageUpdate':
        applySimplePageUpdate(msg.config as SimplePageConfig);
        break;
      case 'groupsUpdate':
        applyGroupsUpdate(msg.groups);
        break;
      case 'midiMappingsUpdate':
        applyMidiMappingsUpdate(msg.mappings);
        break;
      case 'midiPortsUpdate':
        applyMidiPortsUpdate(msg.ports, msg.activePort);
        break;
      case 'midiLearnUpdate':
        applyMidiLearnUpdate(msg.mappingId);
        break;
      case 'oscConfigUpdate':
        applyOscConfigUpdate(msg.config);
        break;
      case 'outputDriverUpdate':
        applyOutputDriverUpdate(msg.config, msg.universeOutputs, msg.driverStatus as 'connected' | 'error' | 'disconnected');
        break;
      case 'timelinesUpdate':
        applyTimelinesUpdate(msg.timelines, msg.playback);
        break;
      case 'showExport':
        emitShowExport(msg.data);
        break;
      case 'backups': {
        const s = useShowStore.getState();
        s.applyBackups(msg.backups);
        if (msg.done === 'created') addToast('success', 'Backup saved');
        if (msg.done === 'restored') { s.closeBackups(); addToast('success', 'Show restored'); }
        break;
      }
      case 'undoUpdate':
        applyUndoUpdate(msg.available, msg.label);
        break;
      case 'stageBackgroundUpdate':
        applyStageBackgroundUpdate(msg.background);
        break;
      case 'error': {
        console.warn('[WS] Server error:', msg.code, msg.message);
        // Too important for a message that fades: show it with the way to fix it
        if (msg.code === 'SHOW_DAMAGED') { useShowStore.getState().openBackups(msg.message); break; }
        const { kind, text } = toastForError(msg.code, msg.message);
        addToast(kind, text);
        break;
      }
    }
  }, [
    hydrate,
    applyDmxUpdate,
    applyPatchUpdate,
    applyPresetsUpdate,
    applyPositionsUpdate,
    applyEffectsUpdate,
    applyTempoUpdate,
    applyCuelistsUpdate,
    applySimplePageUpdate,
    applyGroupsUpdate,
    applyMidiMappingsUpdate,
    applyMidiPortsUpdate,
    applyMidiLearnUpdate,
    applyOscConfigUpdate,
    applyOutputDriverUpdate,
    applyTimelinesUpdate,
    applyUndoUpdate,
    applyStageBackgroundUpdate,
    addToast,
  ]);

  const connect = useCallback(() => {
    if (reconnectTimer.current) {
      clearTimeout(reconnectTimer.current);
      reconnectTimer.current = null;
    }

    const socket = new WebSocket(buildWsUrl());
    ws.current = socket;

    socket.addEventListener('open', () => {
      console.log('[WS] Connected.');
      setConnected(true);
      reconnectDelay.current = BASE_RECONNECT_MS;
    });

    socket.addEventListener('message', handleMessage);

    socket.addEventListener('close', () => {
      setConnected(false);
      ws.current = null;
      // Don't reconnect after the owning component unmounted — the close
      // event fires asynchronously, after cleanup has already run.
      if (disposed.current) return;
      console.log(`[WS] Disconnected. Reconnecting in ${reconnectDelay.current}ms…`);
      reconnectTimer.current = setTimeout(() => {
        reconnectDelay.current = Math.min(reconnectDelay.current * 2, MAX_RECONNECT_MS);
        connect();
      }, reconnectDelay.current);
      // Refused for want of the password looks the same as lites being off, so ask
      checkAuth().then(({ ok }) => { if (!ok) useShowStore.setState({ signedOut: true }); }, () => {});
    });

    // No 'error' listener: the browser's error event carries no detail and a
    // 'close' event (which logs and schedules the reconnect) always follows.
  }, [handleMessage, setConnected]);

  useEffect(() => {
    disposed.current = false;
    connect();
    return () => {
      disposed.current = true;
      if (reconnectTimer.current) clearTimeout(reconnectTimer.current);
      ws.current?.close();
    };
  }, [connect]);

  const rawSend = useCallback((msg: ClientMessage) => {
    if (ws.current?.readyState === WebSocket.OPEN) {
      ws.current.send(JSON.stringify(msg));
    }
  }, []);

  const flushParams = useCallback(() => {
    rafPending.current = false;
    if (!hasPendingParams.current) return;
    const fixtures = pendingParams.current;
    pendingParams.current = {};
    hasPendingParams.current = false;
    rawSend({ type: 'setFixtures', fixtures });
  }, [rawSend]);

  /**
   * Send immediately, if connected. Pending fixture edits go first so the
   * server sees actions in the order the user made them (e.g. drag, then
   * record cue).
   */
  const send = useCallback((msg: ClientMessage) => {
    flushParams();
    rawSend(msg);
  }, [flushParams, rawSend]);

  /**
   * Queue a fixture param edit. Everything queued within one animation frame
   * (any number of fixtures and params; last value per param wins) goes out as
   * a single `setFixtures` message — dragging a fader with 20 fixtures
   * selected is one message per frame instead of 20 per pointer event.
   */
  const setParams = useCallback((fixtureId: string, partial: Partial<FixtureParams>) => {
    pendingParams.current[fixtureId] = { ...pendingParams.current[fixtureId], ...partial };
    hasPendingParams.current = true;
    if (!rafPending.current) {
      rafPending.current = true;
      requestAnimationFrame(flushParams);
    }
  }, [flushParams]);

  // Stable identity: components take `ws` as a prop and list it in deps
  return useMemo(() => ({ send, setParams }), [send, setParams]);
}

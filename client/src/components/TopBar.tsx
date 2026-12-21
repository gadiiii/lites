import React, { useCallback, useEffect, useRef, useState } from 'react';
import { T } from '../theme.js';
import { Btn } from '../ui.js';
import { useShowStore } from '../store/useShowStore.js';
import type { useWebSocket } from '../ws/useWebSocket.js';
import { useViewportClass } from '../useViewport.js';
import { TapButton } from './Tempo.js';

interface Props {
  ws: ReturnType<typeof useWebSocket>;
}

export default function TopBar({ ws }: Props) {
  const blackout      = useShowStore((s) => s.blackout);
  const masterDimmer  = useShowStore((s) => s.masterDimmer);
  const connected     = useShowStore((s) => s.connected);
  const setBlackout   = useShowStore((s) => s.setBlackout);
  const setMasterDimmerLocal = useShowStore((s) => s.setMasterDimmer);
  const undoAvailable = useShowStore((s) => s.undoAvailable);
  const undoLabel     = useShowStore((s) => s.undoLabel);
  const addToast      = useShowStore((s) => s.addToast);

  const handleUndo = () => {
    if (!undoAvailable) return;
    ws.send({ type: 'undo' });
    addToast('success', `Undo: ${undoLabel ?? 'last operation'}`);
  };

  const toggleBlackout = () => {
    const next = !blackout;
    setBlackout(next);
    ws.send({ type: 'setBlackout', active: next });
  };

  const onMasterChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const v = Number(e.target.value);
      setMasterDimmerLocal(v);
      ws.send({ type: 'setMasterDimmer', value: v });
    },
    [setMasterDimmerLocal, ws]
  );

  const masterPct = Math.round((masterDimmer / 255) * 100);
  const vp = useViewportClass();
  const compact = vp !== 'wide';
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!menuOpen) return;
    const close = (e: PointerEvent) => {
      if (!menuRef.current?.contains(e.target as Node)) setMenuOpen(false);
    };
    window.addEventListener('pointerdown', close);
    return () => window.removeEventListener('pointerdown', close);
  }, [menuOpen]);

  const importRef = useRef<HTMLInputElement>(null);

  const handleExport = useCallback(() => {
    ws.send({ type: 'exportShow' });
    const onExport = (e: Event) => {
      const data = (e as CustomEvent).detail;
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `lites-show-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
      window.removeEventListener('lites:showExport', onExport);
    };
    window.addEventListener('lites:showExport', onExport);
  }, [ws]);

  const handleImportFile = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (ev) => {
      try {
        const data = JSON.parse(ev.target?.result as string);
        if (confirm('Import show? This will replace all current show data.')) {
          ws.send({ type: 'importShow', data });
        }
      } catch {
        alert('Invalid show file.');
      }
    };
    reader.readAsText(file);
    // Reset input so the same file can be re-selected
    e.target.value = '';
  }, [ws]);

  // Two-step shutdown confirm: first click arms it, second click fires.
  const [shutdownArmed, setShutdownArmed] = useState(false);
  const handleShutdown = useCallback(() => {
    if (!shutdownArmed) {
      setShutdownArmed(true);
      setTimeout(() => setShutdownArmed(false), 3000);
    } else {
      setShutdownArmed(false);
      fetch('/api/shutdown', { method: 'POST' }).catch(() => {});
    }
  }, [shutdownArmed]);

  const fileActions = (
    <>
      <Btn size="sm" variant="ghost" onClick={handleExport} title="Export show to JSON">Export</Btn>
      <label
        title="Import show from JSON"
        style={{
          display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
          border: `1px solid ${T.border2}`, borderRadius: T.radiusSm,
          color: T.muted, fontFamily: T.mono, fontSize: 10, fontWeight: 600,
          letterSpacing: '0.06em', textTransform: 'uppercase',
          padding: '3px 8px', cursor: 'pointer', userSelect: 'none', flexShrink: 0,
        }}
      >
        Import
        <input ref={importRef} type="file" accept=".json" onChange={handleImportFile} style={{ display: 'none' }} />
      </label>
    </>
  );

  const undoBtn = (
    <Btn
      size="sm"
      variant="ghost"
      onClick={handleUndo}
      disabled={!undoAvailable}
      title={undoAvailable ? `Undo ${undoLabel}` : 'Nothing to undo'}
      style={{ opacity: undoAvailable ? 1 : 0.4 }}
    >
      ↩{(vp === 'wide' || vp === 'narrow') && ' Undo'}
    </Btn>
  );

  const shutdownBtn = (
    <Btn
      variant={shutdownArmed ? 'danger' : 'ghost'}
      size="sm"
      onClick={handleShutdown}
      title={shutdownArmed ? 'Click again to confirm shutdown' : 'Shut down the lites server'}
    >
      <span style={{ fontSize: 13, lineHeight: 1 }}>⏻</span>
      {shutdownArmed ? 'Confirm?' : 'Off'}
    </Btn>
  );

  return (
    <header
      style={{
        height: T.topBarH,
        minHeight: T.topBarH,
        background: T.surface,
        borderBottom: `1px solid ${T.border}`,
        display: 'flex',
        alignItems: 'center',
        padding: compact ? '0 10px' : '0 14px',
        gap: compact ? 10 : 16,
        flexShrink: 0,
        userSelect: 'none',
      }}
    >
      {!(vp === 'narrow') && (
        <>
      {/* Logo */}
      <span
        style={{
          fontFamily: T.mono,
          fontWeight: 700,
          fontSize: 14,
          letterSpacing: '0.12em',
          color: T.text,
          textTransform: 'lowercase',
        }}
      >
        lites
      </span>

      {/* Separator */}
      <div style={{ width: 1, height: 18, background: T.border }} />

        </>
      )}

      {/* Connection status */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
        <span
          style={{
            width: 7,
            height: 7,
            borderRadius: '50%',
            background: connected ? T.success : T.danger,
            boxShadow: connected ? `0 0 6px ${T.success}` : 'none',
            flexShrink: 0,
          }}
        />
        {(!compact || !connected) && (
          <span style={{ fontFamily: T.mono, fontSize: 11, color: connected ? T.muted : T.danger }}>
            {connected ? 'connected' : 'reconnecting…'}
          </span>
        )}
      </div>

      {!(vp === 'narrow') && <div style={{ flex: 1 }} />}

      {/* Grand Master fader */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 8,
          padding: '0 4px',
          ...(vp === 'narrow' ? { flex: 1, minWidth: 0 } : {}),
        }}
      >
        {vp !== 'narrow' && (
          <span
            style={{
              fontFamily: T.mono,
              fontSize: 10,
              fontWeight: 600,
              letterSpacing: '0.12em',
              color: masterDimmer < 255 ? T.accent : T.dim,
              textTransform: 'uppercase',
            }}
          >
            Master
          </span>
        )}

        {/* Slider track */}
        <div style={{ position: 'relative', display: 'flex', alignItems: 'center', flex: vp === 'narrow' ? 1 : undefined, minWidth: 0 }}>
          <input
            type="range"
            min={0}
            max={255}
            step={1}
            value={masterDimmer}
            onChange={onMasterChange}
            aria-label="Grand master"
            style={{
              width: vp === 'narrow' ? '100%' : 100,
              height: 4,
              accentColor: masterDimmer < 255 ? T.accent : T.muted,
              cursor: 'pointer',
            }}
          />
        </div>

        {/* Numeric readout */}
        <span
          style={{
            fontFamily: T.mono,
            fontSize: 11,
            color: masterDimmer < 255 ? T.accent : T.muted,
            minWidth: 32,
            textAlign: 'right',
          }}
        >
          {masterPct}%
        </span>
      </div>

      {/* On phones the tap button is on the Effects page */}
      {vp !== 'narrow' && <TapButton ws={ws} showBpm />}

      {/* Separator */}
      <div style={{ width: 1, height: 18, background: T.border }} />

      {/* Blackout button */}
      <button
        onClick={toggleBlackout}
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 7,
          padding: compact ? '5px 10px' : '5px 16px',
          borderRadius: T.radiusSm,
          border: `1px solid ${blackout ? T.danger : T.border2}`,
          flexShrink: 0,
          background: blackout ? 'rgba(229,57,53,0.15)' : 'transparent',
          color: blackout ? '#ff6b6b' : T.muted,
          fontFamily: T.mono,
          fontWeight: 600,
          fontSize: 11,
          letterSpacing: '0.08em',
          textTransform: 'uppercase',
          cursor: 'pointer',
          transition: 'all 0.12s ease',
          boxShadow: blackout ? `0 0 16px ${T.dangerGlow}` : 'none',
        }}
      >
        <span
          style={{
            width: 8,
            height: 8,
            borderRadius: 1,
            background: blackout ? T.danger : T.faint,
            transition: 'background 0.12s',
          }}
        />
        {vp === 'narrow' ? 'B/O' : 'Blackout'}
      </button>

      {/* Undo stays visible (except on phones, where it's in the menu) */}
      {vp !== 'narrow' && undoBtn}

      {compact ? (
        <div ref={menuRef} style={{ position: 'relative' }}>
          <Btn size="sm" variant={menuOpen ? 'active' : 'ghost'} onClick={() => setMenuOpen((o) => !o)} title="More" aria-haspopup="menu" aria-expanded={menuOpen}>
            ⋯
          </Btn>
          {menuOpen && (
            <div
              role="menu"
              style={{
                position: 'absolute', right: 0, top: 'calc(100% + 6px)', zIndex: 50,
                display: 'flex', flexDirection: 'column', gap: 6, padding: 8, minWidth: 150,
                background: T.surface2, border: `1px solid ${T.border2}`, borderRadius: T.radius,
                boxShadow: T.shadow.lg,
              }}
            >
              {vp === 'narrow' && undoBtn}
              {fileActions}
              {shutdownBtn}
            </div>
          )}
        </div>
      ) : (
        <>
          {fileActions}
          <div style={{ width: 1, height: 18, background: T.border }} />
          {shutdownBtn}
        </>
      )}
    </header>
  );
}

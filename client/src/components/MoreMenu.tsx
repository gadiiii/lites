/** The things nobody should hit mid-show: undo, backups, export, import, shut down. */
import React, { useCallback, useRef } from 'react';
import * as Menu from '@radix-ui/react-dropdown-menu';
import { Download, History, Power, Undo2, Upload } from 'lucide-react';
import { adminPost } from '../auth.js';
import { useShowStore } from '../store/useShowStore.js';
import type { useWebSocket } from '../ws/useWebSocket.js';
import { confirmAction } from './ConfirmDialog.js';
import css from './overlay.module.css';

type Ws = ReturnType<typeof useWebSocket>;

export function useUndo(ws: Ws) {
  const available = useShowStore((s) => s.undoAvailable);
  const label = useShowStore((s) => s.undoLabel);
  const addToast = useShowStore((s) => s.addToast);
  const undo = () => {
    if (!available) return;
    ws.send({ type: 'undo' });
    addToast('success', `Undo: ${label ?? 'last operation'}`);
  };
  return { available, label, undo };
}

interface Props {
  ws: Ws;
  /** The button that opens the menu */
  children: React.ReactNode;
  side: 'right' | 'bottom';
}

export default function MoreMenu({ ws, children, side }: Props) {
  const { available, label, undo } = useUndo(ws);
  const connected = useShowStore((s) => s.connected);
  const addToast = useShowStore((s) => s.addToast);
  const fileRef = useRef<HTMLInputElement>(null);

  const exportShow = useCallback(() => {
    window.addEventListener('lites:showExport', (e) => {
      const blob = new Blob([JSON.stringify((e as CustomEvent).detail, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `lites-show-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
    }, { once: true });
    ws.send({ type: 'exportShow' });
  }, [ws]);

  const importShow = async (file: File) => {
    let data;
    try {
      data = JSON.parse(await file.text());
    } catch {
      addToast('error', "That file isn't a lites show. Choose a .json file exported from lites.");
      return;
    }
    const ok = await confirmAction({
      title: 'Replace the current show?',
      body: `Importing ${file.name} replaces every fixture, preset and cue in the current show. The current show is backed up first.`,
      action: 'Replace show',
      danger: true,
    });
    if (ok) ws.send({ type: 'importShow', data });
  };

  const shutDown = async () => {
    const ok = await confirmAction({
      title: 'Shut down lites?',
      body: 'The lites server stops, and nothing can control the lights until someone starts it again on the computer.',
      action: 'Shut down',
      danger: true,
    });
    if (!ok) return;
    const res = await adminPost('/api/shutdown').catch(() => null);
    if (res && !res.ok) addToast('error', "lites didn't shut down. Sign in again, then try once more.");
  };

  return (
    <>
      <Menu.Root>
        <Menu.Trigger asChild>{children}</Menu.Trigger>
        <Menu.Portal>
          <Menu.Content className={css.menu} side={side} align="end" sideOffset={8} collisionPadding={12}>
            <div className={css.note}>{connected ? 'Connected to lites' : 'Reconnecting…'}</div>
            <Menu.Item className={css.item} disabled={!available} onSelect={undo}>
              <Undo2 size={20} />{available ? `Undo ${label ?? ''}` : 'Nothing to undo'}
            </Menu.Item>
            <Menu.Item className={css.item} onSelect={() => useShowStore.getState().openBackups()}><History size={20} />Backups</Menu.Item>
            <Menu.Item className={css.item} onSelect={exportShow}><Download size={20} />Export show</Menu.Item>
            <Menu.Item className={css.item} onSelect={() => fileRef.current?.click()}><Upload size={20} />Import show</Menu.Item>
            <Menu.Separator className={css.separator} />
            <Menu.Item className={`${css.item} ${css.danger}`} onSelect={() => void shutDown()}><Power size={20} />Shut down</Menu.Item>
          </Menu.Content>
        </Menu.Portal>
      </Menu.Root>
      <input
        ref={fileRef} type="file" accept=".json,application/json" hidden
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = ''; // so the same file can be picked again
          if (file) void importShow(file);
        }}
      />
    </>
  );
}

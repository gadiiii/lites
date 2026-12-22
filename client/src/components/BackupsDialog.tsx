/** Dated copies of the show, and the way back to one. Mounted once in App. */
import React, { useEffect } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { useShowStore } from '../store/useShowStore.js';
import type { ShowBackup } from '../types.js';
import type { useWebSocket } from '../ws/useWebSocket.js';
import { confirmAction } from './ConfirmDialog.js';
import css from './backups.module.css';
import overlay from './overlay.module.css';

const REASON: Record<ShowBackup['reason'], string> = {
  auto: 'While editing',
  start: 'When lites started',
  manual: 'Saved by hand',
  import: 'Before an import',
  restore: 'Before a restore',
  damaged: 'Damaged',
};

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

function when(ms: number): string {
  const d = new Date(ms);
  const time = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const yesterday = new Date();
  yesterday.setDate(yesterday.getDate() - 1);
  if (d.toDateString() === new Date().toDateString()) return `Today, ${time}`;
  if (d.toDateString() === yesterday.toDateString()) return `Yesterday, ${time}`;
  return `${d.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' })}, ${time}`;
}

export default function BackupsDialog({ ws }: { ws: ReturnType<typeof useWebSocket> }) {
  const open = useShowStore((s) => s.backupsOpen);
  const notice = useShowStore((s) => s.backupsNotice);
  const backups = useShowStore((s) => s.backups);
  const connected = useShowStore((s) => s.connected);
  const close = useShowStore((s) => s.closeBackups);
  const { send } = ws;

  useEffect(() => {
    if (open && connected) send({ type: 'listBackups' });
  }, [open, connected, send]);

  const restore = async (b: ShowBackup) => {
    if (await confirmAction({
      title: `Go back to ${when(b.createdAt)}?`,
      body: 'Your fixtures, presets and cues go back to how they were then, and the lights on stage may change right away. The current show is backed up first.',
      action: 'Restore',
      danger: true,
    })) send({ type: 'restoreBackup', backupId: b.id });
  };

  return (
    <Dialog.Root open={open} onOpenChange={(o) => { if (!o) close(); }}>
      <Dialog.Portal>
        <Dialog.Overlay className={overlay.scrim} />
        <Dialog.Content className={`${overlay.dialog} ${css.dialog}`}>
          <Dialog.Title className={overlay.title}>Backups</Dialog.Title>
          <Dialog.Description className={`${overlay.body} ${notice ? css.notice : ''}`}>
            {notice ?? 'lites saves a copy when it starts and as you edit.'}
          </Dialog.Description>
          <ul className={css.list} aria-busy={!backups}>
            {backups?.map((b) => (
              <li key={b.id} className={css.row}>
                <div className={css.text}>
                  <strong>{when(b.createdAt)}</strong>
                  <span>{REASON[b.reason]}</span>
                  <span>{plural(b.fixtures, 'light')}, {plural(b.presets, 'preset')}, {plural(b.cues, 'cue')}</span>
                </div>
                <button className={overlay.btn} disabled={!connected} aria-label={`Restore ${when(b.createdAt)}`} onClick={() => void restore(b)}>Restore</button>
              </li>
            ))}
            {backups?.length === 0 && <li className={css.empty}>No backups yet.</li>}
          </ul>
          <div className={overlay.actions}>
            <Dialog.Close className={overlay.btn}>Close</Dialog.Close>
            <button className={`${overlay.btn} ${overlay.confirm}`} disabled={!connected} onClick={() => send({ type: 'createBackup' })}>Back up now</button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

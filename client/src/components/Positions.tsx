/**
 * Positions.tsx — saved aims, shown under the aim pad for the selected
 * moving lights. Tap one to send them there.
 */
import React, { useMemo, useState } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import * as Menu from '@radix-ui/react-dropdown-menu';
import { Crosshair, Ellipsis, Pencil, Plus, Trash2 } from 'lucide-react';
import { useShowStore } from '../store/useShowStore.js';
import type { Position } from '../types.js';
import type { useWebSocket } from '../ws/useWebSocket.js';
import { confirmAction } from './ConfirmDialog.js';
import css from './live.module.css';
import looks from './looks.module.css';
import overlay from './overlay.module.css';

type Ws = ReturnType<typeof useWebSocket>;

const FADES = [[0, 'Snap'], [2000, '2 s'], [5000, '5 s']] as const;

function Chip({ position, movers, fadeMs, ws, onRename }: { position: Position; movers: string[]; fadeMs: number; ws: Ws; onRename: () => void }) {
  const mine = movers.filter((id) => position.aims[id]);
  // As strict as the server's link between a cue and a position, so a lit chip means the cue will follow it
  const there = useShowStore((s) => mine.length > 0 && mine.every((id) => {
    const now = s.fixtureParams[id], aim = position.aims[id];
    return Math.abs(now.pan - aim.pan) < 0.02 && Math.abs(now.tilt - aim.tilt) < 0.02;
  }));
  const lights = `${movers.length} ${movers.length === 1 ? 'light' : 'lights'}`;

  const reaim = async () => {
    if (await confirmAction({
      title: `Re-aim ${position.name}?`,
      body: `It will use where the ${lights} you selected point now. Presets and cues saved at ${position.name} change too.`,
      action: 'Re-aim',
    })) ws.send({ type: 'updatePosition', positionId: position.id, fixtureIds: movers });
  };
  const remove = async () => {
    if (await confirmAction({
      title: `Delete ${position.name}?`,
      body: 'Presets and cues keep their aim. Performer buttons that use it stop working.',
      action: 'Delete position', danger: true,
    })) ws.send({ type: 'deletePosition', positionId: position.id });
  };

  return (
    <div className={css.chip} data-on={there || undefined}>
      <button
        disabled={mine.length === 0} title={mine.length === 0 ? 'Not aimed for these lights yet' : undefined}
        onClick={() => ws.send({ type: 'recallPosition', positionId: position.id, fixtureIds: mine, fadeMs })}
      >{position.name}</button>
      <Menu.Root>
        <Menu.Trigger aria-label={`Options for ${position.name}`}><Ellipsis size={20} aria-hidden /></Menu.Trigger>
        <Menu.Portal>
          <Menu.Content className={overlay.menu} align="end" sideOffset={6} collisionPadding={12}>
            <Menu.Item className={overlay.item} onSelect={() => void reaim()}><Crosshair size={19} />Re-aim to here</Menu.Item>
            <Menu.Item className={overlay.item} onSelect={onRename}><Pencil size={19} />Rename</Menu.Item>
            <Menu.Separator className={overlay.separator} />
            <Menu.Item className={`${overlay.item} ${overlay.danger}`} onSelect={() => void remove()}><Trash2 size={19} />Delete</Menu.Item>
          </Menu.Content>
        </Menu.Portal>
      </Menu.Root>
    </div>
  );
}

function NameDialog({ position, movers, ws, onClose }: { position?: Position; movers: string[]; ws: Ws; onClose: () => void }) {
  const [name, setName] = useState(position?.name ?? '');
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const n = name.trim();
    if (!n) return;
    ws.send(position ? { type: 'updatePosition', positionId: position.id, name: n } : { type: 'addPosition', name: n, fixtureIds: movers });
    onClose();
  };
  return (
    <Dialog.Root open onOpenChange={(open) => { if (!open) onClose(); }}>
      <Dialog.Portal>
        <Dialog.Overlay className={overlay.scrim} />
        <Dialog.Content className={overlay.dialog} aria-describedby={undefined}>
          <form onSubmit={submit}>
            <Dialog.Title className={overlay.title}>{position ? 'Rename position' : 'Save this position'}</Dialog.Title>
            <label className={looks.field}>
              Name
              <input className={looks.input} autoFocus value={name} onChange={(e) => setName(e.target.value)} maxLength={40} placeholder="Pulpit" />
            </label>
            <div className={overlay.actions}>
              <Dialog.Close className={overlay.btn} type="button">Cancel</Dialog.Close>
              <button className={`${overlay.btn} ${overlay.confirm}`} disabled={!name.trim()}>{position ? 'Rename' : 'Save'}</button>
            </div>
          </form>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

export default function Positions({ movers, ws }: { movers: string[]; ws: Ws }) {
  const positions = useShowStore((s) => s.positions);
  const [fadeMs, setFadeMs] = useState(0);
  /** Naming a new position, or renaming one */
  const [naming, setNaming] = useState<Position | 'new' | null>(null);
  const sorted = useMemo(() => Object.values(positions).sort((a, b) => a.createdAt - b.createdAt), [positions]);

  return (
    <div className={css.positions}>
      {sorted.length > 0 && (
        <div className={css.moveTime}>
          <span>Move time</span>
          <div className={css.segments}>
            {FADES.map(([ms, label]) => <button key={ms} aria-pressed={fadeMs === ms} onClick={() => setFadeMs(ms)}>{label}</button>)}
          </div>
        </div>
      )}
      <div className={css.chips}>
        <button className={css.addChip} aria-label="Save position" onClick={() => setNaming('new')}><Plus size={18} aria-hidden />{sorted.length ? 'Save' : 'Save position'}</button>
        {sorted.map((p) => <Chip key={p.id} position={p} movers={movers} fadeMs={fadeMs} ws={ws} onRename={() => setNaming(p)} />)}
      </div>
      {naming && <NameDialog position={naming === 'new' ? undefined : naming} movers={movers} ws={ws} onClose={() => setNaming(null)} />}
    </div>
  );
}

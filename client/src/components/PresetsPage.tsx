/** Presets: tap a picture to put that look on stage. */
import React, { useMemo, useState } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import * as Menu from '@radix-ui/react-dropdown-menu';
import { Ellipsis, Pencil, Plus, RefreshCw, Trash2 } from 'lucide-react';
import { useShowStore } from '../store/useShowStore.js';
import type { Preset } from '../types.js';
import type { useWebSocket } from '../ws/useWebSocket.js';
import type { LookValues } from '../look.js';
import { confirmAction } from './ConfirmDialog.js';
import LookTile, { useIsLive, useLookPicture } from './LookTile.js';
import css from './looks.module.css';
import overlay from './overlay.module.css';

type Ws = ReturnType<typeof useWebSocket>;
type Scope = 'all' | 'selected' | 'custom';
/** What the dialog is for: a new look, or one that exists */
type Editing = { mode: 'save' } | { mode: 'update' | 'rename'; preset: Preset };

function PresetTile({ preset, ws, onEdit }: { preset: Preset; ws: Ws; onEdit: (e: Editing) => void }) {
  const picture = useLookPicture(preset.values);
  const live = useIsLive(preset.values);
  const total = useShowStore((s) => Object.keys(s.fixtures).length);
  const count = Object.keys(preset.values).length;

  const remove = async () => {
    if (await confirmAction({ title: `Delete ${preset.name}?`, body: 'Performer buttons that use it stop working.', action: 'Delete preset', danger: true })) {
      ws.send({ type: 'deletePreset', presetId: preset.id });
    }
  };

  return (
    <div className={`${css.wrap} ${css.withMenu}`}>
      <LookTile
        name={preset.name} picture={picture} live={live}
        sub={live ? 'On stage' : count < total ? `${count} of ${total} lights` : undefined}
        onClick={() => ws.send({ type: 'recallPreset', presetId: preset.id })}
      />
      <Menu.Root>
        <Menu.Trigger className={css.menuBtn} aria-label={`Options for ${preset.name}`}><Ellipsis size={22} aria-hidden /></Menu.Trigger>
        <Menu.Portal>
          <Menu.Content className={overlay.menu} align="end" sideOffset={6} collisionPadding={12}>
            <Menu.Item className={overlay.item} onSelect={() => onEdit({ mode: 'update', preset })}><RefreshCw size={19} />Replace with stage</Menu.Item>
            <Menu.Item className={overlay.item} onSelect={() => onEdit({ mode: 'rename', preset })}><Pencil size={19} />Rename</Menu.Item>
            <Menu.Separator className={overlay.separator} />
            <Menu.Item className={`${overlay.item} ${overlay.danger}`} onSelect={() => void remove()}><Trash2 size={19} />Delete</Menu.Item>
          </Menu.Content>
        </Menu.Portal>
      </Menu.Root>
    </div>
  );
}

function PresetDialog({ editing, ws, onClose }: { editing: Editing; ws: Ws; onClose: () => void }) {
  const fixtures = useShowStore((s) => s.fixtures);
  const live = useShowStore((s) => s.fixtureParams);
  const selection = useShowStore((s) => s.selectedFixtureIds);
  const ids = Object.keys(fixtures);
  const selected = selection.filter((id) => fixtures[id]);

  const old = editing.mode === 'save' ? null : editing.preset;
  // Replacing starts from the lights the preset already covers
  const covered = old ? Object.keys(old.values).filter((id) => fixtures[id]) : [];
  const [name, setName] = useState(old?.name ?? '');
  const [scope, setScope] = useState<Scope>(covered.length > 0 && covered.length < ids.length ? 'custom' : 'all');
  const [custom, setCustom] = useState(() => new Set(covered));

  const fixtureIds = scope === 'all' ? ids : scope === 'selected' ? selected : ids.filter((id) => custom.has(id));
  const values: LookValues = Object.fromEntries(fixtureIds.filter((id) => live[id]).map((id) => [id, live[id]]));
  const picture = useLookPicture(values);
  const ready = editing.mode === 'update' ? fixtureIds.length > 0 : name.trim() !== '' && (editing.mode === 'rename' || fixtureIds.length > 0);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!ready) return;
    if (editing.mode === 'save') ws.send({ type: 'savePreset', name: name.trim(), fixtureIds });
    else if (editing.mode === 'update') ws.send({ type: 'updatePreset', presetId: editing.preset.id, fixtureIds });
    else ws.send({ type: 'renamePreset', presetId: editing.preset.id, name: name.trim() });
    onClose();
  };

  const scopes: [Scope, string][] = [['all', 'All'], ['selected', `Selected (${selected.length})`], ['custom', 'Choose']];
  return (
    <Dialog.Root open onOpenChange={(open) => { if (!open) onClose(); }}>
      <Dialog.Portal>
        <Dialog.Overlay className={overlay.scrim} />
        <Dialog.Content className={overlay.dialog} aria-describedby={undefined}>
          <form onSubmit={submit}>
            <Dialog.Title className={overlay.title}>
              {editing.mode === 'save' ? 'Save this look' : editing.mode === 'rename' ? 'Rename preset' : `Replace ${old?.name} with this?`}
            </Dialog.Title>
            {editing.mode !== 'rename' && <div className={css.preview} style={{ background: picture }} />}
            {editing.mode !== 'update' && (
              <label className={css.field}>
                Name
                <input className={css.input} autoFocus value={name} onChange={(e) => setName(e.target.value)} maxLength={60} />
              </label>
            )}
            {editing.mode !== 'rename' && (
              <>
                <div className={css.field}>Lights to include</div>
                <div className={css.scope}>
                  {scopes.map(([id, label]) => (
                    <button key={id} type="button" aria-pressed={scope === id} disabled={id === 'selected' && selected.length === 0} onClick={() => setScope(id)}>{label}</button>
                  ))}
                </div>
                {scope === 'custom' && (
                  <div className={css.picks}>
                    {ids.map((id) => (
                      <label key={id}>
                        <input
                          type="checkbox" checked={custom.has(id)}
                          onChange={(e) => {
                            const next = new Set(custom);
                            if (e.target.checked) next.add(id); else next.delete(id);
                            setCustom(next);
                          }}
                        />
                        {fixtures[id].name}
                      </label>
                    ))}
                  </div>
                )}
              </>
            )}
            <div className={overlay.actions}>
              <Dialog.Close className={overlay.btn} type="button">Cancel</Dialog.Close>
              <button className={`${overlay.btn} ${overlay.confirm}`} disabled={!ready}>
                {editing.mode === 'save' ? 'Save look' : editing.mode === 'rename' ? 'Rename' : 'Replace'}
              </button>
            </div>
          </form>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

export default function PresetsPage({ ws }: { ws: Ws }) {
  const presets = useShowStore((s) => s.presets);
  const [editing, setEditing] = useState<Editing | null>(null);
  const sorted = useMemo(() => Object.values(presets).sort((a, b) => b.createdAt - a.createdAt), [presets]);

  return (
    <>
      <div className={`${css.grid} ${css.presets}`}>
        <button className={css.add} onClick={() => setEditing({ mode: 'save' })}>
          <Plus size={30} aria-hidden />
          Save this look
        </button>
        {sorted.map((p) => <PresetTile key={p.id} preset={p} ws={ws} onEdit={setEditing} />)}
      </div>
      {editing && <PresetDialog editing={editing} ws={ws} onClose={() => setEditing(null)} />}
    </>
  );
}

/**
 * SimplePageAdmin.tsx
 *
 * Admin editor for the performer-facing Simple Page.
 * Configure the title, column count, and a list of action tiles.
 * Changes are sent to the server via updateSimplePage and broadcast
 * to all connected clients (including the /simple page on the iPad).
 */

import React, { useState, useCallback, useEffect, useRef } from 'react';
import QRCode from 'qrcode';
import { T } from '../theme.js';
import { Btn, Input, Select, Label } from '../ui.js';
import { useShowStore } from '../store/useShowStore.js';
import type { SimpleTile, SimpleTileType, SimplePageConfig } from '../types.js';
import type { useWebSocket } from '../ws/useWebSocket.js';
import { useViewportClass } from '../useViewport.js';
import { ChevronDown, ChevronUp, Plus, Trash2 } from 'lucide-react';
import PerformerTile from './PerformerTile.js';
import looks from './looks.module.css';

interface Props {
  ws: ReturnType<typeof useWebSocket>;
}

const TILE_TYPES: { id: SimpleTileType; label: string; description: string }[] = [
  { id: 'preset',    label: 'Preset',    description: 'Recall a saved preset' },
  { id: 'position',  label: 'Position',  description: 'Aim the moving lights' },
  { id: 'cuelistGo', label: 'Go',   description: 'Advance a cuelist' },
  { id: 'blackout',  label: 'Blackout',  description: 'Toggle blackout' },
  { id: 'flash',     label: 'Flash',     description: 'Bump all fixtures to full' },
  { id: 'scene',     label: 'Scene',     description: 'Set specific fixture values' },
];

const PRESET_COLORS = [
  '#e53935', '#e91e63', '#9c27b0', '#3f51b5',
  '#2196f3', '#00bcd4', '#009688', '#4caf50',
  '#8bc34a', '#ff9800', '#ff5722', '#607d8b',
];

/** Transition fade choices shown for the page default and per-tile override */
const FADE_STEPS: { ms: number; label: string }[] = [
  { ms: 0,    label: 'Instant' },
  { ms: 500,  label: '0.5s fade' },
  { ms: 1000, label: '1s fade' },
  { ms: 2000, label: '2s fade' },
  { ms: 3000, label: '3s fade' },
  { ms: 5000, label: '5s fade' },
];

function newTile(order: number): SimpleTile {
  return {
    id: Math.random().toString(36).slice(2, 10),
    type: 'preset',
    label: 'New button',
    order,
  };
}

// ── QR Code display ───────────────────────────────────────────────────────────

function QrDisplay({ url }: { url: string }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    if (canvasRef.current && url) {
      QRCode.toCanvas(canvasRef.current, url, {
        width: 112,
        margin: 1,
        color: { dark: '#000000', light: '#ffffff' },
      }).catch(() => {/* ignore */});
    }
  }, [url]);
  return (
    <canvas
      ref={canvasRef}
      style={{ borderRadius: 6, display: 'block', flexShrink: 0 }}
    />
  );
}

// ── Main ──────────────────────────────────────────────────────────────────────

export default function SimplePageAdmin({ ws }: Props) {
  const config       = useShowStore((s) => s.simplePageConfig);
  const presets      = useShowStore((s) => s.presets);
  const positions    = useShowStore((s) => s.positions);
  const cuelists     = useShowStore((s) => s.cuelists);
  const [editing, setEditing] = useState<string | null>(null);

  const save = useCallback((next: SimplePageConfig) => {
    ws.send({ type: 'updateSimplePage', config: next });
  }, [ws]);

  const setTitle = (title: string) => save({ ...config, title });
  const setColumns = (columns: 2 | 3 | 4) => save({ ...config, columns });

  const addTile = () => {
    const tile = newTile(config.tiles.length);
    const next = { ...config, tiles: [...config.tiles, tile] };
    save(next);
    setEditing(tile.id);
  };

  const updateTile = (id: string, changes: Partial<SimpleTile>) => {
    const tiles = config.tiles.map((t) => t.id === id ? { ...t, ...changes } : t);
    save({ ...config, tiles });
  };

  const deleteTile = (id: string) => {
    const tiles = config.tiles.filter((t) => t.id !== id).map((t, i) => ({ ...t, order: i }));
    save({ ...config, tiles });
    if (editing === id) setEditing(null);
  };

  const moveTile = (id: string, dir: -1 | 1) => {
    const tiles = [...config.tiles].sort((a, b) => a.order - b.order);
    const idx = tiles.findIndex((t) => t.id === id);
    const target = idx + dir;
    if (target < 0 || target >= tiles.length) return;
    [tiles[idx], tiles[target]] = [tiles[target], tiles[idx]];
    save({ ...config, tiles: tiles.map((t, i) => ({ ...t, order: i })) });
  };

  const sorted = [...config.tiles].sort((a, b) => a.order - b.order);
  const editingTile = sorted.find((t) => t.id === editing) ?? null;

  // A phone can't reach "localhost": when the admin page was opened that way,
  // point the link/QR at the server's LAN address instead.
  const [lan, setLan] = useState<{ ips: string[]; port: number } | null>(null);
  const [ipIdx, setIpIdx] = useState(0);
  useEffect(() => {
    fetch('/api/network').then((r) => r.json()).then(setLan).catch(() => setLan(null));
  }, []);
  const isLoopback = ['localhost', '127.0.0.1', '[::1]'].includes(window.location.hostname);
  const host = isLoopback && lan?.ips.length
    ? `${lan.ips[Math.min(ipIdx, lan.ips.length - 1)]}:${lan.port}`
    : window.location.host;
  const simpleUrl = `${window.location.protocol}//${host}/simple`;
  const phone = useViewportClass() !== 'wide'; // stacked: settings, editor, preview

  return (
    <div style={{ display: 'flex', flexDirection: phone ? 'column' : 'row', height: '100%', overflow: phone ? 'auto' : 'hidden', fontFamily: T.font }}>

      {/* ── Left: config + tile list ─────────────────────────────────────── */}
      <div style={{ width: phone ? '100%' : 340, minWidth: phone ? 0 : 340, borderRight: phone ? 'none' : `1px solid ${T.border}`, display: 'flex', flexDirection: 'column', overflow: phone ? 'visible' : 'hidden', flexShrink: 0 }}>

        {/* Header */}
        <div style={{ padding: '14px 16px', borderBottom: `1px solid ${T.border}`, flexShrink: 0 }}>
          {/* Performer URL + QR code */}
          <div style={{
            background: T.surface2,
            border: `1px solid ${T.border}`,
            borderRadius: T.radiusSm,
            padding: '8px 10px',
            marginBottom: 12,
            display: 'flex',
            gap: 10,
            alignItems: 'flex-start',
          }}>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontSize: 13, fontFamily: T.font, color: T.dim, marginBottom: 3, }}>Address</div>
              <a href={simpleUrl} target="_blank" rel="noreferrer"
                style={{ display: 'block', fontSize: 14, fontFamily: T.font, color: T.text, textDecoration: 'none', wordBreak: 'break-all' }}>
                {simpleUrl}
              </a>
              {isLoopback && lan && lan.ips.length > 1 && (
                <select
                  value={ipIdx}
                  onChange={(e) => setIpIdx(Number(e.target.value))}
                  aria-label="Network address"
                  style={{ display: 'block', marginTop: 6, background: T.surface, color: T.text, border: `1px solid ${T.border2}`, borderRadius: T.radiusSm, fontFamily: T.font, fontSize: 13, padding: '3px 6px' }}
                >
                  {lan.ips.map((ip, i) => <option key={ip} value={i}>{ip}</option>)}
                </select>
              )}
              <div style={{ fontSize: 13, color: T.dim, marginTop: 6 }}>
                {isLoopback && !lan?.ips.length
                  ? 'No network found. Connect this computer to Wi-Fi to use a phone'
                  : 'Scan to open on a phone or tablet on the same network'}
              </div>
            </div>
            <QrDisplay url={simpleUrl} />
          </div>

          {/* Title */}
          <Label as="label">Page title</Label>
          <Input
            value={config.title}
            onChange={(e) => setTitle(e.target.value)}
            style={{ width: '100%', marginBottom: 10, boxSizing: 'border-box' }}
          />

          {/* Columns */}
          <Label>Columns</Label>
          <div style={{ display: 'flex', gap: 6, marginBottom: 10 }}>
            {([2, 3, 4] as const).map((n) => (
              <Btn
                key={n}
                variant={config.columns === n ? 'active' : 'ghost'}
                onClick={() => setColumns(n)}
                style={{ flex: 1 }}
              >{n}</Btn>
            ))}
          </div>

          {/* Default transition — applied to preset/scene tiles unless overridden */}
          <Label as="label">Default transition</Label>
          <Select
            value={String(config.defaultFadeMs ?? 0)}
            onChange={(e) => save({ ...config, defaultFadeMs: Number(e.target.value) })}
            style={{ width: '100%', boxSizing: 'border-box' }}
            title="How preset and scene tiles fade in (per-tile overrides win)"
          >
            {FADE_STEPS.map((f) => (
              <option key={f.ms} value={f.ms}>{f.label}</option>
            ))}
          </Select>
        </div>

        {/* Tile list */}
        <div style={{ flex: 1, overflowY: 'auto', padding: '8px 12px' }}>
          {sorted.length === 0 && (
            <div style={{ color: T.dim, fontSize: 14, textAlign: 'center', marginTop: 24 }}>
              No buttons yet.
            </div>
          )}
          {sorted.map((tile, idx) => (
            <div
              key={tile.id}
              onClick={() => setEditing(editing === tile.id ? null : tile.id)}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 8,
                padding: '7px 10px',
                marginBottom: 4,
                borderRadius: T.radiusSm,
                border: `1px solid ${editing === tile.id ? T.select : T.border}`,
                background: editing === tile.id ? T.selectDim : T.surface2,
                cursor: 'pointer',
              }}
            >
              {/* Color dot */}
              <div style={{ width: 14, height: 14, borderRadius: '50%', background: tile.color ?? 'transparent', flexShrink: 0 }} />
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontSize: 14, color: T.text, fontWeight: 500, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{tile.label}</div>
                <div style={{ fontSize: 13, color: T.dim, fontFamily: T.font }}>{TILE_TYPES.find((t) => t.id === tile.type)?.label}</div>
              </div>
              {/* Move up/down */}
              <Btn size="sm" variant="ghost" onClick={(e) => { e.stopPropagation(); moveTile(tile.id, -1); }} disabled={idx === 0} style={{ padding: '2px 5px' }} aria-label="Move up"><ChevronUp size={18} /></Btn>
              <Btn size="sm" variant="ghost" onClick={(e) => { e.stopPropagation(); moveTile(tile.id, 1); }} disabled={idx === sorted.length - 1} style={{ padding: '2px 5px' }} aria-label="Move down"><ChevronDown size={18} /></Btn>
              <Btn size="sm" variant="ghost" onClick={(e) => { e.stopPropagation(); deleteTile(tile.id); }} style={{ padding: '2px 5px', color: T.danger }} aria-label="Delete button"><Trash2 size={17} /></Btn>
            </div>
          ))}
        </div>

        {/* Add button */}
        <div style={{ padding: '10px 12px', borderTop: `1px solid ${T.border}`, flexShrink: 0 }}>
          <Btn
            variant="ghost"
            onClick={addTile}
            style={{ width: '100%', justifyContent: 'center', border: `1px dashed ${T.border2}`, color: T.textSub }}
          ><Plus size={18} />Add button</Btn>
        </div>
      </div>

      {/* ── Middle: tile editor ──────────────────────────────────────────── */}
      <div style={{ width: phone ? '100%' : 270, flexShrink: 0, borderRight: phone ? 'none' : `1px solid ${T.border}`, overflowY: phone ? 'visible' : 'auto', padding: '16px 14px' }}>
        {editingTile ? (
          <TileEditor
            tile={editingTile}
            presets={presets}
            positions={positions}
            cuelists={cuelists}
            onChange={(changes) => updateTile(editingTile.id, changes)}
          />
        ) : (
          <div style={{ color: T.dim, fontSize: 14, marginTop: 24, textAlign: 'center' }}>
            Pick a button to edit it.
          </div>
        )}
      </div>

      {/* ── Right: live preview ──────────────────────────────────────────── */}
      <div style={{ flex: phone ? 'none' : 1, minWidth: 0, overflowY: phone ? 'visible' : 'auto', padding: 20 }}>
        <div style={{ fontSize: 13, fontFamily: T.font, color: T.dim, marginBottom: 12, }}>
          Preview. Tap a button to edit it.
        </div>
        <div className={looks.grid} style={{ gridTemplateColumns: `repeat(${config.columns}, minmax(0, 1fr))`, maxWidth: 720 }}>
          {sorted.map((tile) => (
            <PerformerTile key={tile.id} tile={tile} send={ws.send} editing={editing === tile.id} onSelect={() => setEditing(tile.id)} />
          ))}
        </div>
      </div>

    </div>
  );
}

// ── Tile editor ───────────────────────────────────────────────────────────────

interface TileEditorProps {
  tile: SimpleTile;
  presets: Record<string, { id: string; name: string }>;
  positions: Record<string, { id: string; name: string }>;
  cuelists: Record<string, { id: string; name: string }>;
  onChange: (changes: Partial<SimpleTile>) => void;
}

function TileEditor({ tile, presets, positions, cuelists, onChange }: TileEditorProps) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <div style={{ fontWeight: 700, fontSize: 14, color: T.text }}>Edit button</div>

      {/* Label */}
      <div>
        <Label as="label">Label</Label>
        <Input value={tile.label} onChange={(e) => onChange({ label: e.target.value })} style={{ width: '100%', boxSizing: 'border-box' }} />
      </div>

      {/* Type */}
      <div>
        <Label as="label">Type</Label>
        <Select
          value={tile.type}
          onChange={(e) => onChange({ type: e.target.value as SimpleTileType })}
          style={{ width: '100%', boxSizing: 'border-box' }}
        >
          {TILE_TYPES.map((t) => (
            <option key={t.id} value={t.id}>{t.label}: {t.description.toLowerCase()}</option>
          ))}
        </Select>
      </div>

      {/* Preset picker */}
      {tile.type === 'preset' && (
        <div>
          <Label as="label">Preset</Label>
          <Select
            value={tile.presetId ?? ''}
            onChange={(e) => onChange({ presetId: e.target.value })}
            style={{ width: '100%', boxSizing: 'border-box' }}
          >
            <option value="">Choose one</option>
            {Object.values(presets).map((p) => (
              <option key={p.id} value={p.id}>{p.name}</option>
            ))}
          </Select>
        </div>
      )}

      {/* Position picker */}
      {tile.type === 'position' && (
        <div>
          <Label as="label">Position</Label>
          <Select
            value={tile.positionId ?? ''}
            onChange={(e) => onChange({ positionId: e.target.value })}
            style={{ width: '100%', boxSizing: 'border-box' }}
          >
            <option value="">{Object.keys(positions).length ? 'Choose one' : 'None yet. Save one on Live'}</option>
            {Object.values(positions).map((p) => (
              <option key={p.id} value={p.id}>{p.name}</option>
            ))}
          </Select>
        </div>
      )}

      {/* Cuelist picker */}
      {tile.type === 'cuelistGo' && (
        <div>
          <Label as="label">Cuelist</Label>
          <Select
            value={tile.cuelistId ?? ''}
            onChange={(e) => onChange({ cuelistId: e.target.value })}
            style={{ width: '100%', boxSizing: 'border-box' }}
          >
            <option value="">Choose one</option>
            {Object.values(cuelists).map((c) => (
              <option key={c.id} value={c.id}>{c.name}</option>
            ))}
          </Select>
        </div>
      )}

      {/* Transition override — only these tiles fade */}
      {(tile.type === 'preset' || tile.type === 'position' || tile.type === 'scene') && (
        <div>
          <Label as="label">Transition</Label>
          <Select
            value={tile.fadeMs === undefined ? 'default' : String(tile.fadeMs)}
            onChange={(e) => onChange({ fadeMs: e.target.value === 'default' ? undefined : Number(e.target.value) })}
            style={{ width: '100%', boxSizing: 'border-box' }}
          >
            <option value="default">Use page default</option>
            {FADE_STEPS.map((f) => (
              <option key={f.ms} value={f.ms}>{f.label}</option>
            ))}
          </Select>
        </div>
      )}

      {/* Color */}
      <div>
        <Label>{tile.type === 'flash' ? 'Button color' : 'Color label'}</Label>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 6 }}>
          {PRESET_COLORS.map((c) => (
            <button
              key={c}
              aria-label={`Color ${c}`}
              aria-pressed={tile.color === c}
              onClick={() => onChange({ color: c })}
              style={{
                width: 36, height: 36, minWidth: 0, minHeight: 0,
                borderRadius: 4,
                background: c,
                border: tile.color === c ? `2px solid ${T.text}` : '2px solid transparent',
                cursor: 'pointer',
                padding: 0,
              }}
            />
          ))}
          <Btn onClick={() => onChange({ color: undefined })} aria-pressed={!tile.color}>None</Btn>
        </div>
        <Input
          type="text"
          value={tile.color ?? ''}
          onChange={(e) => onChange({ color: e.target.value })}
          placeholder="#rrggbb"
          style={{ width: '100%', boxSizing: 'border-box', fontFamily: T.font }}
        />
      </div>
    </div>
  );
}

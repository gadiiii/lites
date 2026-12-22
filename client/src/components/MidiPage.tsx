import React, { useEffect, useState } from 'react';
import { useShowStore } from '../store/useShowStore.js';
import { useShallow } from 'zustand/react/shallow';
import type { MidiMapping, MidiTarget, ClientMessage, OutputDriverConfig, OutputDriverType } from '../types.js';
import { resolveUniverseRoutes, usedUniverses } from '@lites/shared';
import { T } from '../theme.js';
import { Btn, Input, Select, EmptyState } from '../ui.js';

interface MidiPageProps {
  ws: { send: (msg: ClientMessage) => void };
}

const TARGET_TYPES: MidiTarget['type'][] = [
  'fixtureParam', 'preset', 'blackout', 'cueGo', 'masterDimmer',
];

export default function MidiPage({ ws }: MidiPageProps) {
  const {
    midiMappings,
    midiPorts,
    activeMidiPort,
    midiLearnMappingId,
    fixtures,
  } = useShowStore(useShallow((s) => ({
    midiMappings: s.midiMappings,
    midiPorts: s.midiPorts,
    activeMidiPort: s.activeMidiPort,
    midiLearnMappingId: s.midiLearnMappingId,
    fixtures: s.fixtures,
  })));

  useEffect(() => {
    ws.send({ type: 'listMidiPorts' });
  }, [ws]);

  const addMapping = () => {
    ws.send({
      type: 'addMidiMapping',
      label: 'New mapping',
      source: 'cc',
      channel: 0,
      number: 0,
      target: { type: 'masterDimmer' },
    });
  };

  const deleteMapping = (mappingId: string) => {
    ws.send({ type: 'deleteMidiMapping', mappingId });
  };

  const toggleLearn = (mappingId: string) => {
    if (midiLearnMappingId === mappingId) {
      ws.send({ type: 'midiLearnStop' });
    } else {
      ws.send({ type: 'midiLearnStart', mappingId });
    }
  };

  const updateMapping = (mappingId: string, changes: Partial<Omit<MidiMapping, 'id'>>) => {
    ws.send({ type: 'updateMidiMapping', mappingId, changes });
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%', overflow: 'hidden' }}>
      {/* Header */}
      <div style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        padding: '10px 16px',
        borderBottom: `1px solid ${T.border}`,
        flexShrink: 0,
        gap: 12,
      }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <span style={{ fontWeight: 600, color: T.text, fontSize: 14 }}>MIDI input</span>
          <Select
            value={activeMidiPort ?? ''}
            onChange={(e) => ws.send({ type: 'setMidiPort', port: e.target.value || null })}
          >
            <option value="">— No port —</option>
            {midiPorts.map((p) => (
              <option key={p} value={p}>{p}</option>
            ))}
          </Select>
          <Btn variant="ghost" size="sm" onClick={() => ws.send({ type: 'listMidiPorts' })}>
            Refresh
          </Btn>
        </div>
        <Btn variant="primary" size="sm" onClick={addMapping}>+ Add mapping</Btn>
      </div>

      {/* Mapping list */}
      <div style={{ flex: 1, overflowY: 'auto', padding: '8px 16px' }}>
        {midiMappings.length === 0 ? (
          <EmptyState message='No MIDI mappings.' detail='Click "+ Add mapping" to create one.' />
        ) : (
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 14 }}>
            <thead>
              <tr style={{ color: T.muted, borderBottom: `1px solid ${T.border}` }}>
                <th style={thStyle}>Label</th>
                <th style={thStyle}>Source</th>
                <th style={thStyle}>Ch</th>
                <th style={thStyle}>Number</th>
                <th style={thStyle}>Target</th>
                <th style={thStyle}>Learn</th>
                <th style={thStyle} />
              </tr>
            </thead>
            <tbody>
              {midiMappings.map((m) => (
                <MappingRow
                  key={m.id}
                  mapping={m}
                  fixtures={fixtures}
                  isLearning={midiLearnMappingId === m.id}
                  onToggleLearn={() => toggleLearn(m.id)}
                  onDelete={() => deleteMapping(m.id)}
                  onUpdate={(changes) => updateMapping(m.id, changes)}
                />
              ))}
            </tbody>
          </table>
        )}
      </div>

      {/* Output driver panel */}
      <OutputDriverPanel ws={ws} />

      {/* OSC info panel */}
      <OscInfoPanel ws={ws} />
    </div>
  );
}

const thStyle: React.CSSProperties = {
  textAlign: 'left',
  padding: '4px 8px',
  fontWeight: 500,
  fontSize: 13,
};

const tdStyle: React.CSSProperties = {
  padding: '4px 8px',
  verticalAlign: 'middle',
};

interface MappingRowProps {
  mapping: MidiMapping;
  fixtures: Record<string, import('../types.js').FixtureDef>;
  isLearning: boolean;
  onToggleLearn: () => void;
  onDelete: () => void;
  onUpdate: (changes: Partial<Omit<MidiMapping, 'id'>>) => void;
}

function MappingRow({ mapping, fixtures, isLearning, onToggleLearn, onDelete, onUpdate }: MappingRowProps) {
  return (
    <tr style={{ borderBottom: `1px solid ${T.border}`, color: T.text }}>
      <td style={tdStyle}>
        <Input
          value={mapping.label}
          onChange={(e) => onUpdate({ label: e.target.value })}
          style={{ width: 100 }}
        />
      </td>
      <td style={tdStyle}>
        <Select
          value={mapping.source}
          onChange={(e) => onUpdate({ source: e.target.value as 'cc' | 'note' })}
        >
          <option value="cc">CC</option>
          <option value="note">Note</option>
        </Select>
      </td>
      <td style={tdStyle}>
        <Input
          type="number"
          min={0}
          max={15}
          value={mapping.channel}
          onChange={(e) => onUpdate({ channel: Number(e.target.value) })}
          style={{ width: 40 }}
        />
      </td>
      <td style={tdStyle}>
        <Input
          type="number"
          min={0}
          max={127}
          value={mapping.number}
          onChange={(e) => onUpdate({ number: Number(e.target.value) })}
          style={{ width: 50 }}
        />
      </td>
      <td style={tdStyle}>
        <TargetEditor target={mapping.target} fixtures={fixtures} onUpdate={(t) => onUpdate({ target: t })} />
      </td>
      <td style={tdStyle}>
        <Btn variant={isLearning ? 'danger' : 'ghost'} size="sm" onClick={onToggleLearn}>
          {isLearning ? '● LISTENING' : 'Learn'}
        </Btn>
      </td>
      <td style={tdStyle}>
        <Btn variant="ghost" size="sm" style={{ color: T.danger }} onClick={onDelete}>×</Btn>
      </td>
    </tr>
  );
}

function TargetEditor({ target, fixtures, onUpdate }: {
  target: MidiTarget;
  fixtures: Record<string, import('../types.js').FixtureDef>;
  onUpdate: (t: MidiTarget) => void;
}) {
  return (
    <div style={{ display: 'flex', gap: 4, alignItems: 'center', flexWrap: 'wrap' }}>
      <Select
        value={target.type}
        onChange={(e) => onUpdate({ type: e.target.value as MidiTarget['type'] })}
      >
        {TARGET_TYPES.map((t) => (
          <option key={t} value={t}>{t}</option>
        ))}
      </Select>
      {target.type === 'fixtureParam' && (
        <>
          <Select
            value={target.fixtureId ?? ''}
            onChange={(e) => onUpdate({ ...target, fixtureId: e.target.value })}
          >
            <option value="">fixture</option>
            {Object.values(fixtures).map((f) => (
              <option key={f.id} value={f.id}>{f.name}</option>
            ))}
          </Select>
          <Input
            placeholder="param"
            value={target.param ?? ''}
            onChange={(e) => onUpdate({ ...target, param: e.target.value })}
            style={{ width: 60 }}
          />
        </>
      )}
    </div>
  );
}

/** Text field that applies on Enter or blur, so typing doesn't restart the output on every key. */
function CommitInput({ value, onCommit, ...rest }: Omit<React.ComponentProps<typeof Input>, 'value' | 'onChange'> & {
  value: string | number;
  onCommit: (v: string) => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const commit = () => {
    if (draft !== null && draft !== String(value) && (rest.type !== 'number' || draft !== '')) onCommit(draft);
    setDraft(null);
  };
  return (
    <Input
      {...rest}
      value={draft ?? value}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }}
    />
  );
}

/** The settings that belong to one kind of output. */
function OutputFields({ config, universeLabel, onChange }: {
  config: OutputDriverConfig;
  universeLabel: string;
  onChange: (config: OutputDriverConfig) => void;
}) {
  const label: React.CSSProperties = { display: 'flex', alignItems: 'center', gap: 4, fontSize: 13, color: T.muted };
  const clamp = (v: string, min: number, max: number) => Math.min(max, Math.max(min, Math.round(Number(v))));
  switch (config.driver) {
    case 'enttec-usb':
      return (
        <CommitInput
          aria-label="Serial port"
          placeholder="Serial port (e.g. /dev/ttyUSB0)"
          value={config.serialPort ?? ''}
          onCommit={(serialPort) => onChange({ ...config, serialPort })}
          style={{ width: 180 }}
        />
      );
    case 'artnet':
      return (
        <>
          <CommitInput
            aria-label="Art-Net IP address"
            placeholder="IP (e.g. 255.255.255.255)"
            value={config.artnetIp ?? ''}
            onCommit={(ip) => onChange({ ...config, artnetIp: ip.trim() || undefined })}
            style={{ width: 150 }}
          />
          <label style={label}>
            {universeLabel}
            <CommitInput
              type="number" min={0} max={32767}
              value={config.artnetUniverse ?? 0}
              onCommit={(v) => onChange({ ...config, artnetUniverse: clamp(v, 0, 32767) })}
              style={{ width: 72 }}
            />
          </label>
        </>
      );
    case 'sacn':
      return (
        <label style={label}>
          {universeLabel}
          <CommitInput
            type="number" min={1} max={63999}
            value={config.sacnUniverse ?? 1}
            onCommit={(v) => onChange({ ...config, sacnUniverse: clamp(v, 1, 63999) })}
            style={{ width: 72 }}
          />
        </label>
      );
    default:
      return null;
  }
}

const DRIVER_OPTIONS = (
  <>
    <option value="enttec-usb">ENTTEC USB Pro</option>
    <option value="artnet">Art-Net</option>
    <option value="sacn">sACN (E1.31)</option>
    <option value="null">None (headless)</option>
  </>
);

/** Starting point when a universe gets its own output. */
function defaultOutput(driver: OutputDriverType, universe: number): OutputDriverConfig {
  switch (driver) {
    case 'artnet': return { driver, artnetIp: '255.255.255.255', artnetUniverse: universe - 1 };
    case 'sacn': return { driver, sacnUniverse: universe };
    default: return { driver };
  }
}

function describeOutput(c: OutputDriverConfig): string {
  switch (c.driver) {
    case 'artnet': return `Art-Net universe ${c.artnetUniverse ?? 0}`;
    case 'sacn': return `sACN universe ${c.sacnUniverse ?? 1}`;
    case 'enttec-usb': return 'USB Pro';
    default: return 'Not sent';
  }
}

function OutputDriverPanel({ ws }: { ws: { send: (msg: ClientMessage) => void } }) {
  const { config, universeOutputs, status, fixtures } = useShowStore(useShallow((s) => ({
    config: s.outputDriverConfig,
    universeOutputs: s.universeOutputs,
    status: s.outputDriverStatus,
    fixtures: s.fixtures,
  })));

  const routes = resolveUniverseRoutes(config, universeOutputs, usedUniverses(fixtures));
  const multi = routes.length > 1 || routes[0].custom;
  const statusColor = status === 'connected' ? T.success : status === 'error' ? T.danger : T.dim;
  const setMain = (next: OutputDriverConfig) => ws.send({ type: 'setOutputDriver', config: next });
  const row: React.CSSProperties = { display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' };

  return (
    <div style={{
      borderTop: `1px solid ${T.border}`,
      padding: '10px 16px',
      flexShrink: 0,
      display: 'flex',
      flexDirection: 'column',
      gap: 10,
      maxHeight: '45%',
      overflowY: 'auto',
    }}>
      <div style={row}>
        <span style={{ fontWeight: 600, color: T.text, fontSize: 14 }}>DMX output</span>
        <span style={{ width: 7, height: 7, borderRadius: '50%', background: statusColor, flexShrink: 0, display: 'inline-block' }} />
        <Select
          aria-label="Main DMX output"
          value={config.driver}
          onChange={(e) => setMain({ ...config, driver: e.target.value as OutputDriverType })}
        >
          {DRIVER_OPTIONS}
        </Select>
        <OutputFields config={config} universeLabel={multi ? 'First universe' : 'Universe'} onChange={setMain} />
        {status === 'error' && (
          <span role="status" style={{ fontSize: 14, color: T.danger }}>Not connected. Trying again…</span>
        )}
      </div>

      {multi && routes.map((r) => {
        const own = universeOutputs[r.universe];
        const setOwn = (next: OutputDriverConfig | null) =>
          ws.send({ type: 'setUniverseOutput', universe: r.universe, config: next });
        return (
          <div key={r.universe} style={row}>
            <span style={{ fontSize: 14, color: T.textSub, minWidth: 80 }}>Universe {r.universe}</span>
            <Select
              aria-label={`Output for universe ${r.universe}`}
              value={own?.driver ?? 'main'}
              onChange={(e) => setOwn(e.target.value === 'main' ? null : defaultOutput(e.target.value as OutputDriverType, r.universe))}
            >
              <option value="main">Main output</option>
              {DRIVER_OPTIONS}
            </Select>
            {own && <OutputFields config={own} universeLabel="Universe" onChange={setOwn} />}
            {r.problem
              ? <span style={{ fontSize: 13, color: T.danger }}>Not sent. {r.problem}</span>
              : !own && r.config && <span style={{ fontSize: 13, color: T.muted }}>{describeOutput(r.config)}</span>}
          </div>
        );
      })}
    </div>
  );
}

function OscInfoPanel({ ws }: { ws: { send: (msg: ClientMessage) => void } }) {
  const oscConfig = useShowStore((s) => s.oscConfig);

  return (
    <div style={{
      borderTop: `1px solid ${T.border}`,
      padding: '10px 16px',
      flexShrink: 0,
      display: 'flex',
      alignItems: 'center',
      gap: 16,
    }}>
      <span style={{ fontWeight: 600, color: T.text, fontSize: 14 }}>OSC</span>
      <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 14, color: T.muted }}>
        <input
          type="checkbox"
          checked={oscConfig.enabled}
          onChange={(e) => ws.send({ type: 'setOscConfig', config: { ...oscConfig, enabled: e.target.checked } })}
        />
        Enabled
      </label>
      <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 14, color: T.muted }}>
        UDP Port:
        <Input
          type="number"
          min={1}
          max={65535}
          value={oscConfig.port}
          onChange={(e) => ws.send({ type: 'setOscConfig', config: { ...oscConfig, port: Number(e.target.value) } })}
          style={{ width: 70 }}
        />
      </label>
      <span style={{ fontSize: 13, color: T.muted }}>
        Addresses: /lites/fixture/:id/:param &nbsp;|&nbsp; /lites/preset/:id &nbsp;|&nbsp; /lites/master &nbsp;|&nbsp; /lites/blackout &nbsp;|&nbsp; /lites/cuelist/:id/go
      </span>
    </div>
  );
}


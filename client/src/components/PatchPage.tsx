import React, { useState, useMemo } from 'react';
import { T } from '../theme.js';
import { Btn, Input, Select, Label, SubTabBar, EmptyState } from '../ui.js';
import { confirmAction } from './ConfirmDialog.js';
import { useShowStore } from '../store/useShowStore.js';
import type { Group, Mounting, Profile, FixtureDef } from '../types.js';
import OflSearchModal from './OflSearchModal.js';
import type { useWebSocket } from '../ws/useWebSocket.js';
import { useViewportClass } from '../useViewport.js';
import { DMX_CHANNELS, dimsWithColor, isFineChannel, MAX_UNIVERSES } from '@lites/shared';

interface Props { ws: ReturnType<typeof useWebSocket>; }

// ── Overlap detection ─────────────────────────────────────────────────────────
function getOccupiedRanges(
  fixtures: Record<string, FixtureDef>,
  profiles: Record<string, Profile>,
  universe: number,
  excludeId?: string
): Array<{ start: number; end: number; name: string }> {
  return Object.values(fixtures)
    .filter((f) => f.id !== excludeId && (f.universe ?? 1) === universe)
    .map((f) => {
      const p = profiles[f.profileId];
      const ch = p?.channelCount ?? 1;
      return { start: f.address, end: f.address + ch - 1, name: f.name };
    });
}

function hasOverlap(
  addr: number, chCount: number,
  ranges: Array<{ start: number; end: number; name: string }>
): boolean {
  const end = addr + chCount - 1;
  return ranges.some((r) => addr <= r.end && end >= r.start);
}

const MOUNTING: [keyof Mounting, string][] = [
  ['panInvert', 'Flip left and right'], ['tiltInvert', 'Flip up and down'], ['panTiltSwap', 'Swap pan and tilt'],
];

const PROFILE_ROW: React.CSSProperties = { display: 'grid', gridTemplateColumns: '48px minmax(0, 1fr) 60px 30px', gap: 5, alignItems: 'center' };

/** Common layouts to start a profile from */
const TEMPLATES: { id: string; label: string; name: string; channels: string[] }[] = [
  { id: 'par', label: 'RGB with dimmer', name: '', channels: ['dimmer', 'red', 'green', 'blue'] },
  { id: 'mover', label: 'Moving head', name: 'Moving head',
    channels: ['pan', 'panFine', 'tilt', 'tiltFine', 'speed', 'dimmer', 'strobe', 'red', 'green', 'blue', 'white'] },
  { id: 'spot', label: 'Moving head with gobos', name: 'Moving spot',
    channels: ['pan', 'panFine', 'tilt', 'tiltFine', 'speed', 'dimmer', 'strobe', 'colorWheel', 'gobo', 'prism', 'focus'] },
];

// ── Add/Edit Fixture form ─────────────────────────────────────────────────────
function FixtureForm({
  profiles,
  fixtures,
  editFixture,
  onSave,
  onCancel,
}: {
  profiles: Record<string, Profile>;
  fixtures: Record<string, FixtureDef>;
  editFixture?: FixtureDef;
  onSave: (name: string, address: number, profileId: string, universe: number, mounting: Mounting) => void;
  onCancel: () => void;
}) {
  const [name, setName] = useState(editFixture?.name ?? '');
  const [address, setAddress] = useState(editFixture?.address ?? 1);
  const [universe, setUniverse] = useState(editFixture?.universe ?? 1);
  const [profileId, setProfileId] = useState(editFixture?.profileId ?? Object.keys(profiles)[0] ?? '');

  const [mounting, setMounting] = useState<Mounting>({
    panInvert: !!editFixture?.panInvert, tiltInvert: !!editFixture?.tiltInvert, panTiltSwap: !!editFixture?.panTiltSwap,
  });

  const profile = profiles[profileId];
  const moves = !!profile && 'pan' in profile.params && 'tilt' in profile.params;
  const ranges = getOccupiedRanges(fixtures, profiles, universe, editFixture?.id);
  const overlap = profile ? hasOverlap(address, profile.channelCount, ranges) : false;
  const tooHigh = profile ? address + profile.channelCount - 1 > DMX_CHANNELS : false;

  return (
    <div style={{ background: T.surface2, borderRadius: T.radius, padding: 16, marginBottom: 12 }}>
      <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
        <div style={{ flex: 1, minWidth: 120 }}>
          <Label as="span">Name</Label>
          <Input
            style={{ width: '100%', boxSizing: 'border-box' }}
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Wash 1"
          />
        </div>
        <div style={{ width: 90 }}>
          <Label as="span">Universe</Label>
          <Select
            aria-label="Universe"
            style={{ width: '100%', boxSizing: 'border-box' }}
            value={universe}
            onChange={(e) => setUniverse(Number(e.target.value))}
          >
            {Array.from({ length: MAX_UNIVERSES }, (_, i) => <option key={i} value={i + 1}>{i + 1}</option>)}
          </Select>
        </div>
        <div style={{ width: 90 }}>
          <Label as="span">DMX Address</Label>
          <Input
            hasError={overlap || tooHigh}
            style={{ width: '100%', boxSizing: 'border-box' }}
            type="number"
            min={1}
            max={512}
            value={address}
            onChange={(e) => setAddress(Number(e.target.value))}
          />
        </div>
        <div style={{ flex: 1, minWidth: 160 }}>
          <Label as="span">Profile</Label>
          <Select
            style={{ width: '100%', boxSizing: 'border-box' }}
            value={profileId}
            onChange={(e) => setProfileId(e.target.value)}
          >
            {Object.values(profiles).map((p) => (
              <option key={p.id} value={p.id}>{p.name} ({p.channelCount}ch)</option>
            ))}
          </Select>
        </div>
      </div>
      {overlap && (
        <div style={{ color: T.danger, fontSize: 13, marginTop: 6 }}>
          ⚠ Address range overlaps another fixture
        </div>
      )}
      {tooHigh && (
        <div style={{ color: T.danger, fontSize: 13, marginTop: 6 }}>
          This fixture needs {profile.channelCount} channels, so its address can be {DMX_CHANNELS - profile.channelCount + 1} at most
        </div>
      )}
      {profile && (
        <div style={{ color: T.dim, fontSize: 13, fontFamily: T.font, marginTop: 6 }}>
          Channels {address}–{address + profile.channelCount - 1}
          {': '}{Object.entries(profile.params).map(([k, v]) => `${k}@${address + v}`).join(', ')}
        </div>
      )}
      {moves && (
        <fieldset style={{ border: 0, padding: 0, margin: '12px 0 0' }}>
          <legend style={{ padding: 0, fontSize: 13, color: T.muted }}>If it moves the wrong way</legend>
          <div style={{ display: 'flex', gap: '0 20px', flexWrap: 'wrap' }}>
            {MOUNTING.map(([key, label]) => (
              <label key={key} style={{ display: 'flex', alignItems: 'center', gap: 8, minHeight: 44, fontSize: 14, cursor: 'pointer' }}>
                <input type="checkbox" checked={!!mounting[key]} onChange={(e) => setMounting({ ...mounting, [key]: e.target.checked })} />
                {label}
              </label>
            ))}
          </div>
        </fieldset>
      )}
      <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
        <Btn
          variant="primary"
          onClick={() => { if (name && profileId && !overlap && !tooHigh) onSave(name, address, profileId, universe, moves ? mounting : {}); }}
        >
          {editFixture ? 'Save Changes' : 'Add fixture'}
        </Btn>
        <Btn variant="ghost" onClick={onCancel}>Cancel</Btn>
      </div>
    </div>
  );
}

// ── Add/Edit profile form ──────────────────────────────────────────────────────────
function ProfileForm({ editProfile, onSave, onCancel }: {
  editProfile?: Profile;
  onSave: (name: string, channelCount: number, params: Record<string, number>, defaults: Record<string, number>, dimsWithColor?: boolean) => void;
  onCancel: () => void;
}) {
  // Channels are numbered from 1 here, the way fixture manuals do
  const rows = (channels: string[]) => channels.map((key, i) => ({ key, channel: String(i + 1), start: '' }));
  const [name, setName] = useState(editProfile?.name ?? '');
  const [params, setParams] = useState<Array<{ key: string; channel: string; start: string }>>(
    editProfile
      ? Object.entries(editProfile.params).sort(([, a], [, b]) => a - b)
        .map(([key, o]) => ({ key, channel: String(o + 1), start: String(editProfile.defaults?.[key] ?? '') }))
      : rows(TEMPLATES[0].channels),
  );
  const [count, setCount] = useState(editProfile ? String(editProfile.channelCount) : '');

  const [colorDim, setColorDim] = useState(!!editProfile && dimsWithColor(editProfile));
  const [colorDimSet, setColorDimSet] = useState(editProfile?.dimsWithColor !== undefined);

  const last = Math.max(1, ...params.map((p) => Number(p.channel) || 1));
  const channelCount = Math.min(DMX_CHANNELS, Math.max(last, Number(count) || 0)); // some lights have channels you don't use
  const names = params.map((p) => p.key.trim()).filter(Boolean);
  const canColorDim = names.includes('dimmer') && names.includes('red');
  const problem = !name.trim() ? 'Give it a name'
    : new Set(names).size < names.length ? 'Two channels have the same name'
    : new Set(params.map((p) => p.channel)).size < params.length ? 'Two rows use the same channel number' : null;

  const addParam = () => setParams([...params, { key: '', channel: String(last + 1), start: '' }]);
  const removeParam = (i: number) => setParams(params.filter((_, j) => j !== i));
  const updateParam = (i: number, field: 'key' | 'channel' | 'start', val: string) =>
    setParams(params.map((p, j) => j === i ? { ...p, [field]: val } : p));

  const handleSave = () => {
    if (problem) return;
    const paramMap: Record<string, number> = {};
    for (const p of params) {
      if (p.key.trim()) paramMap[p.key.trim()] = Math.max(0, Math.min(DMX_CHANNELS, Number(p.channel) || 1) - 1);
    }
    const defaults: Record<string, number> = {};
    for (const p of params) {
      const key = p.key.trim();
      if (key && p.start !== '' && !isFineChannel(paramMap, key)) defaults[key] = Math.max(0, Math.min(255, Number(p.start) || 0));
    }
    // Sent only once it's a choice, or a known model keeps being recognized by its name
    onSave(name.trim(), channelCount, paramMap, defaults, canColorDim && (colorDimSet || colorDim) ? colorDim : undefined);
  };

  return (
    <div style={{ background: T.surface2, borderRadius: T.radius, padding: 16, marginBottom: 12 }}>
      {!editProfile && (
        <div style={{ marginBottom: 12 }}>
          <Label as="span">Start from</Label>
          <Select
            aria-label="Start from" style={{ width: '100%', boxSizing: 'border-box' }} defaultValue="par"
            onChange={(e) => {
              const t = TEMPLATES.find((x) => x.id === e.target.value)!;
              setParams(rows(t.channels));
              if (!name || TEMPLATES.some((x) => x.name === name)) setName(t.name);
            }}
          >
            {TEMPLATES.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
          </Select>
        </div>
      )}
      <div style={{ marginBottom: 12 }}>
        <Label as="span">Profile name</Label>
        <Input
          style={{ width: '100%', boxSizing: 'border-box' }}
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="RGB + Dimmer"
        />
      </div>
      <div style={{ display: 'grid', gap: 6 }}>
        <div style={{ ...PROFILE_ROW, fontSize: 13, color: T.muted }}><span>Ch.</span><span>Controls</span><span>Starts at</span></div>
        {params.map((p, i) => (
          <div key={i} style={PROFILE_ROW}>
            <Input
              aria-label={`Channel number, row ${i + 1}`} style={{ width: '100%', boxSizing: 'border-box', paddingInline: 7 }}
              type="number"
              min={1}
              max={DMX_CHANNELS}
              value={p.channel}
              onChange={(e) => updateParam(i, 'channel', e.target.value)}
            />
            <Input
              aria-label={`What channel ${p.channel} controls`} style={{ width: '100%', boxSizing: 'border-box', paddingInline: 7 }}
              value={p.key}
              onChange={(e) => updateParam(i, 'key', e.target.value)}
              placeholder="param name"
            />
            <Input
              aria-label={`Starting value of channel ${p.channel}`} style={{ width: '100%', boxSizing: 'border-box', paddingInline: 7 }}
              type="number"
              min={0}
              max={255}
              value={p.start}
              placeholder={p.key === 'pan' || p.key === 'tilt' ? 'mid' : '0'}
              disabled={p.key === 'panFine' || p.key === 'tiltFine'}
              onChange={(e) => updateParam(i, 'start', e.target.value)}
            />
            <Btn variant="ghost" size="sm" aria-label={`Remove channel ${p.channel}`} style={{ color: T.danger, padding: 0 }} onClick={() => removeParam(i)}>✕</Btn>
          </div>
        ))}
      </div>
      <Btn variant="ghost" style={{ marginTop: 8 }} onClick={addParam}>+ Add channel</Btn>
      <div style={{ color: T.dim, fontSize: 13, fontFamily: T.font, marginTop: 6 }}>
        Lights you add start at these values. If a light stays dark at full, its shutter may be closed: raise where strobe starts.
      </div>
      <label style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 10, fontSize: 14 }}>
        Channels in total
        <Input type="number" min={last} max={DMX_CHANNELS} style={{ width: 72 }} value={count} placeholder={String(last)} onChange={(e) => setCount(e.target.value)} />
      </label>
      {canColorDim && (
        <label style={{ display: 'flex', alignItems: 'center', gap: 10, minHeight: 44, marginTop: 6, fontSize: 14 }}>
          <input
            type="checkbox" checked={colorDim} style={{ width: 20, height: 20, flexShrink: 0 }}
            onChange={(e) => { setColorDim(e.target.checked); setColorDimSet(true); }}
          />
          Dim using the colors. Turn this on if the light changes color but ignores the dimmer.
        </label>
      )}
      {problem && names.length > 0 && <div role="status" style={{ marginTop: 8, fontSize: 13, color: T.danger }}>{problem}</div>}
      <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
        <Btn variant="primary" onClick={handleSave} disabled={!!problem}>{editProfile ? 'Save changes' : 'Add profile'}</Btn>
        <Btn variant="ghost" onClick={onCancel}>Cancel</Btn>
      </div>
    </div>
  );
}

// ── Main PatchPage ────────────────────────────────────────────────────────────
export default function PatchPage({ ws }: Props) {
  const compact = useViewportClass() !== 'wide';
  const profiles = useShowStore((s) => s.profiles);
  const fixtures = useShowStore((s) => s.fixtures);
  const fixturePositions = useShowStore((s) => s.fixturePositions);
  const groups = useShowStore((s) => s.groups);

  const [showAddFixture, setShowAddFixture] = useState(false);
  const [editFixtureId, setEditFixtureId] = useState<string | null>(null);
  const [showAddProfile, setShowAddProfile] = useState(false);
  const [editProfileId, setEditProfileId] = useState<string | null>(null);
  const [showOfl, setShowOfl] = useState(false);
  const [rightTab, setRightTab] = useState<'fixtures' | 'groups'>('fixtures');

  const sortedFixtures = useMemo(
    () => Object.values(fixtures).sort((a, b) => (a.universe ?? 1) - (b.universe ?? 1) || a.address - b.address),
    [fixtures]
  );

  const handleAddFixture = (name: string, address: number, profileId: string, universe: number, mounting: Mounting) => {
    ws.send({ type: 'addFixture', name, address, universe, profileId, ...mounting });
    setShowAddFixture(false);
  };

  const handleUpdateFixture = (fixtureId: string, name: string, address: number, profileId: string, universe: number, mounting: Mounting) => {
    const f = fixtures[fixtureId];
    const changes: Record<string, unknown> = {};
    if (name !== f.name) changes.name = name;
    if (address !== f.address) changes.address = address;
    if (universe !== (f.universe ?? 1)) changes.universe = universe;
    if (profileId !== f.profileId) changes.profileId = profileId;
    for (const [key] of MOUNTING) if (key in mounting && !!mounting[key] !== !!f[key]) changes[key] = !!mounting[key];
    if (Object.keys(changes).length > 0) {
      ws.send({ type: 'updateFixture', fixtureId, changes });
    }
    setEditFixtureId(null);
  };

  const handleDeleteFixture = async (fixtureId: string) => {
    if (await confirmAction({ title: `Delete ${fixtures[fixtureId]?.name}?`, action: 'Delete fixture', danger: true })) {
      ws.send({ type: 'deleteFixture', fixtureId });
    }
  };

  const handleSaveProfile = (name: string, channelCount: number, params: Record<string, number>, defaults: Record<string, number>, dimsWithColor?: boolean) => {
    const profile = { name, channelCount, params, defaults, dimsWithColor };
    if (editProfileId) ws.send({ type: 'updateProfile', profileId: editProfileId, changes: profile });
    else ws.send({ type: 'addProfile', ...profile });
    setShowAddProfile(false);
    setEditProfileId(null);
  };

  const handleDeleteProfile = async (profileId: string) => {
    const p = profiles[profileId];
    if (await confirmAction({ title: `Delete the ${p?.name} profile?`, action: 'Delete profile', danger: true })) {
      ws.send({ type: 'deleteProfile', profileId });
    }
  };

  const colHead: React.CSSProperties = {
    color: T.dim,
    fontSize: 13,
    fontFamily: T.font,

    padding: '6px 12px',
    borderBottom: `1px solid ${T.border}`,
    textAlign: 'left',
  };

  const cell: React.CSSProperties = {
    padding: '8px 12px',
    borderBottom: `1px solid ${T.border}`,
    verticalAlign: 'middle',
  };

  const rightTabs: { id: 'fixtures' | 'groups'; label: string }[] = [
    { id: 'fixtures', label: `Fixtures (${sortedFixtures.length})` },
    { id: 'groups',   label: `Groups (${Object.keys(groups).length})` },
  ];

  const rightToolbar = rightTab === 'fixtures' ? (
    <Btn variant="primary" size="sm" onClick={() => { setShowAddFixture(!showAddFixture); setEditFixtureId(null); }}>
      + Add fixture
    </Btn>
  ) : (
    <Btn variant="primary" size="sm" onClick={() => ws.send({ type: 'addGroup', name: 'New Group', fixtureIds: [] })}>
      + Add group
    </Btn>
  );

  return (
    <div style={{ display: 'flex', flexDirection: compact ? 'column-reverse' : 'row', height: '100%', overflow: 'hidden' }}>
      {/* ── Left: Profiles (below the patch on compact screens) ── */}
      <div style={{
        width: compact ? '100%' : 320,
        maxHeight: compact ? '38%' : undefined,
        flexShrink: 0,
        borderRight: compact ? 'none' : `1px solid ${T.border}`,
        borderTop: compact ? `1px solid ${T.border}` : 'none',
        display: 'flex',
        flexDirection: 'column',
        overflow: 'hidden',
      }}>
        <div style={{
          padding: '10px 16px',
          borderBottom: `1px solid ${T.border}`,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
        }}>
          <span style={{ fontFamily: T.font, fontSize: 13, color: T.muted, }}>
            Profiles
          </span>
          <div style={{ display: 'flex', gap: 6 }}>
            <Btn variant="ghost" size="sm" onClick={() => setShowOfl(true)}>Import OFL</Btn>
            <Btn variant="primary" size="sm" onClick={() => { setShowAddProfile(!showAddProfile); setEditProfileId(null); }}>+ New</Btn>
          </div>
        </div>

        <div style={{ flex: 1, overflowY: 'auto', padding: 12 }}>
          {showAddProfile && (
            <ProfileForm
              onSave={handleSaveProfile}
              onCancel={() => setShowAddProfile(false)}
            />
          )}

          {Object.values(profiles).length === 0 ? (
            <EmptyState message="No profiles defined." />
          ) : (
            Object.values(profiles).map((p) => {
              const inUse = Object.values(fixtures).some((f) => f.profileId === p.id);
              if (editProfileId === p.id) {
                return <ProfileForm key={p.id} editProfile={p} onSave={handleSaveProfile} onCancel={() => setEditProfileId(null)} />;
              }
              return (
                <div key={p.id} style={{
                  background: T.surface,
                  borderRadius: T.radiusSm,
                  padding: '10px 12px',
                  marginBottom: 8,
                  border: `1px solid ${T.border}`,
                }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
                    <div>
                      <div style={{ fontWeight: 500, fontSize: 14, color: T.text }}>{p.name}</div>
                      <div style={{ fontFamily: T.font, fontSize: 13, color: T.dim, marginTop: 2 }}>
                        {p.channelCount} channels: {Object.entries(p.params).sort(([, a], [, b]) => a - b).map(([k, v]) => `${v + 1} ${k}`).join(', ')}
                      </div>
                    </div>
                    <div style={{ display: 'flex', gap: 6, flexShrink: 0, marginLeft: 8 }}>
                    <Btn size="sm" onClick={() => { setEditProfileId(p.id); setShowAddProfile(false); }}>Edit</Btn>
                    <Btn
                      variant="danger"
                      size="sm"
                      style={{ opacity: inUse ? 0.4 : 1 }}
                      onClick={() => !inUse && handleDeleteProfile(p.id)}
                      title={inUse ? 'In use by a fixture' : 'Delete profile'}
                    >
                      Delete
                    </Btn>
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>

      {/* ── Right: Fixtures / Groups ── */}
      <div style={{ flex: 1, display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
        <SubTabBar
          tabs={rightTabs}
          active={rightTab}
          onChange={setRightTab}
          toolbar={rightToolbar}
        />

        {rightTab === 'groups' && (
          <GroupsPanel groups={groups} fixtures={fixtures} ws={ws} />
        )}

        <div style={{ flex: 1, overflowY: 'auto', padding: 12, display: rightTab === 'fixtures' ? 'block' : 'none' }}>
          {showAddFixture && (
            <FixtureForm
              profiles={profiles}
              fixtures={fixtures}
              onSave={handleAddFixture}
              onCancel={() => setShowAddFixture(false)}
            />
          )}

          {sortedFixtures.length === 0 && !showAddFixture ? (
            <EmptyState message='No fixtures patched.' detail='Click "+ Add fixture" to get started.' />
          ) : (
            <table style={{ width: '100%', borderCollapse: 'collapse' }}>
              <thead>
                <tr>
                  <th style={colHead}>Address</th>
                  <th style={colHead}>Name</th>
                  <th style={colHead}>Profile</th>
                  <th style={colHead}>Channels</th>
                  {!compact && <th style={colHead}>Position</th>}
                  <th style={{ ...colHead, textAlign: 'right' }}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {sortedFixtures.map((f) => {
                  const profile = profiles[f.profileId];
                  const pos = fixturePositions[f.id];
                  const chEnd = profile ? f.address + profile.channelCount - 1 : f.address;

                  if (editFixtureId === f.id) {
                    return (
                      <tr key={f.id}>
                        <td colSpan={compact ? 5 : 6} style={{ ...cell, padding: 0 }}>
                          <FixtureForm
                            profiles={profiles}
                            fixtures={fixtures}
                            editFixture={f}
                            onSave={(...edits) => handleUpdateFixture(f.id, ...edits)}
                            onCancel={() => setEditFixtureId(null)}
                          />
                        </td>
                      </tr>
                    );
                  }

                  return (
                    <tr key={f.id} style={{ background: T.bg }}>
                      <td style={{ ...cell, fontFamily: T.font, color: T.text, fontSize: 14 }}>
                        {(f.universe ?? 1) > 1 && <span style={{ color: T.muted }}>U{f.universe} </span>}{f.address}
                      </td>
                      <td style={{ ...cell, fontWeight: 500 }}>{f.name}</td>
                      <td style={{ ...cell, color: T.muted, fontSize: 14 }}>
                        {profile?.name ?? <span style={{ color: T.danger }}>Missing!</span>}
                      </td>
                      <td style={{ ...cell, fontFamily: T.font, color: T.dim, fontSize: 13 }}>
                        {f.address}–{chEnd} ({profile?.channelCount ?? '?'}ch)
                      </td>
                      {!compact && (
                        <td style={{ ...cell, fontFamily: T.font, color: T.dim, fontSize: 13 }}>
                          {pos ? `${Math.round(pos.x)}, ${Math.round(pos.y)}` : '–'}
                        </td>
                      )}
                      <td style={{ ...cell, textAlign: 'right' }}>
                        <div style={{ display: 'flex', gap: 6, justifyContent: 'flex-end' }}>
                          <Btn size="sm" variant="ghost" onClick={() => { setEditFixtureId(f.id); setShowAddFixture(false); }}>Edit</Btn>
                          <Btn size="sm" variant="danger" onClick={() => handleDeleteFixture(f.id)}>Delete</Btn>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      </div>

      {showOfl && (
        <OflSearchModal
          onImport={(profile) => {
            ws.send({ type: 'addProfile', name: profile.name, channelCount: profile.channelCount, params: profile.params, defaults: profile.defaults });
          }}
          onClose={() => setShowOfl(false)}
        />
      )}
    </div>
  );
}

// ── Groups Panel ──────────────────────────────────────────────────────────────
function GroupsPanel({ groups, fixtures, ws }: {
  groups: Record<string, Group>;
  fixtures: Record<string, FixtureDef>;
  ws: ReturnType<typeof useWebSocket>;
}) {
  const [editGroupId, setEditGroupId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const sortedGroups = Object.values(groups).sort((a, b) => a.name.localeCompare(b.name));
  const fixtureList = Object.values(fixtures).sort((a, b) => (a.universe ?? 1) - (b.universe ?? 1) || a.address - b.address);

  return (
    <div style={{ flex: 1, overflowY: 'auto', padding: 12 }}>
      {sortedGroups.length === 0 ? (
        <EmptyState message='No groups defined.' detail='Click "+ Add group" to create one.' />
      ) : (
        sortedGroups.map((g) => (
          <div key={g.id} style={{
            background: T.surface,
            border: `1px solid ${T.border}`,
            borderRadius: T.radiusSm,
            padding: '10px 12px',
            marginBottom: 8,
          }}>
            {editGroupId === g.id ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                <Input
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                  style={{ width: '100%' }}
                  autoFocus
                />
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                  {fixtureList.map((f) => {
                    const included = g.fixtureIds.includes(f.id);
                    return (
                      <Btn
                        key={f.id}
                        variant={included ? 'active' : 'ghost'}
                        size="sm"
                        onClick={() => {
                          const newIds = included
                            ? g.fixtureIds.filter((id) => id !== f.id)
                            : [...g.fixtureIds, f.id];
                          ws.send({ type: 'updateGroup', groupId: g.id, changes: { fixtureIds: newIds } });
                        }}
                      >
                        {f.name}
                      </Btn>
                    );
                  })}
                </div>
                <div style={{ display: 'flex', gap: 6 }}>
                  <Btn variant="primary" onClick={() => {
                    ws.send({ type: 'updateGroup', groupId: g.id, changes: { name: editName } });
                    setEditGroupId(null);
                  }}>
                    Save
                  </Btn>
                  <Btn variant="ghost" onClick={() => setEditGroupId(null)}>Cancel</Btn>
                </div>
              </div>
            ) : (
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
                <div>
                  <div style={{ fontWeight: 500, fontSize: 14, color: T.text }}>{g.name}</div>
                  <div style={{ fontSize: 13, color: T.muted, marginTop: 2 }}>
                    {g.fixtureIds.length === 0
                      ? 'No fixtures'
                      : g.fixtureIds.map((id) => fixtures[id]?.name ?? id).join(', ')}
                  </div>
                </div>
                <div style={{ display: 'flex', gap: 6 }}>
                  <Btn variant="ghost" size="sm" onClick={() => { setEditGroupId(g.id); setEditName(g.name); }}>
                    Edit
                  </Btn>
                  <Btn variant="danger" size="sm" onClick={async () => {
                    if (await confirmAction({ title: `Delete the ${g.name} group?`, body: 'The fixtures in it stay patched.', action: 'Delete group', danger: true })) {
                      ws.send({ type: 'deleteGroup', groupId: g.id });
                    }
                  }}>
                    Delete
                  </Btn>
                </div>
              </div>
            )}
          </div>
        ))
      )}
    </div>
  );
}

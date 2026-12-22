import React, { useState, useMemo } from 'react';
import { T } from '../theme.js';
import { Btn, Input, Select, Label, SubTabBar, EmptyState } from '../ui.js';
import { confirmAction } from './ConfirmDialog.js';
import { useShowStore } from '../store/useShowStore.js';
import type { Group, Profile, FixtureDef } from '../types.js';
import OflSearchModal from './OflSearchModal.js';
import type { useWebSocket } from '../ws/useWebSocket.js';
import { useViewportClass } from '../useViewport.js';
import { DMX_CHANNELS, MAX_UNIVERSES } from '@lites/shared';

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
  onSave: (name: string, address: number, profileId: string, universe: number) => void;
  onCancel: () => void;
}) {
  const [name, setName] = useState(editFixture?.name ?? '');
  const [address, setAddress] = useState(editFixture?.address ?? 1);
  const [universe, setUniverse] = useState(editFixture?.universe ?? 1);
  const [profileId, setProfileId] = useState(editFixture?.profileId ?? Object.keys(profiles)[0] ?? '');

  const profile = profiles[profileId];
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
      <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
        <Btn
          variant="primary"
          onClick={() => { if (name && profileId && !overlap && !tooHigh) onSave(name, address, profileId, universe); }}
        >
          {editFixture ? 'Save Changes' : 'Add fixture'}
        </Btn>
        <Btn variant="ghost" onClick={onCancel}>Cancel</Btn>
      </div>
    </div>
  );
}

// ── Add profile form ──────────────────────────────────────────────────────────
function ProfileForm({ onSave, onCancel }: {
  onSave: (name: string, channelCount: number, params: Record<string, number>) => void;
  onCancel: () => void;
}) {
  const [name, setName] = useState('');
  const [params, setParams] = useState<Array<{ key: string; offset: string }>>([
    { key: 'dimmer', offset: '0' },
    { key: 'red', offset: '1' },
    { key: 'green', offset: '2' },
    { key: 'blue', offset: '3' },
  ]);

  const channelCount = Math.max(...params.map((p) => Number(p.offset) || 0)) + 1;

  const addParam = () => setParams([...params, { key: '', offset: String(params.length) }]);
  const removeParam = (i: number) => setParams(params.filter((_, j) => j !== i));
  const updateParam = (i: number, field: 'key' | 'offset', val: string) =>
    setParams(params.map((p, j) => j === i ? { ...p, [field]: val } : p));

  const handleSave = () => {
    if (!name) return;
    const paramMap: Record<string, number> = {};
    for (const p of params) {
      if (p.key) paramMap[p.key] = Number(p.offset) || 0;
    }
    onSave(name, channelCount, paramMap);
  };

  return (
    <div style={{ background: T.surface2, borderRadius: T.radius, padding: 16, marginBottom: 12 }}>
      <div style={{ marginBottom: 12 }}>
        <Label as="span">Profile name</Label>
        <Input
          style={{ width: 200, boxSizing: 'border-box' }}
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="RGB + Dimmer"
        />
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
        {params.map((p, i) => (
          <div key={i} style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            <Input
              style={{ width: 120 }}
              value={p.key}
              onChange={(e) => updateParam(i, 'key', e.target.value)}
              placeholder="param name"
            />
            <span style={{ color: T.dim, fontSize: 14 }}>at offset</span>
            <Input
              style={{ width: 60 }}
              type="number"
              min={0}
              max={511}
              value={p.offset}
              onChange={(e) => updateParam(i, 'offset', e.target.value)}
            />
            <Btn variant="ghost" size="sm" style={{ color: T.danger }} onClick={() => removeParam(i)}>✕</Btn>
          </div>
        ))}
      </div>
      <Btn variant="ghost" style={{ marginTop: 8 }} onClick={addParam}>+ Add channel</Btn>
      <div style={{ color: T.dim, fontSize: 13, fontFamily: T.font, marginTop: 6 }}>
        {channelCount} channel{channelCount !== 1 ? 's' : ''}
      </div>
      <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
        <Btn variant="primary" onClick={handleSave}>Add profile</Btn>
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
  const [showOfl, setShowOfl] = useState(false);
  const [rightTab, setRightTab] = useState<'fixtures' | 'groups'>('fixtures');

  const sortedFixtures = useMemo(
    () => Object.values(fixtures).sort((a, b) => (a.universe ?? 1) - (b.universe ?? 1) || a.address - b.address),
    [fixtures]
  );

  const handleAddFixture = (name: string, address: number, profileId: string, universe: number) => {
    ws.send({ type: 'addFixture', name, address, universe, profileId });
    setShowAddFixture(false);
  };

  const handleUpdateFixture = (fixtureId: string, name: string, address: number, profileId: string, universe: number) => {
    const f = fixtures[fixtureId];
    const changes: Record<string, unknown> = {};
    if (name !== f.name) changes.name = name;
    if (address !== f.address) changes.address = address;
    if (universe !== (f.universe ?? 1)) changes.universe = universe;
    if (profileId !== f.profileId) changes.profileId = profileId;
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

  const handleAddProfile = (name: string, channelCount: number, params: Record<string, number>) => {
    ws.send({ type: 'addProfile', name, channelCount, params });
    setShowAddProfile(false);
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
            <Btn variant="primary" size="sm" onClick={() => setShowAddProfile(!showAddProfile)}>+ New</Btn>
          </div>
        </div>

        <div style={{ flex: 1, overflowY: 'auto', padding: 12 }}>
          {showAddProfile && (
            <ProfileForm
              onSave={handleAddProfile}
              onCancel={() => setShowAddProfile(false)}
            />
          )}

          {Object.values(profiles).length === 0 ? (
            <EmptyState message="No profiles defined." />
          ) : (
            Object.values(profiles).map((p) => {
              const inUse = Object.values(fixtures).some((f) => f.profileId === p.id);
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
                        {p.channelCount} channels: {Object.entries(p.params).map(([k, v]) => `${k}:${v}`).join(', ')}
                      </div>
                    </div>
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
                            onSave={(name, address, profileId, universe) => handleUpdateFixture(f.id, name, address, profileId, universe)}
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
            ws.send({ type: 'addProfile', name: profile.name, channelCount: profile.channelCount, params: profile.params });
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

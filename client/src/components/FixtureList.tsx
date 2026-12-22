/**
 * FixtureList.tsx
 * Panel over the stage — lists all patched fixtures with current colour swatch,
 * dimmer %, and address badge. Click to select.
 */
import React from 'react';
import { T } from '../theme.js';
import { fixtureLight, rgb } from '../light.js';
import { Label, Btn } from '../ui.js';
import { useShowStore } from '../store/useShowStore.js';
import { useCallback, useMemo } from 'react';
import { GripVertical } from 'lucide-react';
import { useCoarsePointer } from '../useViewport.js';

interface Props {
  onClose: () => void;
  /** Distance from the top of the stage, below any floating bar */
  top: number;
}

export default function FixtureList({ onClose, top }: Props) {
  const coarse = useCoarsePointer();
  const fixtures = useShowStore((s) => s.fixtures);
  const profiles = useShowStore((s) => s.profiles);
  const selectedIds = useShowStore((s) => s.selectedFixtureIds);
  const setSelected = useShowStore((s) => s.setSelectedFixture);
  const toggleSelected = useShowStore((s) => s.toggleFixtureSelection);
  const blackout = useShowStore((s) => s.blackout);

  // Stable across renders so memoised rows don't re-render on selection churn
  // Touch has no Shift key: each tap adds or removes that fixture.
  const handleSelect = useCallback((id: string, e: React.MouseEvent) => {
    if (e.shiftKey || coarse) {
      toggleSelected(id);
    } else {
      const sel = useShowStore.getState().selectedFixtureIds;
      setSelected(sel.length === 1 && sel[0] === id ? null : id);
    }
  }, [toggleSelected, setSelected, coarse]);

  const ids = useMemo(() => Object.keys(fixtures), [fixtures]);
  const rowPad = coarse ? 12 : 8;

  return (
    <aside
      style={{
        position: 'absolute', left: 12, top: top + 4, bottom: 12, zIndex: 7,
        width: 'min(320px, calc(100% - 24px))',
        background: T.surface,
        border: `1px solid ${T.border}`,
        borderRadius: 20,
        boxShadow: T.shadow.lg,
        display: 'flex',
        flexDirection: 'column',
        overflow: 'hidden',
      }}
    >
      {/* Header */}
      <div
        style={{
          padding: '14px 14px 12px',
          borderBottom: `1px solid ${T.border}`,
          flexShrink: 0,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <strong style={{ flex: 1, fontSize: 18 }}>Fixtures</strong>
          <Btn size="sm" onClick={() => setSelected(null)}>Select none</Btn>
          <Btn size="sm" onClick={onClose}>Close</Btn>
        </div>
        <div style={{ fontFamily: T.font, fontSize: 14, color: T.dim, marginTop: 4 }}>{coarse ? 'Tap lights to add or remove them' : 'Shift-click to pick several. Drag onto the stage to place.'}</div>
      </div>

      {/* Fixture rows */}
      <div style={{ flex: 1, overflowY: 'auto' }}>
        {ids.length === 0 && (
          <div
            style={{
              padding: '20px 14px',
              fontFamily: T.font,
              fontSize: 13,
              color: T.dim,
              textAlign: 'center',
            }}
          >
            No fixtures patched
          </div>
        )}
        {ids.map((id) => (
          <FixtureRow
            key={id}
            fixtureId={id}
            selected={selectedIds.includes(id)}
            blackout={blackout}
            fixture={fixtures[id]}
            profile={profiles[fixtures[id]?.profileId]}
            onSelect={handleSelect}
            pad={rowPad}
          />
        ))}
      </div>
    </aside>
  );
}

// ── Individual row ────────────────────────────────────────────────────────────

interface RowProps {
  fixtureId: string;
  selected: boolean;
  blackout: boolean;
  fixture: import('../types.js').FixtureDef;
  profile: import('../types.js').Profile | undefined;
  onSelect: (id: string, e: React.MouseEvent) => void;
  pad: number;
}

/**
 * Each row subscribes to its own fixture's params, so a live update for one
 * fixture (effects/fades stream at ~10Hz) re-renders one row, not the list.
 */
const FixtureRow = React.memo(function FixtureRow({ fixtureId, selected, blackout, fixture, profile, onSelect, pad }: RowProps) {
  const params = useShowStore((s) => s.fixtureParams[fixtureId]);
  const raw = params ?? { dimmer: 0, red: 0, green: 0, blue: 0 };
  // Fixtures without a dimmer channel (plain RGB) are at full intensity
  const p = { ...raw, dimmer: profile && profile.params['dimmer'] === undefined ? 255 : (raw.dimmer ?? 0) };
  const dimmerPct = Math.round((p.dimmer / 255) * 100);
  const chEnd = fixture.address + (profile?.channelCount ?? 1) - 1;

  // Swatch colour — black out when blackout active
  const swatchColor = rgb(fixtureLight(params, profile, blackout));

  return (
    <div
      onClick={(e) => onSelect(fixtureId, e)}
      draggable
      onDragStart={(e) => {
        e.dataTransfer.setData('lites/fixture-id', fixtureId);
        e.dataTransfer.effectAllowed = 'move';
      }}
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: 10,
        padding: `${pad}px 14px`,
        cursor: 'grab',
        background: selected ? T.selectDim : 'transparent',
        transition: 'background 0.1s',
      }}
    >
      {/* Drag handle */}
      <span
        title="Drag to position on stage"
        style={{ color: T.dim, fontSize: 13, flexShrink: 0, lineHeight: 1, userSelect: 'none' }}
      ><GripVertical size={16} aria-hidden /></span>
      {/* Colour swatch */}
      <div
        style={{
          width: 16,
          height: 16,
          borderRadius: '50%',
          background: swatchColor,
          border: `1px solid ${T.border2}`,
          flexShrink: 0,
        }}
      />

      {/* Name */}
      <span
        style={{
          fontFamily: T.font,
          fontSize: 16,
          color: selected ? T.text : T.textSub,
          flex: 1,
          overflow: 'hidden',
          textOverflow: 'ellipsis',
          whiteSpace: 'nowrap',
        }}
      >
        {fixture.name}
      </span>

      {/* Right side: dimmer % + address badge */}
      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 2 }}>
        <span
          style={{
            fontFamily: T.font,
            fontSize: 13,
            color: blackout ? T.dim : (p.dimmer > 0 ? T.muted : T.dim),
          }}
        >
          {blackout ? '0' : dimmerPct}%
        </span>
        <span
          style={{
            fontFamily: T.font,
            fontSize: 13,
            color: T.dim,
          }}
        >
          {(fixture.universe ?? 1) > 1 && `U${fixture.universe} `}{fixture.address}–{chEnd}
        </span>
      </div>
    </div>
  );
});

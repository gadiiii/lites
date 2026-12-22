/**
 * FixtureCircle.tsx
 *
 * Draggable fixture icon on the Konva stage.
 * The lens shows what the fixture is really putting out; LightPool draws what
 * that light does to the stage. Selection is a white ring.
 */

import React, { useCallback } from 'react';
import { Circle, Group, Text } from 'react-konva';
import type Konva from 'konva';
import type { KonvaEventObject } from 'konva/lib/Node';
import { useShowStore } from '../store/useShowStore.js';
import { T } from '../theme.js';
import { fixtureLight, rgb } from '../light.js';
import type { useWebSocket } from '../ws/useWebSocket.js';

const R_OUTER  = 28;  // outer ring
const R_LENS   = 20;  // lens fill
const R_POOL   = 190; // how far its light reaches

interface Props {
  fixtureId: string;
  /** Stage zoom; labels stay the same size on screen */
  zoom: number;
  ws: ReturnType<typeof useWebSocket>;
}

/**
 * The light a fixture throws on the stage. Pools are drawn on their own layer
 * with additive blending, so overlapping colors mix as they do in the room.
 */
export function LightPool({ fixtureId }: { fixtureId: string }) {
  const profile  = useShowStore((s) => s.profiles[s.fixtures[fixtureId]?.profileId]);
  const params   = useShowStore((s) => s.fixtureParams[fixtureId]);
  const position = useShowStore((s) => s.fixturePositions[fixtureId]);
  const blackout = useShowStore((s) => s.blackout);
  const master   = useShowStore((s) => s.masterDimmer);
  if (!position) return null;
  const c = fixtureLight(params, profile, blackout, master);
  if (Math.max(...c) < 4) return null;
  const at = (alpha: number) => `rgba(${c[0]},${c[1]},${c[2]},${alpha})`;
  return (
    <Circle
      x={position.x}
      y={position.y}
      radius={R_POOL}
      fillRadialGradientStartRadius={0}
      fillRadialGradientEndRadius={R_POOL}
      fillRadialGradientColorStops={[0, at(0.75), 0.25, at(0.42), 0.55, at(0.14), 0.8, at(0.035), 1, at(0)]}
      globalCompositeOperation="lighter"
      listening={false}
      perfectDrawEnabled={false}
    />
  );
}

export default function FixtureCircle({ fixtureId, zoom, ws }: Props) {
  const fixture      = useShowStore((s) => s.fixtures[fixtureId]);
  const params       = useShowStore((s) => s.fixtureParams[fixtureId]);
  const position     = useShowStore((s) => s.fixturePositions[fixtureId]);
  const isSelected   = useShowStore((s) => s.selectedFixtureIds.includes(fixtureId));
  const setSelected  = useShowStore((s) => s.setSelectedFixture);
  const toggleSelected = useShowStore((s) => s.toggleFixtureSelection);
  const move         = useShowStore((s) => s.optimisticMoveFixture);
  const blackout     = useShowStore((s) => s.blackout);
  const master       = useShowStore((s) => s.masterDimmer);
  const profile      = useShowStore((s) => s.profiles[s.fixtures[fixtureId]?.profileId]);

  const handleDragMove = useCallback(
    (e: KonvaEventObject<DragEvent>) => {
      const node = e.target as Konva.Node;
      move(fixtureId, node.x(), node.y());
    },
    [fixtureId, move]
  );

  const handleDragEnd = useCallback(
    (e: KonvaEventObject<DragEvent>) => {
      const node = e.target as Konva.Node;
      const x = node.x(), y = node.y();
      move(fixtureId, x, y);
      ws.send({ type: 'moveFixture', fixtureId, x, y });
    },
    [fixtureId, ws, move]
  );

  const handleClick = useCallback((e: KonvaEventObject<MouseEvent | TouchEvent>) => {
    const shiftHeld = 'shiftKey' in e.evt ? e.evt.shiftKey : false;
    if (shiftHeld) {
      toggleSelected(fixtureId);
    } else {
      setSelected(isSelected ? null : fixtureId);
    }
  }, [fixtureId, isSelected, setSelected, toggleSelected]);

  // Early return only after every hook has run (rules of hooks)
  if (!fixture || !params || !position) return null;

  const lens = rgb(fixtureLight(params, profile, blackout, master));

  return (
    <Group
      x={position.x}
      y={position.y}
      draggable
      onDragMove={handleDragMove}
      onDragEnd={handleDragEnd}
      onClick={handleClick}
      onTap={handleClick}
    >
      {/* Body */}
      <Circle
        radius={R_OUTER}
        fill={T.panel}
        stroke={isSelected ? '#ffffff' : T.border2}
        strokeWidth={isSelected ? 3 : 1.5}
      />
      {/* Lens */}
      <Circle radius={R_LENS} fill={lens} stroke={T.stage} strokeWidth={1} listening={false} />

      {/* Name label */}
      <Text
        text={fixture.name}
        fontSize={13 / zoom}
        fontFamily={T.font}
        fontStyle={isSelected ? '600' : '500'}
        fill={isSelected ? '#ffffff' : T.textSub}
        shadowColor="#000000"
        shadowBlur={4}
        shadowOpacity={0.9}
        align="center"
        width={120 / zoom}
        offsetX={60 / zoom}
        y={R_OUTER + 7}
        listening={false}
      />
    </Group>
  );
}

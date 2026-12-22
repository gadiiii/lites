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

const R_LENS   = 26;  // lens, in stage units
const MIN_LENS = 17;  // never smaller than this on screen (px)
/** Zoomed out further than this, only selected fixtures keep their name */
const LABEL_ZOOM = 0.4;
const MIN_HIT  = 24;  // fingertip-sized touch target (px)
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

  const lens = rgb(fixtureLight(params, profile, blackout, master).map((v) => Math.max(v, 22)));
  const r = Math.max(R_LENS, MIN_LENS / zoom);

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
      {/* Touch target */}
      <Circle radius={Math.max(r, MIN_HIT / zoom)} fill="rgba(0,0,0,0)" />
      {/* Lens: always a little visible, so an unlit fixture can still be found */}
      <Circle
        radius={r}
        fill={lens}
        stroke={isSelected ? '#ffffff' : 'rgba(255,255,255,0.32)'}
        strokeWidth={(isSelected ? 3.5 : 1.5) / zoom}
        listening={false}
      />

      {/* Name label */}
      {(isSelected || zoom >= LABEL_ZOOM) && <Text
        text={fixture.name}
        fontSize={15 / zoom}
        fontFamily={T.font}
        fontStyle="600"
        fill={isSelected ? '#ffffff' : T.textSub}
        shadowColor="#000000"
        shadowBlur={4}
        shadowOpacity={0.9}
        align="center"
        width={130 / zoom}
        offsetX={65 / zoom}
        y={r + 7 / zoom}
        listening={false}
      />}
    </Group>
  );
}

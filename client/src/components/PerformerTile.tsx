/**
 * PerformerTile.tsx — one button of the Performer page. The same component
 * draws the preview in the main app, so the two can't drift apart.
 */
import React, { useState } from 'react';
import { Crosshair, MoonStar, Play, Zap } from 'lucide-react';
import type { ClientMessage, SimpleTile } from '../types.js';
import { useShowStore } from '../store/useShowStore.js';
import { isHex, textOn } from '../color.js';
import type { LookValues } from '../look.js';
import LookTile, { useIsLive, useLookPicture } from './LookTile.js';
import css from './looks.module.css';

interface Props {
  tile: SimpleTile;
  send: (msg: ClientMessage) => void;
  /** Preview: tapping selects the tile for editing and controls nothing */
  onSelect?: () => void;
  editing?: boolean;
}

export default function PerformerTile({ tile, send, onSelect, editing }: Props) {
  const blackout = useShowStore((s) => s.blackout);
  const defaultFade = useShowStore((s) => s.simplePageConfig.defaultFadeMs);
  const preset = useShowStore((s) => (tile.presetId ? s.presets[tile.presetId] : undefined));
  const position = useShowStore((s) => (tile.positionId ? s.positions[tile.positionId] : undefined));
  const list = useShowStore((s) => (tile.cuelistId ? s.cuelists[tile.cuelistId] : undefined));
  const activeCue = useShowStore((s) => (tile.cuelistId ? s.cuelistPlayback[tile.cuelistId]?.activeCueId : null));
  const [held, setHeld] = useState(false);

  const at = list ? list.cues.findIndex((c) => c.id === activeCue) : -1;
  const nextCue = list?.cues[at + 1];

  // A Go tile shows the cue it is about to bring in
  const values = {
    preset: preset?.values,
    scene: tile.sceneValues,
    cuelistGo: (nextCue ?? list?.cues[at])?.values,
    position: position?.aims as LookValues | undefined,
    flash: undefined,
    blackout: undefined,
  }[tile.type];
  const picture = useLookPicture(tile.type === 'position' ? undefined : values);
  const live = useIsLive(tile.type === 'cuelistGo' ? undefined : values);

  const color = isHex(tile.color) ? tile.color : undefined;
  const flash = (active: boolean) => {
    setHeld(active);
    send({ type: 'flash', fixtureIds: tile.fixtureIds ?? [], active });
  };
  const tap = () => {
    // The tile's own fade wins over the page's
    const fadeMs = tile.fadeMs ?? defaultFade ?? 0;
    if (tile.type === 'preset' && tile.presetId) send({ type: 'recallPreset', presetId: tile.presetId, fadeMs });
    else if (tile.type === 'position' && tile.positionId) send({ type: 'recallPosition', positionId: tile.positionId, fadeMs });
    else if (tile.type === 'cuelistGo' && tile.cuelistId) send({ type: 'cuelistGo', cuelistId: tile.cuelistId });
    else if (tile.type === 'blackout') send({ type: 'setBlackout', active: !blackout });
    else if (tile.type === 'scene' && tile.sceneValues) send({ type: 'applyScene', sceneValues: tile.sceneValues, fadeMs });
  };

  const common = { 'data-editing': editing || undefined, onClick: onSelect ?? (tile.type === 'flash' ? undefined : tap) };

  if (tile.type === 'blackout') {
    return (
      <LookTile
        {...common} className={css.blackout} aria-pressed={blackout}
        name={blackout ? 'Restore lights' : tile.label} icon={<MoonStar size={44} aria-hidden />}
      />
    );
  }
  if (tile.type === 'flash') {
    return (
      <LookTile
        {...common} name={tile.label} sub="Hold" picture={color ?? '#3b3b3b'}
        icon={<Zap size={44} color={textOn(color ?? '#3b3b3b')} aria-hidden />}
        data-held={held || undefined}
        {...(onSelect ? {} : {
          onPointerDown: (e: React.PointerEvent) => { e.currentTarget.setPointerCapture(e.pointerId); flash(true); },
          onPointerUp: () => { if (held) flash(false); },
          onPointerCancel: () => { if (held) flash(false); },
          onContextMenu: (e: React.MouseEvent) => e.preventDefault(),
        })}
      />
    );
  }
  const missing = tile.type === 'preset' ? !preset : tile.type === 'cuelistGo' ? !list : tile.type === 'position' ? !position : !tile.sceneValues;
  return (
    <LookTile
      {...common} name={tile.label} dot={color} picture={picture} live={live}
      sub={missing ? 'Not set up yet'
        : tile.type === 'cuelistGo' ? (nextCue ? `Next: ${nextCue.label}` : 'End of list') : undefined}
      icon={tile.type === 'cuelistGo' ? <Play size={40} fill="#fff" color="#fff" aria-hidden /> : tile.type === 'position' ? <Crosshair size={44} aria-hidden /> : undefined}
    />
  );
}

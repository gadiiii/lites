/** One tappable picture of a look, with its name underneath. */
import React, { useMemo } from 'react';
import { useShowStore } from '../store/useShowStore.js';
import { lookPicture, matchesLook, type LookValues } from '../look.js';
import css from './looks.module.css';

export function useLookPicture(values: LookValues | undefined): string | undefined {
  const fixtures = useShowStore((s) => s.fixtures);
  const profiles = useShowStore((s) => s.profiles);
  const fixturePositions = useShowStore((s) => s.fixturePositions);
  return useMemo(
    () => values && lookPicture(values, { fixtures, profiles, fixturePositions }),
    [values, fixtures, profiles, fixturePositions],
  );
}

/** Whether the lights are showing this look right now. */
export function useIsLive(values: LookValues | undefined): boolean {
  return useShowStore((s) => !!values && !s.blackout && matchesLook(values, s.fixtureParams));
}

interface Props extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  name: string;
  sub?: string;
  /** CSS background of the picture area */
  picture?: string;
  /** Shown in the middle of the picture area */
  icon?: React.ReactNode;
  /** Color label next to the name */
  dot?: string;
  live?: boolean;
}

export default function LookTile({ name, sub, picture, icon, dot, live, className = '', ...rest }: Props) {
  return (
    <button className={`${css.tile} ${className}`} data-live={live || undefined} {...rest}>
      <span className={css.picture} style={picture ? { background: picture } : undefined}>{icon}</span>
      <span className={css.caption}>
        {dot && <span className={css.dot} style={{ background: dot }} />}
        <span className={css.text}>
          <span className={css.name}>{name}</span>
          {sub && <span className={css.sub}>{sub}</span>}
        </span>
      </span>
    </button>
  );
}

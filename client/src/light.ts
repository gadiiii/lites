import type { FixtureParams, Profile } from './types.js';

/**
 * The light a fixture is giving off right now, as RGB 0–255.
 * No dimmer channel means full intensity; no color channels means a white lamp.
 */
export function fixtureLight(
  params: FixtureParams | undefined, profile: Profile | undefined, blackout: boolean, master = 255,
): [number, number, number] {
  if (!params || blackout) return [0, 0, 0];
  const has = (name: string) => !profile || profile.params[name] !== undefined;
  const level = ((has('dimmer') ? params.dimmer ?? 0 : 255) / 255) * (master / 255);
  const colored = has('red') || has('green') || has('blue');
  const base = colored ? [params.red ?? 0, params.green ?? 0, params.blue ?? 0] : [255, 236, 205];
  return base.map((v) => Math.round(v * level)) as [number, number, number];
}

export const rgb = (c: readonly number[]): string => `rgb(${c[0]},${c[1]},${c[2]})`;

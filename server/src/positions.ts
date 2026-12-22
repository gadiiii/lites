/**
 * positions.ts — links between looks (presets, cues) and saved positions.
 *
 * A look stores plain pan/tilt values plus the position each light was at when
 * it was saved. Re-aiming a position rewrites those values, so recalling a
 * look never has to look anything up, and deleting a position leaves the
 * looks that used it as they were.
 */
import type { Aim, FixtureParams, Position } from '@lites/shared';

export interface Look {
  values: Record<string, Partial<FixtureParams>>;
  /** fixtureId → positionId */
  aimedAt?: Record<string, string>;
}

const near = (a: number | undefined, b: number) => a !== undefined && Math.abs(a - b) < 0.02;

/** Which saved position each light in a look is at. Where several fit, the one most lights share wins. */
export function linkAims(values: Look['values'], positions: Record<string, Position>): Record<string, string> | undefined {
  const matches = Object.values(positions).map((p) => ({
    id: p.id,
    lights: Object.keys(values).filter((f) => p.aims[f] && near(values[f].pan, p.aims[f].pan) && near(values[f].tilt, p.aims[f].tilt)),
  })).sort((a, b) => a.lights.length - b.lights.length);
  const out: Record<string, string> = {};
  for (const m of matches) for (const f of m.lights) out[f] = m.id;
  return Object.keys(out).length ? out : undefined;
}

/** The look with its lights moved to where `position` now points, or null when it doesn't use it. */
export function followPosition(look: Look, position: Position): Look['values'] | null {
  let values: Look['values'] | null = null;
  for (const [f, id] of Object.entries(look.aimedAt ?? {})) {
    const aim: Aim | undefined = position.aims[f];
    if (id !== position.id || !aim || !look.values[f]) continue;
    values ??= { ...look.values };
    values[f] = { ...values[f], pan: aim.pan, tilt: aim.tilt };
  }
  return values;
}

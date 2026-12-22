/**
 * look.ts — a small picture of what a preset or scene does to the stage.
 *
 * Built only from stored values and where the fixtures stand: fixtures in the
 * upstage half throw a beam down from the top, downstage ones light the floor.
 */
import type { FixtureDef, FixtureParams, FixturePosition, Profile } from './types.js';
import { fixtureLight } from './light.js';

export type LookValues = Record<string, Partial<FixtureParams>>;

export interface Rig {
  fixtures: Record<string, FixtureDef>;
  profiles: Record<string, Profile>;
  fixturePositions: Record<string, FixturePosition>;
}

/** More lights than this in one row are merged, to keep the gradient cheap. */
const MAX_PER_ROW = 7;

interface Light { x: number; c: number[] }

function mergeRow(row: Light[]): Light[] {
  if (row.length <= MAX_PER_ROW) return row;
  const buckets: Light[][] = Array.from({ length: MAX_PER_ROW }, () => []);
  for (const l of row) buckets[Math.min(MAX_PER_ROW - 1, Math.floor(l.x * MAX_PER_ROW))].push(l);
  return buckets.filter((b) => b.length).map((b) => ({
    x: b.reduce((t, l) => t + l.x, 0) / b.length,
    c: [0, 1, 2].map((i) => Math.round(b.reduce((t, l) => t + l.c[i], 0) / b.length)),
  }));
}

/** CSS `background` value for the look. */
export function lookPicture(values: LookValues, rig: Rig): string {
  const pts = Object.values(rig.fixturePositions);
  const xs = pts.map((p) => p.x), ys = pts.map((p) => p.y);
  const minX = Math.min(...xs), spanX = Math.max(...xs) - minX;
  const minY = Math.min(...ys), spanY = Math.max(...ys) - minY;

  const back: Light[] = [], front: Light[] = [];
  const ids = Object.keys(values).filter((id) => rig.fixtures[id]);
  ids.forEach((id, i) => {
    const c = fixtureLight(values[id] as FixtureParams, rig.profiles[rig.fixtures[id].profileId], false);
    if (Math.max(...c) < 6) return;
    const p = rig.fixturePositions[id];
    const x = p && spanX > 0 ? (p.x - minX) / spanX : (i + 0.5) / ids.length;
    const y = p && spanY > 0 ? (p.y - minY) / spanY : 0;
    (y <= 0.5 ? back : front).push({ x, c });
  });

  const at = (l: Light) => `${(6 + l.x * 88).toFixed(1)}%`;
  // Color at full strength, level as opacity, so dim light fades instead of muddying
  const tint = (l: Light, k: number) => {
    const m = Math.max(...l.c);
    return `rgba(${l.c.map((v) => Math.round((v / m) * 255)).join(',')},${((m / 255) * k).toFixed(3)})`;
  };
  const layers = [
    ...mergeRow(front).map((l) => `radial-gradient(ellipse 26% 32% at ${at(l)} 90%,${tint(l, 0.8)},transparent)`),
    ...mergeRow(back).flatMap((l) => [
      `radial-gradient(ellipse 15% 95% at ${at(l)} 0%,${tint(l, 0.95)},transparent)`,
      `radial-gradient(ellipse 24% 22% at ${at(l)} 84%,${tint(l, 0.5)},transparent)`,
    ]),
  ];
  return [...layers, 'linear-gradient(#050505,#050505)'].join(',');
}

/** True when the fixtures are showing exactly this look right now. */
export function matchesLook(values: LookValues, live: Record<string, Partial<FixtureParams>>): boolean {
  let seen = false;
  for (const [id, params] of Object.entries(values)) {
    const now = live[id] as Record<string, number> | undefined;
    if (!now) continue; // fixture was removed since
    for (const [name, v] of Object.entries(params)) {
      if (Math.abs((now[name] ?? 0) - (v ?? 0)) > 1) return false;
      seen = true;
    }
  }
  return seen;
}

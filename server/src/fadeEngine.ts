/**
 * fadeEngine.ts
 *
 * Generic timed crossfades of fixture base params, used by preset recalls and
 * performer scene tiles (the cuelist engine has its own split-fade logic).
 *
 * Fades write through patch.applyFixtureParams() each tick, so values land in
 * the universe AND the dirty-live set — connected clients watch the fade
 * happen via the ~10Hz live flush without any extra broadcast plumbing.
 *
 * Replace policy: starting a fade overwrites any in-flight fade for the same
 * fixture+param (last wins), capturing the CURRENT value as the new start —
 * so re-triggering mid-fade continues smoothly instead of jumping.
 */

import { FixtureParams, fadeValue } from '@lites/shared';
import { Patch } from './patch.js';

interface ParamFade {
  from: number;
  to: number;
  startMs: number;
  durationMs: number;
}

/** Map key separator — params can't contain NUL */
const SEP = '\u0000';

export class FadeEngine {
  private fades = new Map<string, ParamFade>();
  private patch: Patch;

  constructor(patch: Patch) {
    this.patch = patch;
  }

  /** Begin fading the given fixtures' params from their current values to `targets`. */
  startFade(targets: Record<string, Partial<FixtureParams>>, durationMs: number): void {
    const now = Date.now();
    const current = this.patch.getFixtureParams();
    for (const [fixtureId, params] of Object.entries(targets)) {
      const base = current[fixtureId];
      if (!base) continue; // unknown fixture — skip silently (same as instant recall)
      for (const [param, to] of Object.entries(params)) {
        if (typeof to !== 'number') continue;
        this.fades.set(`${fixtureId}${SEP}${param}`, {
          from: base[param] ?? 0,
          to,
          startMs: now,
          durationMs,
        });
      }
    }
  }

  /** Someone set these params by hand: stop fading them, or the fade would take them back. */
  release(edits: Record<string, Partial<FixtureParams>>): void {
    if (this.fades.size === 0) return;
    for (const [fixtureId, params] of Object.entries(edits)) {
      for (const param of Object.keys(params)) this.fades.delete(`${fixtureId}${SEP}${param}`);
    }
  }

  /** Registered as a DmxEngine tick processor (before effects, so effects overlay on top). */
  tick(nowMs: number): void {
    if (this.fades.size === 0) return;

    // Batch per fixture so each fixture gets one applyFixtureParams call
    const perFixture = new Map<string, Record<string, number>>();

    for (const [key, fade] of this.fades.entries()) {
      const t = fade.durationMs > 0 ? Math.min(1, (nowMs - fade.startMs) / fade.durationMs) : 1;

      const sep = key.indexOf(SEP);
      const fixtureId = key.slice(0, sep);
      const param = key.slice(sep + 1);

      let entry = perFixture.get(fixtureId);
      if (!entry) {
        entry = {};
        perFixture.set(fixtureId, entry);
      }
      entry[param] = fadeValue(param, fade.from, fade.to, t);

      if (t >= 1) this.fades.delete(key);
    }

    for (const [fixtureId, params] of perFixture.entries()) {
      this.patch.applyFixtureParams(fixtureId, params as Partial<FixtureParams>);
    }
  }
}

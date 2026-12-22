/**
 * layers.ts
 *
 * The single place that decides frame-composition order (see dmxEngine.ts):
 *
 *   base:     fades → cuelists          (write fixture params)
 *   overlay:  effects → timelines       (frame-only; later wins)
 */

import type { DmxEngine } from './dmxEngine.js';
import type { Patch } from './patch.js';
import type { FadeEngine } from './fadeEngine.js';
import type { CuelistEngine } from './cuelistEngine.js';
import type { EffectsEngine } from './effectsEngine.js';
import type { TimelineEngine } from './timelineEngine.js';

export function registerLayers(
  engine: DmxEngine,
  patch: Patch,
  engines: { fade: FadeEngine; cuelist: CuelistEngine; effects: EffectsEngine; timeline: TimelineEngine }
): void {
  engine.registerTickProcessor((now) => engines.fade.tick(now));
  engine.registerTickProcessor((now) => engines.cuelist.tick(now));

  engine.registerOverlayProcessor(() => patch.beginOverlayFrame());
  engine.registerOverlayProcessor((now) => engines.effects.tick(now));
  engine.registerOverlayProcessor((now) => engines.timeline.tick(now));
  engine.registerOverlayProcessor(() => patch.endOverlayFrame());
}

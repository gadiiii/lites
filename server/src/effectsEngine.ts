/**
 * effectsEngine.ts
 *
 * Runs continuous waveform-based effects on fixture parameters.
 * The tick() method is registered as a DmxEngine tick processor and runs
 * before every DMX frame is output.
 *
 * Runs as a DmxEngine overlay processor: values are written with
 * patch.writeRawParam() into the frame being composed, on top of the base
 * look. Nothing persists past the frame, so deactivating or removing an
 * effect simply stops writing — Patch reports the base value back to clients.
 */

import { randomUUID } from 'crypto';
import {
  EffectInstance, EffectOptions, EffectTemplate, FixturePosition, MoveShape, SpreadMode,
  TEMPO_MAX, TEMPO_MIN, Waveform,
} from '@lites/shared';
import { Patch } from './patch.js';

// ── Waveform math ─────────────────────────────────────────────────────────────
// Phases are in cycles (1 = one full turn) and may be negative.

const TAU = 2 * Math.PI;
const frac = (x: number): number => x - Math.floor(x);
const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v));

/** Repeatable pseudo-random value in [0,1) for an integer pair. */
function hash01(n: number, seed: number): number {
  let h = Math.imul(n | 0, 374761393) ^ Math.imul((seed | 0) + 1, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** Glides to a new random level every cycle; each seed gets its own path. */
function noise(phase: number, seed: number): number {
  const k = Math.floor(phase);
  const f = phase - k;
  const s = f * f * (3 - 2 * f);
  return hash01(k, seed) * (1 - s) + hash01(k + 1, seed) * s;
}

/** Waveform level 0–1 at a phase. */
export function waveLevel(waveform: Waveform, phase: number, seed = 0): number {
  const t = frac(phase);
  switch (waveform) {
    case 'sine':     return (Math.sin(t * TAU) + 1) / 2;
    case 'square':   return t < 0.5 ? 1 : 0;
    case 'triangle': return t < 0.5 ? t * 2 : 2 - t * 2;
    case 'sawtooth': return t;
    case 'random':   return noise(phase, seed);
  }
}

/** Full-brightness HSV → RGB, 0–255. Hue in degrees, saturation 0–100. */
export function hueToRgb(hue: number, saturation: number): [number, number, number] {
  const h = frac(hue / 360) * 6;
  const s = clamp(saturation, 0, 100) / 100;
  const ch = (n: number) => {
    const k = (n + h) % 6;
    return Math.round(255 * (1 - s * Math.max(0, Math.min(k, 4 - k, 1))));
  };
  return [ch(5), ch(3), ch(1)];
}

/** Hue between two hues: the short way round, or the whole wheel if 360 apart. */
export function mixHue(from: number, to: number, level: number): number {
  let d = to - from;
  if (Math.abs(d) < 360) {
    if (d > 180) d -= 360;
    else if (d < -180) d += 360;
  }
  return from + d * level;
}

/** Pan/tilt offset for a shape, each axis −1…1. */
export function moveOffset(shape: MoveShape, phase: number, seed = 0): { pan: number; tilt: number } {
  const a = frac(phase) * TAU;
  switch (shape) {
    case 'circle':  return { pan: Math.cos(a), tilt: Math.sin(a) };
    case 'figure8': return { pan: Math.sin(a), tilt: Math.sin(2 * a) / 2 };
    case 'pan':     return { pan: Math.sin(a), tilt: 0 };
    case 'tilt':    return { pan: 0, tilt: Math.sin(a) };
    case 'random':  return { pan: noise(phase, seed) * 2 - 1, tilt: noise(phase, seed + 1000) * 2 - 1 };
  }
}

/** Fixtures closer than this on the stage plot (px) move as one step. */
const SAME_STEP_PX = 20;

/** Phase steps per fixture (multiplied by phaseSpread). A lower step lags. */
export function spreadSteps(
  mode: SpreadMode, fixtureIds: string[], positions: Record<string, FixturePosition>,
): number[] {
  if (mode === 'order') return fixtureIds.map((_, i) => i);
  if (mode === 'random') return fixtureIds.map((_, i) => hash01(i, 77) * fixtureIds.length);

  const xs = fixtureIds.map((id) => positions[id]?.x);
  const known = xs.filter((x): x is number => x !== undefined);
  if (known.length === 0) return fixtureIds.map((_, i) => -i);
  const mid = (Math.min(...known) + Math.max(...known)) / 2;
  const key = (x: number) => mode === 'left-right' ? x : mode === 'right-left' ? -x : Math.abs(x - mid);

  // Rank by distance rather than using raw pixels, so uneven gaps still chase evenly
  const sorted = known.map(key).sort((a, b) => a - b);
  const steps: number[] = [];
  for (const k of sorted) if (!steps.length || k - steps[steps.length - 1] > SAME_STEP_PX) steps.push(k);
  const rank = (k: number) => {
    let r = 0;
    while (r + 1 < steps.length && steps[r + 1] <= k) r++;
    return r;
  };
  return xs.map((x) => (x === undefined ? 0 : -rank(key(x))));
}

// ── Built-in effect templates ─────────────────────────────────────────────────

function t(
  id: string, name: string,
  category: EffectTemplate['category'],
  waveform: Waveform, param: string,
  rateBpm: number, min: number, max: number, phaseSpread: number
): EffectTemplate {
  return { id, name, category, waveform, param, rateBpm, min, max, phaseSpread };
}

/** Colour effect: red, green and blue move together between two hues. */
function hue(
  id: string, name: string, waveform: Waveform, rateBpm: number,
  hueFrom: number, hueTo: number, phaseSpread = 0, extra: Partial<EffectTemplate> = {},
): EffectTemplate {
  return {
    id, name, category: 'rgb', kind: 'hue', waveform, param: 'colour', rateBpm, min: 0, max: 255,
    phaseSpread, hueFrom, hueTo, saturation: 100, spreadMode: 'left-right', ...extra,
  };
}

/** Movement effect: pan/tilt around wherever the fixture is aimed. */
function move(id: string, name: string, shape: MoveShape, rateBpm: number, size: number, phaseSpread = 0): EffectTemplate {
  return {
    id, name, category: 'movement', kind: 'move', shape, waveform: shape === 'random' ? 'random' : 'sine',
    param: 'pan/tilt', rateBpm, min: 0, max: 255, phaseSpread, size, spreadMode: 'left-right',
  };
}

const old = (tmpl: EffectTemplate): EffectTemplate => ({ ...tmpl, legacy: true });

export const BUILT_IN_TEMPLATES: EffectTemplate[] = [
  // ── Dimmer effects ──────────────────────────────────────────────────────────
  t('dim-breathe-slow',   'Breathe Slow',      'dimmer', 'sine',     'dimmer', 20,  0, 255, 0),
  t('dim-breathe-med',    'Breathe Medium',    'dimmer', 'sine',     'dimmer', 40,  0, 255, 0),
  t('dim-breathe-fast',   'Breathe Fast',      'dimmer', 'sine',     'dimmer', 80,  0, 255, 0),
  t('dim-pulse-slow',     'Pulse Slow',        'dimmer', 'sine',     'dimmer', 30, 60, 255, 0),
  t('dim-pulse-med',      'Pulse Medium',      'dimmer', 'sine',     'dimmer', 60, 60, 255, 0),
  t('dim-pulse-fast',     'Pulse Fast',        'dimmer', 'sine',     'dimmer', 120,60, 255, 0),
  t('dim-strobe-slow',    'Strobe Slow',       'dimmer', 'square',   'dimmer', 60,  0, 255, 0),
  t('dim-strobe-med',     'Strobe Medium',     'dimmer', 'square',   'dimmer', 120, 0, 255, 0),
  t('dim-strobe-fast',    'Strobe Fast',       'dimmer', 'square',   'dimmer', 240, 0, 255, 0),
  t('dim-strobe-rapid',   'Strobe Rapid',      'dimmer', 'square',   'dimmer', 480, 0, 255, 0),
  t('dim-saw-slow',       'Chase Up Slow',     'dimmer', 'sawtooth', 'dimmer', 20,  0, 255, 0),
  t('dim-saw-med',        'Chase Up Medium',   'dimmer', 'sawtooth', 'dimmer', 40,  0, 255, 0),
  t('dim-saw-fast',       'Chase Up Fast',     'dimmer', 'sawtooth', 'dimmer', 80,  0, 255, 0),
  t('dim-tri-slow',       'Fade Slow',         'dimmer', 'triangle', 'dimmer', 20,  0, 255, 0),
  t('dim-tri-med',        'Fade Medium',       'dimmer', 'triangle', 'dimmer', 40,  0, 255, 0),
  t('dim-wave-slow',      'Wave Slow',         'dimmer', 'sine',     'dimmer', 30,  0, 255, 45),
  t('dim-wave-med',       'Wave Medium',       'dimmer', 'sine',     'dimmer', 60,  0, 255, 45),
  t('dim-ripple',         'Ripple',            'dimmer', 'sine',     'dimmer', 90,  0, 255, 90),
  t('dim-fan-pulse',      'Fan Pulse',         'dimmer', 'sine',     'dimmer', 60,  0, 255, 120),
  t('dim-alt-strobe',     'Alternate Strobe',  'dimmer', 'square',   'dimmer', 120, 0, 255, 180),

  // ── Red channel effects ─────────────────────────────────────────────────────
  t('red-breathe-slow',   'Red Breathe Slow',  'color', 'sine',     'red', 20,  0, 255, 0),
  t('red-breathe-med',    'Red Breathe',       'color', 'sine',     'red', 40,  0, 255, 0),
  t('red-breathe-fast',   'Red Breathe Fast',  'color', 'sine',     'red', 80,  0, 255, 0),
  t('red-pulse',          'Red Pulse',         'color', 'sine',     'red', 60, 60, 255, 0),
  t('red-strobe',         'Red Strobe',        'color', 'square',   'red', 120, 0, 255, 0),
  t('red-wave',           'Red Wave',          'color', 'sine',     'red', 40,  0, 255, 45),
  t('red-ripple',         'Red Ripple',        'color', 'sine',     'red', 60,  0, 255, 90),

  // ── Green channel effects ───────────────────────────────────────────────────
  t('grn-breathe-slow',   'Green Breathe Slow','color', 'sine',     'green', 20,  0, 255, 0),
  t('grn-breathe-med',    'Green Breathe',     'color', 'sine',     'green', 40,  0, 255, 0),
  t('grn-breathe-fast',   'Green Breathe Fast','color', 'sine',     'green', 80,  0, 255, 0),
  t('grn-pulse',          'Green Pulse',       'color', 'sine',     'green', 60, 60, 255, 0),
  t('grn-strobe',         'Green Strobe',      'color', 'square',   'green', 120, 0, 255, 0),
  t('grn-wave',           'Green Wave',        'color', 'sine',     'green', 40,  0, 255, 45),
  t('grn-ripple',         'Green Ripple',      'color', 'sine',     'green', 60,  0, 255, 90),

  // ── Blue channel effects ────────────────────────────────────────────────────
  t('blu-breathe-slow',   'Blue Breathe Slow', 'color', 'sine',     'blue', 20,  0, 255, 0),
  t('blu-breathe-med',    'Blue Breathe',      'color', 'sine',     'blue', 40,  0, 255, 0),
  t('blu-breathe-fast',   'Blue Breathe Fast', 'color', 'sine',     'blue', 80,  0, 255, 0),
  t('blu-pulse',          'Blue Pulse',        'color', 'sine',     'blue', 60, 60, 255, 0),
  t('blu-strobe',         'Blue Strobe',       'color', 'square',   'blue', 120, 0, 255, 0),
  t('blu-wave',           'Blue Wave',         'color', 'sine',     'blue', 40,  0, 255, 45),
  t('blu-ripple',         'Blue Ripple',       'color', 'sine',     'blue', 60,  0, 255, 90),

  // ── Colour (all three channels at once) ─────────────────────────────────────
  hue('hue-rainbow-slow',      'Rainbow Slow',        'sawtooth', 6,   0, 360),
  hue('hue-rainbow-med',       'Rainbow Medium',      'sawtooth', 15,  0, 360),
  hue('hue-rainbow-fast',      'Rainbow Fast',        'sawtooth', 40,  0, 360),
  hue('hue-rainbow-wave-slow', 'Rainbow Wave Slow',   'sawtooth', 10,  0, 360, 45),
  hue('hue-rainbow-wave-med',  'Rainbow Wave Medium', 'sawtooth', 25,  0, 360, 45),
  hue('hue-rainbow-wave-fast', 'Rainbow Wave Fast',   'sawtooth', 60,  0, 360, 45),
  hue('hue-fire',              'Fire',                'random',   240, 0, 35),
  hue('hue-ocean',             'Ocean',               'sine',     15,  175, 235, 45),
  hue('hue-sunset',            'Sunset',              'triangle', 6,   345, 35, 20),
  hue('hue-aurora',            'Aurora',              'sine',     8,   110, 280, 40),
  hue('hue-police',            'Police',              'square',   120, 0, 240, 180),
  hue('hue-candy',             'Candy',               'square',   60,  320, 185, 180, { saturation: 80 }),
  hue('hue-warm',              'Warm Drift',          'sine',     6,   15, 45, 30, { saturation: 85 }),
  hue('hue-cool',              'Cool Drift',          'sine',     6,   190, 250, 30, { saturation: 85 }),

  // ── Movement (fixtures with pan/tilt) ───────────────────────────────────────
  move('move-circle-slow',  'Circle Slow',      'circle',  8,  25),
  move('move-circle-med',   'Circle Medium',    'circle',  20, 25),
  move('move-circle-fast',  'Circle Fast',      'circle',  40, 20),
  move('move-fig8-slow',    'Figure 8 Slow',    'figure8', 8,  30),
  move('move-fig8-med',     'Figure 8 Medium',  'figure8', 20, 30),
  move('move-pan-slow',     'Pan Sweep Slow',   'pan',     8,  40),
  move('move-pan-med',      'Pan Sweep Medium', 'pan',     20, 40),
  move('move-tilt-slow',    'Tilt Sweep Slow',  'tilt',    8,  30),
  move('move-tilt-med',     'Tilt Sweep Medium','tilt',    20, 30),
  move('move-wave',         'Tilt Wave',        'tilt',    20, 30, 45),
  move('move-ballyhoo',     'Ballyhoo',         'random',  60, 60),

  // ── Superseded single-channel halves of the colour effects above ────────────
  old(t('rgb-rainbow-slow',   'Rainbow Slow',      'rgb', 'sine',     'red',   20,  0, 255, 120)),
  old(t('rgb-rainbow-med',    'Rainbow Medium',    'rgb', 'sine',     'red',   40,  0, 255, 120)),
  old(t('rgb-rainbow-fast',   'Rainbow Fast',      'rgb', 'sine',     'red',   80,  0, 255, 120)),
  old(t('rgb-fire-r',         'Fire (Red)',         'rgb', 'sine',     'red',   60, 180,255, 30)),
  old(t('rgb-fire-g',         'Fire (Green)',       'rgb', 'sine',     'green', 60,  0, 80, 30)),
  old(t('rgb-ocean-b',        'Ocean (Blue)',       'rgb', 'sine',     'blue',  30, 80, 255, 45)),
  old(t('rgb-ocean-g',        'Ocean (Green)',      'rgb', 'sine',     'green', 30,  0, 60, 45)),
  old(t('rgb-police-r',       'Police (Red)',       'rgb', 'square',   'red',   120, 0, 255, 180)),
  old(t('rgb-police-b',       'Police (Blue)',      'rgb', 'square',   'blue',  120, 0, 255, 0)),
  old(t('rgb-sunset-r',       'Sunset (Red)',       'rgb', 'triangle', 'red',   20, 180,255, 0)),
  old(t('rgb-sunset-o',       'Sunset (Green)',     'rgb', 'triangle', 'green', 20,  40, 80, 0)),
  old(t('rgb-candy-r',        'Candy (Red)',        'rgb', 'square',   'red',   60,  0, 255, 90)),
  old(t('rgb-candy-b',        'Candy (Blue)',       'rgb', 'square',   'blue',  60,  0, 255, 0)),

  // ── Chase / sequence effects ────────────────────────────────────────────────
  t('chase-dim-slow',     'Chase Dimmer Slow', 'dimmer', 'square', 'dimmer', 30, 0, 255, 120),
  t('chase-dim-med',      'Chase Dimmer Med',  'dimmer', 'square', 'dimmer', 60, 0, 255, 120),
  t('chase-dim-fast',     'Chase Dimmer Fast', 'dimmer', 'square', 'dimmer', 120,0, 255, 120),
  t('chase-red-slow',     'Chase Red Slow',    'color', 'square',  'red',   30, 0, 255, 120),
  t('chase-red-med',      'Chase Red Med',     'color', 'square',  'red',   60, 0, 255, 120),
  t('chase-blue-slow',    'Chase Blue Slow',   'color', 'square',  'blue',  30, 0, 255, 120),
  t('chase-blue-med',     'Chase Blue Med',    'color', 'square',  'blue',  60, 0, 255, 120),
  t('chase-grn-slow',     'Chase Green Slow',  'color', 'square',  'green', 30, 0, 255, 120),
  t('chase-grn-med',      'Chase Green Med',   'color', 'square',  'green', 60, 0, 255, 120),

  // ── Random flicker effects ──────────────────────────────────────────────────
  t('flicker-dim',        'Flicker Dimmer',    'dimmer', 'random', 'dimmer', 240,100,255, 0),
  old(t('flicker-fire',       'Flicker Fire',      'rgb',    'random', 'red',   240,150,255, 0)),
  old(t('flicker-cold',       'Flicker Cold',      'rgb',    'random', 'blue',  240,100,200, 0)),
  t('flicker-white',      'Flicker White',     'dimmer', 'random', 'dimmer', 300,180,255, 0),

  // ── Slow ambient effects ────────────────────────────────────────────────────
  t('ambient-dim',        'Ambient Dim',       'dimmer', 'sine', 'dimmer', 10,  80, 200, 0),
  old(t('ambient-warm-r',     'Ambient Warm (R)',  'rgb',    'sine', 'red',    8,  160,255, 0)),
  old(t('ambient-warm-g',     'Ambient Warm (G)',  'rgb',    'sine', 'green',  8,   30, 80, 0)),
  old(t('ambient-cool-b',     'Ambient Cool (B)',  'rgb',    'sine', 'blue',   6,  100,220, 0)),
  old(t('ambient-cool-g',     'Ambient Cool (G)',  'rgb',    'sine', 'green',  6,   60,140, 0)),
];

// ── EffectsEngine class ───────────────────────────────────────────────────────

const DEFAULT_TEMPO = 120;
/** A longer gap than this starts a new run of taps. */
const TAP_TIMEOUT_MS = 60000 / TEMPO_MIN;
const MAX_TAPS = 8;

export class EffectsEngine {
  private instances = new Map<string, EffectInstance>();
  private patch: Patch;
  private templateMap = new Map<string, EffectTemplate>();

  /** Phase of free-running effects, in cycles. Accumulated, so speed changes never jump. */
  private running = new Map<string, { phase: number; at: number }>();
  /** Phase steps per instance, valid while the instance and positions are unchanged. */
  private stepCache = new Map<string, { inst: EffectInstance; positions: object; steps: number[] }>();
  private positions: () => Record<string, FixturePosition> = () => ({});

  // Show tempo: one beat clock shared by every synced effect, so they stay together
  private tempoBpm = DEFAULT_TEMPO;
  private beat = 0;
  private beatAt: number | null = null;
  private taps: number[] = [];

  constructor(patch: Patch) {
    this.patch = patch;
    for (const tmpl of BUILT_IN_TEMPLATES) {
      this.templateMap.set(tmpl.id, tmpl);
    }
  }

  /** Load persisted instances. Clears existing state so re-init (import/undo) can't resurrect deleted entries. */
  init(instances: EffectInstance[]): void {
    this.instances.clear();
    this.stepCache.clear();
    for (const inst of instances) {
      this.instances.set(inst.id, inst);
    }
    // Keep running phases for effects that survive an undo; drop the rest
    for (const id of this.running.keys()) if (!this.instances.has(id)) this.running.delete(id);
  }

  /** Where to read stage positions from (they live in the show state, not the patch). */
  setPositionSource(fn: () => Record<string, FixturePosition>): void {
    this.positions = fn;
  }

  // ── Tempo ───────────────────────────────────────────────────────────────────

  getTempo(): number { return this.tempoBpm; }

  /** Beat clock, brought up to `nowMs`. */
  getBeat(nowMs: number = Date.now()): number {
    if (this.beatAt === null) this.beatAt = nowMs;
    const dt = nowMs - this.beatAt;
    if (dt > 0) {
      this.beat += (dt * this.tempoBpm) / 60000;
      this.beatAt = nowMs;
    }
    return this.beat;
  }

  setTempo(bpm: number, nowMs: number = Date.now()): number {
    if (!Number.isFinite(bpm)) return this.tempoBpm; // e.g. a hand-edited show file
    this.getBeat(nowMs); // settle the clock at the old tempo first
    this.tempoBpm = clamp(Math.round(bpm * 10) / 10, TEMPO_MIN, TEMPO_MAX);
    return this.tempoBpm;
  }

  /**
   * Register a tap. The beat snaps to the finger, and from the second tap the
   * tempo is the average of the current run of taps.
   */
  tapTempo(nowMs: number = Date.now()): number {
    const last = this.taps[this.taps.length - 1];
    if (last !== undefined && nowMs - last > TAP_TIMEOUT_MS) this.taps = [];
    this.taps.push(nowMs);
    if (this.taps.length > MAX_TAPS) this.taps.shift();
    if (this.taps.length > 1) {
      const span = nowMs - this.taps[0];
      if (span > 0) this.setTempo((60000 * (this.taps.length - 1)) / span, nowMs);
    }
    this.beat = Math.round(this.getBeat(nowMs));
    return this.tempoBpm;
  }

  // ── Frame ───────────────────────────────────────────────────────────────────

  /** Called each DMX tick — writes active effect values to universe */
  tick(nowMs: number): void {
    const beat = this.getBeat(nowMs);
    for (const inst of this.instances.values()) {
      if (!inst.active) continue;
      const tmpl = this.templateMap.get(inst.templateId);
      if (!tmpl) continue;

      const opt = <K extends keyof EffectOptions>(k: K): EffectOptions[K] => inst[k] ?? tmpl[k];
      const free = this.advance(inst, clamp(opt('rateBpm') ?? 60, 1, 1200), nowMs);
      const base = opt('tempoSync') ? beat * (opt('tempoMultiplier') ?? 1) : free;
      const spread = (opt('phaseSpread') ?? 0) / 360;
      const steps = this.stepsFor(inst, opt('spreadMode') ?? 'order');

      for (let i = 0; i < inst.fixtureIds.length; i++) {
        const id = inst.fixtureIds[i];
        const phase = base + steps[i] * spread;
        switch (tmpl.kind ?? 'param') {
          case 'param': {
            const min = opt('min') ?? 0;
            const max = opt('max') ?? 255;
            this.patch.writeRawParam(id, tmpl.param, Math.round(min + (max - min) * waveLevel(tmpl.waveform, phase, i)));
            break;
          }
          case 'hue': {
            const h = mixHue(opt('hueFrom') ?? 0, opt('hueTo') ?? 360, waveLevel(tmpl.waveform, phase, i));
            const [r, g, b] = hueToRgb(h, opt('saturation') ?? 100);
            this.patch.writeRawParam(id, 'red', r);
            this.patch.writeRawParam(id, 'green', g);
            this.patch.writeRawParam(id, 'blue', b);
            break;
          }
          case 'move': {
            const amp = (clamp(opt('size') ?? 25, 0, 100) / 100) * 127.5;
            const off = moveOffset(tmpl.shape ?? 'circle', phase, i);
            const aim = this.patch.getFixtureParams()[id];
            // Near the end of travel, shift the centre so the shape isn't cut off
            const at = (aimed: number | undefined, o: number) =>
              Math.round(clamp(aimed ?? 128, amp, 255 - amp) + o * amp);
            if (tmpl.shape !== 'tilt') this.patch.writeRawParam(id, 'pan', at(aim?.['pan'], off.pan));
            if (tmpl.shape !== 'pan') this.patch.writeRawParam(id, 'tilt', at(aim?.['tilt'], off.tilt));
            break;
          }
        }
      }
    }
  }

  private advance(inst: EffectInstance, rateBpm: number, nowMs: number): number {
    let r = this.running.get(inst.id);
    if (!r) this.running.set(inst.id, (r = { phase: 0, at: inst.startTime }));
    r.phase += (Math.max(0, nowMs - r.at) * rateBpm) / 60000;
    r.at = nowMs;
    return r.phase;
  }

  private stepsFor(inst: EffectInstance, mode: SpreadMode): number[] {
    const positions = this.positions();
    const hit = this.stepCache.get(inst.id);
    if (hit && hit.inst === inst && hit.positions === positions) return hit.steps;
    const steps = spreadSteps(mode, inst.fixtureIds, positions);
    this.stepCache.set(inst.id, { inst, positions, steps });
    return steps;
  }

  addInstance(templateId: string, fixtureIds: string[], overrides: EffectOptions): EffectInstance | null {
    if (!this.templateMap.has(templateId)) return null;

    const inst: EffectInstance = {
      ...overrides,
      id: randomUUID().slice(0, 8),
      templateId,
      fixtureIds,
      active: true,
      startTime: Date.now(),
    };
    this.instances.set(inst.id, inst);
    return inst;
  }

  updateInstance(instanceId: string, changes: Partial<Omit<EffectInstance, 'id' | 'startTime'>>): EffectInstance | null {
    const inst = this.instances.get(instanceId);
    if (!inst) return null;
    const updated = { ...inst, ...changes };
    this.instances.set(instanceId, updated);
    return updated;
  }

  removeInstance(instanceId: string): boolean {
    this.running.delete(instanceId);
    this.stepCache.delete(instanceId);
    return this.instances.delete(instanceId);
  }

  toggleInstance(instanceId: string, active: boolean): EffectInstance | null {
    const inst = this.instances.get(instanceId);
    if (!inst) return null;

    // Reset on activation so the phase starts fresh
    if (active) this.running.delete(instanceId);
    const updated = active ? { ...inst, active, startTime: Date.now() } : { ...inst, active };
    this.instances.set(instanceId, updated);
    return updated;
  }

  getInstances(): EffectInstance[] {
    return Array.from(this.instances.values());
  }

  getTemplates(): EffectTemplate[] {
    return BUILT_IN_TEMPLATES;
  }
}

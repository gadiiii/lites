import { describe, it, expect } from 'vitest';
import { EffectsEngine, hueToRgb, mixHue, moveOffset, spreadSteps, waveLevel } from '../src/effectsEngine.js';
import { makeRig } from './helpers.js';

const T0 = 1_000_000;

function setup() {
  const rig = makeRig();
  const fx = new EffectsEngine(rig.patch);
  rig.engine.registerOverlayProcessor(() => rig.patch.beginOverlayFrame());
  rig.engine.registerOverlayProcessor((now) => fx.tick(now));
  rig.engine.registerOverlayProcessor(() => rig.patch.endOverlayFrame());
  const add = (template: string, ids: string[], opts = {}) => {
    const inst = fx.addInstance(template, ids, opts)!;
    inst.startTime = T0;
    return inst;
  };
  /** DMX values at 1-based addresses */
  const at = (now: number, ...addr: number[]) => {
    const f = rig.engine.renderFrame(now);
    return addr.map((a) => f[a - 1]);
  };
  return { ...rig, fx, add, at };
}

describe('waveforms', () => {
  it('stay in range for negative phases and repeat every cycle', () => {
    for (const w of ['sine', 'square', 'triangle', 'sawtooth', 'random'] as const) {
      for (let p = -3; p < 3; p += 0.07) {
        const v = waveLevel(w, p, 2);
        expect(v).toBeGreaterThanOrEqual(0);
        expect(v).toBeLessThanOrEqual(1);
        if (w !== 'random') expect(waveLevel(w, p + 1)).toBeCloseTo(v, 6);
      }
    }
  });

  it('random glides instead of jumping, and differs per fixture', () => {
    for (let p = 0; p < 5; p += 0.01) expect(Math.abs(waveLevel('random', p + 0.01) - waveLevel('random', p))).toBeLessThan(0.05);
    expect(waveLevel('random', 1.5, 0)).not.toBe(waveLevel('random', 1.5, 1));
  });
});

describe('colour', () => {
  it('converts hue to RGB', () => {
    expect(hueToRgb(0, 100)).toEqual([255, 0, 0]);
    expect(hueToRgb(60, 100)).toEqual([255, 255, 0]);
    expect(hueToRgb(120, 100)).toEqual([0, 255, 0]);
    expect(hueToRgb(240, 100)).toEqual([0, 0, 255]);
    expect(hueToRgb(360, 100)).toEqual([255, 0, 0]);
    expect(hueToRgb(200, 0)).toEqual([255, 255, 255]);
  });

  it('sweeps the short way round, or the whole wheel', () => {
    expect(mixHue(345, 35, 0.5)).toBe(370); // through red, not through green
    expect(mixHue(0, 360, 0.5)).toBe(180);
  });

  it('rainbow drives all three channels and leaves the dimmer and base alone', () => {
    const { add, at, patch } = setup();
    add('hue-rainbow-med', ['par'], { rateBpm: 60 }); // one turn per second
    expect(at(T0, 1, 2, 3, 4)).toEqual([255, 255, 0, 0]);
    expect(at(T0 + 333.334, 1, 2, 3, 4)).toEqual([255, 0, 255, 0]);
    expect(at(T0 + 666.667, 1, 2, 3, 4)).toEqual([255, 0, 0, 255]);
    expect(patch.getFixtureParams().par.red).toBe(255);
  });
});

describe('spread', () => {
  const pos = { a: { x: 500, y: 0 }, b: { x: 0, y: 0 }, c: { x: 100, y: 0 }, d: { x: 505, y: 90 } };

  it('ranks fixtures by stage position, not list order or exact distance', () => {
    expect(spreadSteps('order', ['a', 'b', 'c'], pos)).toEqual([0, 1, 2]);
    expect(spreadSteps('left-right', ['a', 'b', 'c', 'd'], pos).map(Math.abs)).toEqual([2, 0, 1, 2]); // a and d stacked
    expect(spreadSteps('right-left', ['a', 'b', 'c'], pos).map(Math.abs)).toEqual([0, 2, 1]);
    expect(spreadSteps('center-out', ['l', 'm', 'r'], { l: { x: 0, y: 0 }, m: { x: 50, y: 0 }, r: { x: 100, y: 0 } }).map(Math.abs)).toEqual([1, 0, 1]);
  });

  it('left-right makes the right-hand fixture follow the left one', () => {
    const { fx, add, at } = setup();
    fx.setPositionSource(() => POS);
    const POS = { par: { x: 300, y: 0 }, mh: { x: 0, y: 0 } };
    add('dim-saw-slow', ['par', 'mh'], { rateBpm: 60, phaseSpread: 90, spreadMode: 'left-right' });
    const [par, mh] = at(T0 + 500, 1, 22);
    expect(mh).toBe(128);
    expect(par).toBe(64); // a quarter cycle behind
  });

  it('follows a fixture that is moved on the stage', () => {
    const { fx, add, at } = setup();
    let pos: Record<string, { x: number; y: number }> = { par: { x: 0, y: 0 }, mh: { x: 300, y: 0 } };
    fx.setPositionSource(() => pos);
    add('dim-saw-slow', ['par', 'mh'], { rateBpm: 60, phaseSpread: 90, spreadMode: 'left-right' });
    expect(at(T0 + 500, 1, 22)).toEqual([128, 64]);
    pos = { ...pos, par: { x: 900, y: 0 } };
    expect(at(T0 + 500, 1, 22)).toEqual([64, 128]);
  });
});

describe('movement', () => {
  it('circles around where the fixture is aimed', () => {
    const { add, at } = setup();
    add('move-circle-med', ['mh'], { rateBpm: 60, size: 20 }); // aim 128/64, radius 25.5
    expect(at(T0, 20, 21)).toEqual([154, 64]);
    expect(at(T0 + 250, 20, 21)).toEqual([128, 90]);
    expect(at(T0 + 500, 20, 21)).toEqual([103, 64]);
  });

  it('keeps the whole shape inside the travel range', () => {
    const { add, at, patch } = setup();
    patch.applyFixtureParams('mh', { pan: 255, tilt: 0 } as any);
    add('move-circle-med', ['mh'], { rateBpm: 60, size: 40 });
    const pans: number[] = [], tilts: number[] = [];
    for (let t = 0; t < 1000; t += 25) { const [p, l] = at(T0 + t, 20, 21); pans.push(p); tilts.push(l); }
    expect(Math.max(...pans) - Math.min(...pans)).toBe(102);
    expect(Math.max(...tilts) - Math.min(...tilts)).toBe(102);
  });

  it('a pan sweep leaves tilt free, and non-movers are ignored', () => {
    const { add, at } = setup();
    add('move-pan-med', ['mh', 'par'], {});
    expect(at(T0 + 700, 21)).toEqual([64]);
    expect(at(T0 + 700, 1, 2, 3, 4)).toEqual([255, 255, 0, 0]);
    expect(moveOffset('pan', 0.25).tilt).toBe(0);
  });
});

describe('speed and tempo', () => {
  it('changing speed bends the effect instead of making it jump', () => {
    const { fx, add, at } = setup();
    const inst = add('dim-saw-slow', ['par'], { rateBpm: 6 }); // 10 s ramp
    const [before] = at(T0 + 5000, 1);
    fx.updateInstance(inst.id, { rateBpm: 60 });
    expect(at(T0 + 5000, 1)).toEqual([before]);
    expect(at(T0 + 5250, 1)[0] - before).toBeCloseTo(64, -1);
  });

  it('synced effects follow the tempo, stay together, and honour the multiplier', () => {
    const { fx, add, at } = setup();
    fx.setTempo(60, T0);
    fx.getBeat(T0);
    add('dim-saw-slow', ['par'], { tempoSync: true });
    at(T0 + 100, 1);
    add('dim-saw-slow', ['mh'], { tempoSync: true, tempoMultiplier: 0.5 });
    const beat = fx.getBeat(T0 + 100);
    const frac = (x: number) => x - Math.floor(x);
    expect(at(T0 + 600, 1, 22)).toEqual([Math.round(frac(beat + 0.5) * 255), Math.round(frac((beat + 0.5) / 2) * 255)]);
  });

  it('tapping sets the tempo and puts the beat under the finger', () => {
    const { fx } = setup();
    fx.getBeat(T0);
    fx.tapTempo(T0 + 170);
    expect(fx.getTempo()).toBe(120); // one tap is not a tempo
    for (const t of [670, 1170, 1670]) fx.tapTempo(T0 + t + 0);
    expect(fx.getTempo()).toBe(120);
    expect(fx.getBeat(T0 + 1670) % 1).toBe(0);

    // A pause starts a new count rather than averaging the gap in
    fx.tapTempo(T0 + 20_000);
    fx.tapTempo(T0 + 20_600);
    expect(fx.getTempo()).toBe(100);
    expect(fx.getBeat(T0 + 20_900) % 1).toBeCloseTo(0.5, 5);
  });

  it('keeps the tempo in range', () => {
    const { fx } = setup();
    expect(fx.setTempo(9999)).toBe(300);
    expect(fx.setTempo(1)).toBe(30);
    expect(fx.setTempo(NaN)).toBe(30);
  });
});

it('effects saved by older versions still run, but are out of the library', () => {
  const { fx, add, at } = setup();
  add('rgb-fire-r', ['par'], {});
  expect(at(T0, 2)).toEqual([218]);
  const legacy = fx.getTemplates().filter((t) => t.legacy).map((t) => t.id);
  expect(legacy).toContain('rgb-rainbow-med');
  expect(new Set(fx.getTemplates().map((t) => t.id)).size).toBe(fx.getTemplates().length);
});

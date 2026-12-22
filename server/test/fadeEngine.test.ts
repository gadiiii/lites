import { describe, it, expect, vi, afterEach } from 'vitest';
import { makeRig } from './helpers.js';
import { FadeEngine } from '../src/fadeEngine.js';

afterEach(() => vi.useRealTimers());

describe('FadeEngine', () => {
  it('interpolates linearly from the current value and finishes on target', () => {
    vi.useFakeTimers({ now: 1000 });
    const { patch } = makeRig();
    const fades = new FadeEngine(patch);
    fades.startFade({ par: { red: 55 } as any }, 1000);
    fades.tick(1500);
    expect(patch.getFixtureParams().par.red).toBeCloseTo(155);
    fades.tick(2500);
    expect(patch.getFixtureParams().par.red).toBe(55);
  });

  it('retriggering mid-fade starts from the in-flight value', () => {
    vi.useFakeTimers({ now: 0 });
    const { patch } = makeRig();
    const fades = new FadeEngine(patch);
    fades.startFade({ par: { red: 55 } as any }, 1000);
    fades.tick(500); // red ≈ 155
    vi.setSystemTime(500);
    fades.startFade({ par: { red: 255 } as any }, 1000);
    fades.tick(1000);
    expect(patch.getFixtureParams().par.red).toBeCloseTo(205);
  });

  it('skips unknown fixtures', () => {
    const { patch } = makeRig();
    const fades = new FadeEngine(patch);
    fades.startFade({ ghost: { red: 1 } as any }, 100);
    expect(() => fades.tick(Date.now() + 200)).not.toThrow();
  });
});

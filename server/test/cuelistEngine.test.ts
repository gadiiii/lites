import { describe, it, expect, vi, afterEach } from 'vitest';
import { makeRig } from './helpers.js';
import { CuelistEngine } from '../src/cuelistEngine.js';

afterEach(() => vi.useRealTimers());

function setup() {
  const rig = makeRig();
  const updates: number[] = [];
  const cues = new CuelistEngine(rig.patch, () => updates.push(1));
  cues.init({});
  return { ...rig, cues, updates };
}

describe('CuelistEngine', () => {
  it('records the current look and snaps on a zero-time GO', () => {
    const { patch, cues } = setup();
    const cl = cues.addCuelist('Main');
    cues.recordCue(cl.id, 'Red', 0, 0, 'manual');
    patch.applyFixtureParams('par', { red: 0 } as any);
    cues.go(cl.id);
    expect(patch.getFixtureParams().par.red).toBe(255);
    expect(cues.getPlayback()[cl.id].activeCueId).toBe(cues.getCuelists()[cl.id].cues[0].id);
  });

  it('split fade: rising channels use fadeIn, falling use outgoing fadeOut', () => {
    vi.useFakeTimers({ now: 0 });
    const { patch, cues } = setup();
    const cl = cues.addCuelist('Main');
    // Cue 1: red 255, green 0 (current look), fadeOut 2s
    cues.recordCue(cl.id, 'A', 0, 2, 'manual');
    patch.applyFixtureParams('par', { red: 0, green: 255 } as any);
    // Cue 2: red 0, green 255, fadeIn 1s
    cues.recordCue(cl.id, 'B', 1, 0, 'manual');
    cues.go(cl.id); // to A (instant)
    expect(patch.getFixtureParams().par).toMatchObject({ red: 255, green: 0 });
    cues.go(cl.id); // to B
    cues.tick(500);
    const p = patch.getFixtureParams().par;
    expect(p.green).toBeCloseTo(127.5); // up: 1s fadeIn
    expect(p.red).toBeCloseTo(191.25);  // down: 2s fadeOut
    cues.tick(2000);
    expect(patch.getFixtureParams().par).toMatchObject({ red: 0, green: 255 });
    expect(cues.getPlayback()[cl.id].playing).toBe(false);
  });

  it('GO past the last cue and BACK before the first are no-ops', () => {
    const { cues } = setup();
    const cl = cues.addCuelist('Main');
    cues.recordCue(cl.id, 'Only', 0, 0, 'manual');
    cues.back(cl.id);
    expect(cues.getPlayback()[cl.id].activeCueId).toBeNull();
    cues.go(cl.id);
    cues.go(cl.id);
    expect(cues.getPlayback()[cl.id].activeCueId).toBe(cues.getCuelists()[cl.id].cues[0].id);
  });

  it('follow mode auto-advances after followTime', () => {
    vi.useFakeTimers({ now: 0 });
    const { cues } = setup();
    const cl = cues.addCuelist('Main');
    cues.recordCue(cl.id, 'A', 0.1, 0, 'follow', 1);
    cues.recordCue(cl.id, 'B', 0, 0, 'manual');
    cues.go(cl.id);
    cues.tick(200); // fade completes → follow timer armed
    vi.advanceTimersByTime(1000);
    expect(cues.getPlayback()[cl.id].activeCueId).toBe(cues.getCuelists()[cl.id].cues[1].id);
  });
});

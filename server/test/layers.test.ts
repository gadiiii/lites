import { describe, it, expect } from 'vitest';
import { makeRig, makeShow } from './helpers.js';
import { FadeEngine } from '../src/fadeEngine.js';
import { CuelistEngine } from '../src/cuelistEngine.js';
import { EffectsEngine } from '../src/effectsEngine.js';
import { TimelineEngine } from '../src/timelineEngine.js';
import { registerLayers } from '../src/layers.js';

function setup() {
  const rig = makeRig();
  const fade = new FadeEngine(rig.patch);
  const cuelist = new CuelistEngine(rig.patch, () => {});
  const effects = new EffectsEngine(rig.patch);
  const timeline = new TimelineEngine(rig.patch, () => {});
  cuelist.init({});
  effects.init([]);
  timeline.init({});
  registerLayers(rig.engine, rig.patch, { fade, cuelist, effects, timeline });
  return { ...rig, fade, cuelist, effects, timeline };
}

const ch = (frame: Uint8Array, dmx: number) => frame[dmx - 1];

describe('frame composition', () => {
  it('passes the base look through untouched', () => {
    const { engine } = setup();
    const f = engine.renderFrame(0);
    expect(Array.from(f.slice(0, 4))).toEqual([255, 255, 0, 0]);
  });

  it('effects overlay the frame without touching base params or the base layer', () => {
    const { engine, patch, effects } = setup();
    // square strobe at 60 bpm: first half-cycle is max, second is min
    const inst = effects.addInstance('dim-strobe-slow', ['par'], { min: 0, max: 255 })!;
    const t0 = inst.startTime;
    expect(ch(engine.renderFrame(t0 + 750), 1)).toBe(0); // dimmer channel, min half
    expect(engine.universe[0]).toBe(255);
    expect(patch.getFixtureParams().par.dimmer).toBe(255);
  });

  it('an effect is not clobbered by a cue fade on the same fixture', () => {
    const { engine, patch, cuelist, effects } = setup();
    const cl = cuelist.addCuelist('Main');
    patch.applyFixtureParams('par', { dimmer: 100 } as any);
    cuelist.recordCue(cl.id, 'Dim 100', 0, 0, 'manual');
    patch.applyFixtureParams('par', { dimmer: 255 } as any);
    cuelist.recordCue(cl.id, 'Dim 255', 5, 0, 'manual');
    cuelist.go(cl.id);
    cuelist.go(cl.id); // fading for 5 s
    const inst = effects.addInstance('dim-strobe-slow', ['par'], {})!;
    expect(ch(engine.renderFrame(inst.startTime + 750), 1)).toBe(0);
    expect(ch(engine.renderFrame(inst.startTime + 1250), 1)).toBe(255);
  });

  it('removing an effect returns output to base and reports the base value', () => {
    const { engine, patch, effects } = setup();
    const inst = effects.addInstance('dim-strobe-slow', ['par'], {})!;
    engine.renderFrame(inst.startTime + 750);
    patch.takeDirtyLive();
    effects.removeInstance(inst.id);
    expect(ch(engine.renderFrame(inst.startTime + 800), 1)).toBe(255);
    expect(patch.takeDirtyLive()).toEqual({ par: { dimmer: 255 } });
  });

  it('only reports overlay values that changed', () => {
    const { engine, patch, effects } = setup();
    const inst = effects.addInstance('dim-strobe-slow', ['par'], {})!;
    engine.renderFrame(inst.startTime + 10);
    expect(patch.takeDirtyLive()).toEqual({ par: { dimmer: 255 } });
    engine.renderFrame(inst.startTime + 20); // still max
    expect(patch.takeDirtyLive()).toBeNull();
  });

  it('ignores overlay writes outside of frame composition', () => {
    const { engine, patch } = setup();
    patch.writeRawParam('par', 'red', 0);
    expect(engine.universe[1]).toBe(255);
    expect(ch(engine.renderFrame(0), 2)).toBe(255);
  });
});

describe('grand master and blackout', () => {
  it('master scales dimmer channels, and emitters of fixtures without a dimmer', () => {
    const { engine } = setup();
    engine.setMasterDimmer(128);
    const f = engine.renderFrame(0);
    expect(ch(f, 1)).toBe(128);              // par dimmer
    expect(ch(f, 2)).toBe(255);              // par red: controlled via its dimmer
    expect(ch(f, 11)).toBe(Math.round(200 * 128 / 255)); // RGB bar green
    expect(ch(f, 20)).toBe(128);             // mover pan untouched
  });

  it('blackout kills intensity but leaves position channels alone', () => {
    const { engine } = setup();
    engine.setBlackout(true);
    const f = engine.renderFrame(0);
    expect(ch(f, 1)).toBe(0);   // par dimmer
    expect(ch(f, 11)).toBe(0);  // bar green
    expect(ch(f, 22)).toBe(0);  // mover dimmer
    expect(ch(f, 20)).toBe(128); // mover pan
    expect(ch(f, 21)).toBe(64);  // mover tilt
    expect(engine.universe[0]).toBe(255); // base preserved
    engine.setBlackout(false);
    expect(ch(engine.renderFrame(0), 1)).toBe(255);
  });

  it('blackout also wins over effects', () => {
    const { engine, effects } = setup();
    const inst = effects.addInstance('dim-strobe-slow', ['par'], {})!;
    engine.setBlackout(true);
    expect(ch(engine.renderFrame(inst.startTime + 10), 1)).toBe(0);
  });
});

describe('timelines', () => {
  function withTimeline() {
    const s = setup();
    const tl = s.timeline.addTimeline('T', 4000);
    s.timeline.addEvent(tl.id, { time: 1000, fixtureId: 'par', param: 'red', value: 0, fadeIn: 1000 });
    s.timeline.addEvent(tl.id, { time: 3000, fixtureId: 'par', param: 'red', value: 100, fadeIn: 0 });
    return { ...s, tl };
  }

  it('ramps from base, holds after the event, then steps from the previous event value', () => {
    const { engine, timeline, tl } = withTimeline();
    timeline.go(tl.id);
    const start = timeline['playback'].get(tl.id)!.startRealMs;
    expect(ch(engine.renderFrame(start + 500), 2)).toBe(255);   // before first event → base
    expect(ch(engine.renderFrame(start + 1500), 2)).toBe(128);  // halfway 255 → 0
    expect(ch(engine.renderFrame(start + 2500), 2)).toBe(0);    // held
    expect(ch(engine.renderFrame(start + 3100), 2)).toBe(100);
  });

  it('holds its look when parked at the end and releases when rewound', () => {
    const { engine, timeline, tl } = withTimeline();
    timeline.go(tl.id);
    const start = timeline['playback'].get(tl.id)!.startRealMs;
    expect(ch(engine.renderFrame(start + 5000), 2)).toBe(100);
    expect(timeline.getPlayback()[tl.id].playing).toBe(false);
    expect(ch(engine.renderFrame(start + 6000), 2)).toBe(100); // still held
    timeline.jump(tl.id, 0);
    expect(ch(engine.renderFrame(start + 7000), 2)).toBe(255);
  });

  it('loops seamlessly', () => {
    const { engine, timeline, tl } = withTimeline();
    timeline.updateTimeline(tl.id, { loop: true });
    timeline.go(tl.id);
    const start = timeline['playback'].get(tl.id)!.startRealMs;
    expect(ch(engine.renderFrame(start + 4000 + 1500), 2)).toBe(128);
    expect(timeline.getPlayback()[tl.id].playing).toBe(true);
  });
});

describe('lights whose dimmer channel is ignored in color', () => {
  function setupSlimPar(profile: object = {}) {
    const show = makeShow();
    show.profiles.RGBD = {
      id: 'RGBD', name: 'Chauvet SlimPAR T12 BT (7ch)', channelCount: 7,
      params: { red: 0, green: 1, blue: 2, strobe: 3, auto: 4, speed: 5, dimmer: 6 }, ...profile,
    };
    show.fixtures.par.address = 1;
    show.fixtureParams.par = { dimmer: 128, red: 255, green: 100, blue: 0, strobe: 9, auto: 0, speed: 0 } as any;
    const rig = makeRig(show);
    return { ...rig, sent: (t = 0) => Array.from(rig.engine.renderFrame(t).slice(0, 7)) };
  }

  it('dims the colors and leaves the other channels alone', () => {
    const { sent, patch } = setupSlimPar();
    expect(sent()).toEqual([128, 50, 0, 9, 0, 0, 128]);
    expect(sent()).toEqual([128, 50, 0, 9, 0, 0, 128]); // not dimmed again each frame
    expect(patch.getFixtureParams().par.red).toBe(255);
  });

  it('follows master, blackout and dimmer effects', () => {
    const { engine, patch, sent } = setupSlimPar();
    patch.applyFixtureParams('par', { dimmer: 255 } as any);
    engine.setMasterDimmer(51);
    expect(sent().slice(0, 3)).toEqual([51, 20, 0]);
    engine.setMasterDimmer(255);
    engine.setBlackout(true);
    expect(sent().slice(0, 3)).toEqual([0, 0, 0]);
    engine.setBlackout(false);

    const effects = new EffectsEngine(patch);
    effects.init([]);
    engine.registerOverlayProcessor((t) => effects.tick(t));
    const inst = effects.addInstance('dim-strobe-slow', ['par'], { min: 0, max: 255 })!;
    expect(sent(inst.startTime + 750).slice(0, 3)).toEqual([0, 0, 0]);
    expect(sent(inst.startTime + 1250).slice(0, 3)).toEqual([255, 100, 0]);
  });

  it('is only used where the profile or the model calls for it', () => {
    expect(setupSlimPar({ dimsWithColor: false }).sent().slice(0, 3)).toEqual([255, 100, 0]);
    expect(setupSlimPar({ name: 'Some par' }).sent().slice(0, 3)).toEqual([255, 100, 0]);
    expect(setupSlimPar({ name: 'Some par', dimsWithColor: true }).sent().slice(0, 3)).toEqual([128, 50, 0]);
  });

  it('can be turned on for a light already in the show', () => {
    const { patch, sent } = setupSlimPar({ name: 'Some par' });
    patch.updateProfile('RGBD', { dimsWithColor: true });
    expect(sent().slice(0, 3)).toEqual([128, 50, 0]);
  });
});

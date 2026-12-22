import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';
import type { Position, Profile } from '@lites/shared';
import { makeRig, makeShow } from './helpers.js';
import { FadeEngine } from '../src/fadeEngine.js';
import { CuelistEngine } from '../src/cuelistEngine.js';
import { EffectsEngine } from '../src/effectsEngine.js';
import { followPosition, linkAims } from '../src/positions.js';
import { openShutter, panTiltFine, repairEntry } from '../src/oflChannels.js';

const MH16: Profile = {
  id: 'MH16', name: '16-bit', channelCount: 7,
  params: { pan: 0, panFine: 1, tilt: 2, tiltFine: 3, dimmer: 4, gobo: 5, strobe: 6 }, defaults: { strobe: 32 },
};
function rig16(mounting = {}) {
  const show = makeShow() as any;
  show.profiles.MH16 = MH16;
  show.fixtures.big = { id: 'big', name: 'Big', address: 101, profileId: 'MH16', ...mounting };
  show.fixtureParams.big = { pan: 0, tilt: 0, dimmer: 0, gobo: 0, strobe: 0 };
  const rig = makeRig(show);
  const bytes = () => [...rig.engine.renderFrame(Date.now())].slice(100, 107);
  return { ...rig, bytes };
}

describe('16-bit movement', () => {
  it('splits pan and tilt over the coarse and fine channels', () => {
    const { patch, bytes } = rig16();
    patch.applyFixtureParams('big', { pan: 127.5, tilt: 255 });
    expect(bytes().slice(0, 4)).toEqual([128, 0, 255, 255]);
  });

  it('moves in steps far smaller than one coarse step', () => {
    const { patch, bytes } = rig16();
    const at = (pan: number) => { patch.applyFixtureParams('big', { pan }); const [c, f] = bytes(); return c * 256 + f; };
    expect(at(100.5) - at(100)).toBeGreaterThan(100);
    expect(at(100.02)).toBeGreaterThan(at(100));
  });

  it('ignores values aimed at a fine channel directly', () => {
    const { patch, bytes } = rig16();
    patch.applyFixtureParams('big', { pan: 10, panFine: 200 } as any);
    expect(bytes().slice(0, 2)).toEqual([10, 10]);
  });

  it('drives fine channels from movement effects too', () => {
    const { engine, patch } = rig16();
    patch.applyFixtureParams('big', { pan: 127.5, tilt: 127.5 });
    const fx = new EffectsEngine(patch);
    engine.registerOverlayProcessor((t) => fx.tick(t));
    fx.addInstance('move-pan-slow', ['big'], {});
    const now = Date.now();
    const fine = new Set(Array.from({ length: 20 }, (_, i) => engine.renderFrame(now + i * 25)[101]));
    expect(fine.size).toBeGreaterThan(10);
  });

  it('still rounds on 8-bit lights', () => {
    const { engine, patch } = makeRig();
    patch.applyFixtureParams('mh', { pan: 99.6 });
    expect(engine.renderFrame(0)[19]).toBe(100);
  });
});

describe('mounting', () => {
  it('inverts each axis', () => {
    const { patch, bytes } = rig16({ panInvert: true });
    patch.applyFixtureParams('big', { pan: 0, tilt: 0 });
    expect(bytes().slice(0, 4)).toEqual([255, 255, 0, 0]);
  });

  it('swaps pan and tilt, inverting the direction the operator sees', () => {
    const { patch, bytes } = rig16({ panTiltSwap: true, panInvert: true });
    patch.applyFixtureParams('big', { pan: 0, tilt: 10 });
    expect(bytes().slice(0, 4)).toEqual([10, 10, 255, 255]);
  });

  it('applies as soon as it is changed', () => {
    const { patch, bytes } = rig16();
    patch.updateFixture('big', { tiltInvert: true });
    expect(bytes().slice(0, 4)).toEqual([0, 0, 255, 255]);
  });
});

describe('starting values', () => {
  it('centers a new moving light and applies the profile defaults to the output', () => {
    const { patch, engine } = rig16();
    const f = patch.addFixture('New', 201, 'MH16')!;
    expect(patch.getFixtureParams()[f.id]).toEqual({ pan: 127.5, tilt: 127.5, dimmer: 0, gobo: 0, strobe: 32 });
    expect([...engine.renderFrame(0)].slice(200, 207)).toEqual([128, 0, 128, 0, 0, 0, 32]);
  });

  it('keeps values and clears old channels when a profile in use is edited', () => {
    const { patch, bytes } = rig16();
    patch.applyFixtureParams('big', { dimmer: 200 });
    patch.updateProfile('MH16', { params: { pan: 0, tilt: 1, dimmer: 2, zoom: 3 }, defaults: { zoom: 9 } });
    expect(bytes()).toEqual([0, 0, 200, 9, 0, 0, 0]);
  });
});

describe('fades', () => {
  it('jump gobos and shutters but glide position', () => {
    const { patch } = rig16();
    const fades = new FadeEngine(patch);
    fades.startFade({ big: { pan: 200, gobo: 80, strobe: 40 } }, 1000);
    fades.tick(Date.now() + 500);
    const p = patch.getFixtureParams().big;
    expect(p.gobo).toBe(80);
    expect(p.strobe).toBe(40);
    expect(p.pan).toBeGreaterThan(90);
    expect(p.pan).toBeLessThan(110);
  });

  it('let go of a param that is set by hand', () => {
    const { patch } = rig16();
    const fades = new FadeEngine(patch);
    fades.startFade({ big: { pan: 200, tilt: 200 } }, 1000);
    fades.release({ big: { pan: 5 } });
    fades.tick(Date.now() + 2000);
    expect(patch.getFixtureParams().big).toMatchObject({ pan: 0, tilt: 200 });
  });

  it('move both axes over the same time in a cue, even when one goes down', () => {
    const { patch } = rig16();
    patch.applyFixtureParams('big', { pan: 200, tilt: 0 });
    const cues = new CuelistEngine(patch, () => {});
    cues.init({ c: { id: 'c', name: 'C', cues: [
      { id: 'q', label: 'Q', number: 1, values: { big: { pan: 0, tilt: 200 } }, fadeIn: 1, fadeOut: 0, followMode: 'manual' },
    ] } });
    cues.go('c');
    cues.tick(Date.now() + 500);
    const p = patch.getFixtureParams().big;
    expect(p.pan).toBeCloseTo(100, -1);
    expect(p.tilt).toBeCloseTo(100, -1);
  });
});

describe('saved positions', () => {
  const pos = (id: string, aims: Position['aims']): Position => ({ id, name: id, aims, createdAt: 0 });
  const pulpit = pos('pulpit', { a: { pan: 10, tilt: 20 }, b: { pan: 30, tilt: 40 } });
  const values = { a: { pan: 10, tilt: 20, dimmer: 255 }, b: { pan: 30, tilt: 40 }, c: { pan: 10, tilt: 20 } };

  it('links the lights that are at a position', () => {
    expect(linkAims(values, { pulpit })).toEqual({ a: 'pulpit', b: 'pulpit' });
    expect(linkAims({ a: { pan: 11, tilt: 20 } }, { pulpit })).toBeUndefined();
  });

  it('prefers the position most of the lights share', () => {
    const solo = pos('solo', { a: { pan: 10, tilt: 20 } });
    expect(linkAims(values, { pulpit, solo })?.a).toBe('pulpit');
    expect(linkAims(values, { solo, pulpit })?.a).toBe('pulpit');
  });

  it('re-aims linked lights only, and leaves everything else in the look', () => {
    const moved = pos('pulpit', { a: { pan: 99, tilt: 98 }, b: { pan: 30, tilt: 40 } });
    const next = followPosition({ values, aimedAt: { a: 'pulpit' } }, moved)!;
    expect(next.a).toEqual({ pan: 99, tilt: 98, dimmer: 255 });
    expect(next.c).toEqual({ pan: 10, tilt: 20 });
    expect(values.a.pan).toBe(10);
    expect(followPosition({ values }, moved)).toBeNull();
  });
});

describe('fixture library', () => {
  const lib = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../src/assets/ofl-starter.json'), 'utf8')) as any[];

  it('never reports fewer channels than the profile uses, or doubles one up', () => {
    for (const e of lib.map(repairEntry)) {
      const offsets = Object.values(e.params) as number[];
      expect(e.channelCount, e.name).toBeGreaterThan(Math.max(...offsets));
      expect(new Set(offsets).size, e.name).toBe(offsets.length);
    }
  });

  it('finds the fine channels the bundled file left out', () => {
    const spica = repairEntry(lib.find((e) => e.name === 'Spica 250M (16bit)'));
    expect(spica).toMatchObject({ channelCount: 16, params: { pan: 0, panFine: 1, tilt: 2, tiltFine: 3 } });
  });

  it('reads fine channels and the open shutter from full library data', () => {
    const available = {
      Pan: { fineChannelAliases: ['Pan fine'] }, Tilt: { fineChannelAliases: ['Tilt fine'] },
      Shutter: { capabilities: [{ shutterEffect: 'Closed', dmxRange: [0, 9] as [number, number] }, { shutterEffect: 'Open', dmxRange: [10, 20] as [number, number] }] },
    };
    expect(panTiltFine(['Pan', 'Tilt', 'Pan fine', 'Tilt fine'], available, new Map([['Pan', 'pan'], ['Tilt', 'tilt']]))).toEqual({ panFine: 2, tiltFine: 3 });
    expect(openShutter(available.Shutter)).toBe(15);
    expect(openShutter({ capabilities: [{ shutterEffect: 'Open', dmxRange: [0, 9] }] })).toBeUndefined();
  });
});

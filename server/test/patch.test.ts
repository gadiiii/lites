import { describe, it, expect } from 'vitest';
import { makeRig } from './helpers.js';

describe('Patch', () => {
  it('hydrates the universe from persisted params (1-indexed addresses)', () => {
    const { engine } = makeRig();
    expect(Array.from(engine.universe.slice(0, 4))).toEqual([255, 255, 0, 0]);
    expect(Array.from(engine.universe.slice(9, 12))).toEqual([0, 200, 0]);
    expect(Array.from(engine.universe.slice(19, 23))).toEqual([128, 64, 200, 10]);
  });

  it('merges partial updates, clamps and rounds', () => {
    const { engine, patch } = makeRig();
    const merged = patch.applyFixtureParams('par', { green: 300, blue: 12.6 } as any);
    expect(merged).toMatchObject({ dimmer: 255, red: 255, green: 300, blue: 12.6 });
    expect(Array.from(engine.universe.slice(0, 4))).toEqual([255, 255, 255, 13]);
  });

  it('returns null for unknown fixtures', () => {
    const { patch } = makeRig();
    expect(patch.applyFixtureParams('nope', { red: 1 } as any)).toBeNull();
  });

  it('tracks dirty live values and drains them', () => {
    const { patch } = makeRig();
    patch.applyFixtureParams('par', { red: 10 } as any);
    patch.applyFixtureParams('par', { red: 20 } as any);
    expect(patch.takeDirtyLive()).toEqual({ par: { red: 20 } });
    expect(patch.takeDirtyLive()).toBeNull();
  });

  it('detects overlapping address ranges', () => {
    const { patch } = makeRig();
    expect(patch.checkAddressConflict(3, 4).map((c) => c.fixtureId)).toEqual(['par']);
    expect(patch.checkAddressConflict(5, 4)).toEqual([]);
    expect(patch.checkAddressConflict(1, 4, 'par')).toEqual([]);
  });

  it('clears old channels when a fixture moves address', () => {
    const { engine, patch } = makeRig();
    patch.updateFixture('par', { address: 100 });
    expect(Array.from(engine.universe.slice(0, 4))).toEqual([0, 0, 0, 0]);
    expect(Array.from(engine.universe.slice(99, 103))).toEqual([255, 255, 0, 0]);
  });

  it('removes deleted fixtures from groups and zeroes their channels', () => {
    const { engine, patch } = makeRig();
    const g = patch.addGroup('All', ['par', 'bar']);
    patch.deleteFixture('par');
    expect(patch.getGroups()[g.id].fixtureIds).toEqual(['bar']);
    expect(Array.from(engine.universe.slice(0, 4))).toEqual([0, 0, 0, 0]);
  });

  it('refuses to delete a profile that is in use', () => {
    const { patch } = makeRig();
    expect(patch.deleteProfile('RGB').success).toBe(false);
  });
});

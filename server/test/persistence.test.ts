import { describe, it, expect, vi, afterEach } from 'vitest';
import fs from 'fs/promises';
import os from 'os';
import path from 'path';
import { Persistence } from '../src/persistence.js';
import { makeShow } from './helpers.js';

afterEach(() => vi.useRealTimers());

async function tmpFile() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'lites-test-'));
  return path.join(dir, 'show.json');
}

describe('Persistence', () => {
  it('round-trips a show and strips transient fields', async () => {
    const file = await tmpFile();
    const p = new Persistence(file);
    const show = { ...makeShow(), blackout: true };
    p.scheduleSave(show);
    await p.flush();
    const loaded = await new Persistence(file).load();
    expect(loaded.fixtures).toEqual(show.fixtures);
    expect(loaded.blackout).toBe(false);
  });

  it('debounces bursts but never waits longer than the max', async () => {
    vi.useFakeTimers();
    const p = new Persistence(await tmpFile());
    const spy = vi.spyOn(p, 'flush').mockResolvedValue();
    for (let i = 0; i < 60; i++) {   // a change every 100 ms for 6 s
      p.scheduleSave(makeShow());
      vi.advanceTimersByTime(100);
    }
    expect(spy).toHaveBeenCalledTimes(1); // forced at the 5 s mark
  });
});

describe('backups', () => {
  const MIN = 60_000;
  const withPreset = (name: string) => ({
    ...makeShow(),
    presets: { p: { id: 'p', name, values: {}, createdAt: 0 } },
  });
  /** Opens a saved show at 10:00 and returns a way to save it at later times. */
  async function session(show = withPreset('first')) {
    const file = await tmpFile();
    await fs.writeFile(file, JSON.stringify(show));
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-21T10:00:00') });
    const p = new Persistence(file);
    await p.load();
    const save = async (minutes: number, s: ReturnType<typeof makeShow>) => {
      vi.setSystemTime(new Date('2026-12-21T10:00:00').getTime() + minutes * MIN);
      p.scheduleSave(s);
      await p.flush();
    };
    const names = async () => Promise.all((await p.listBackups()).map(async (b) =>
      `${b.reason}:${(await p.readBackup(b.id))!.presets.p?.name}`));
    return { file, p, save, names };
  }

  it('copies the show at startup, but not again if nothing changed', async () => {
    const { file, names } = await session();
    expect(await names()).toEqual(['start:first']);
    const again = new Persistence(file);
    await again.load();
    expect(await again.listBackups()).toHaveLength(1);
  });

  it('keeps the version before a change, at most every 10 minutes', async () => {
    const { save, names } = await session();
    await save(1, withPreset('second'));   // the startup copy covers "first"
    await save(5, withPreset('third'));    // too soon
    expect(await names()).toEqual(['start:first']);
    await save(90, withPreset('mistake')); // so "third" can be brought back
    expect(await names()).toEqual(['auto:third', 'start:first']);
  });

  it('ignores faders and running effects', async () => {
    const { save, names } = await session();
    await save(1, withPreset('second'));
    const live = withPreset('second');
    live.fixtureParams = { ...live.fixtureParams, par: { ...live.fixtureParams.par, dimmer: 7 } };
    await save(60, { ...live, masterDimmer: 12, tempoBpm: 90 });
    expect(await names()).toEqual(['start:first']);
  });

  it('keeps the newest 30, one a day before that, and saved ones apart', async () => {
    const { p, save } = await session();
    await p.backUp(withPreset('by hand'), 'manual');
    for (let day = 0; day < 4; day++) {
      for (let i = 0; i < 15; i++) await save(day * 1440 + 20 + i * 11, withPreset(`${day}-${i}`));
    }
    const list = await p.listBackups();
    expect(list.filter((b) => b.reason === 'manual')).toHaveLength(1);
    expect(list.length).toBeGreaterThan(31);
    expect(list.length).toBeLessThan(36);
    expect(new Set(list.map((b) => new Date(b.createdAt).toDateString())).size).toBe(4);
  });

  it('recovers a damaged show from the newest backup and keeps the damaged file', async () => {
    const { file } = await session();
    await fs.writeFile(file, '{"fixtures": {"par"');
    const p = new Persistence(file);
    expect((await p.load()).presets.p.name).toBe('first');
    expect(p.recovery?.from).toBeTruthy();
    await p.flush();
    expect(JSON.parse(await fs.readFile(file, 'utf8')).presets.p.name).toBe('first');
    const damaged = (await fs.readdir(path.join(path.dirname(file), 'backups'))).find((n) => n.includes('damaged'))!;
    expect(await fs.readFile(path.join(path.dirname(file), 'backups', damaged), 'utf8')).toBe('{"fixtures": {"par"');
    expect((await p.listBackups()).map((b) => b.reason)).toEqual(['start']); // nothing in it to restore
  });

  it('starts a new show when a damaged file has no backup', async () => {
    const file = await tmpFile();
    await fs.writeFile(file, '');
    const p = new Persistence(file);
    expect(Object.keys((await p.load()).fixtures).length).toBeGreaterThan(0);
    expect(p.recovery).toEqual({ from: null });
  });

  it('only reads its own files', async () => {
    const { p } = await session();
    for (const id of ['../show', '../../etc/passwd', 'nope', '2026-12-21T10-00-00-000Z.start/../../show']) {
      expect(await p.readBackup(id)).toBeNull();
    }
  });

  it('saves the show even when a backup cannot be written', async () => {
    const { file, save } = await session();
    const dir = path.join(path.dirname(file), 'backups');
    await fs.rm(dir, { recursive: true });
    await fs.writeFile(dir, 'in the way');
    await save(1, withPreset('second'));
    await save(60, withPreset('third'));
    expect(JSON.parse(await fs.readFile(file, 'utf8')).presets.p.name).toBe('third');
  });
});

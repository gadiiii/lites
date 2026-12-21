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

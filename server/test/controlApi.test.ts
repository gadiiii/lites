/**
 * End-to-end: boots the real server (null DMX output, temp show file) and
 * drives the HTTP control API while a WebSocket client watches.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import WebSocket from 'ws';
import { makeShow } from './helpers.js';
import type { ControlStatus } from '@lites/shared';

const API_KEY = 'test-key-123';
let base = '';
let shutdown: () => Promise<void>;

function buildShow() {
  const show = makeShow() as any;
  show.groups = { g1: { id: 'g1', name: 'Front', fixtureIds: ['par', 'bar'] } };
  show.presets = { p1: { id: 'p1', name: 'Red wash', values: { par: { red: 255 } }, createdAt: 0 } };
  show.cuelists = {
    c1: {
      id: 'c1', name: 'Main',
      cues: [
        { id: 'q1', label: 'Opening', number: 1, values: { par: { dimmer: 50 } }, fadeIn: 0, fadeOut: 0, followMode: 'manual' },
        { id: 'q2', label: 'Verse', number: 2, values: { par: { dimmer: 150 } }, fadeIn: 0, fadeOut: 0, followMode: 'manual' },
      ],
    },
  };
  show.timelines = { t1: { id: 't1', name: 'Intro', duration: 10000, events: [], loop: false } };
  show.outputDriverConfig = { driver: 'null' };
  show.oscConfig = { enabled: false, port: 9 };
  return show;
}

async function api(method: string, p: string, body?: unknown, key: string | null = API_KEY) {
  const res = await fetch(base + p, {
    method,
    headers: { 'Content-Type': 'application/json', ...(key ? { Authorization: `Bearer ${key}` } : {}) },
    body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
  });
  return { status: res.status, json: (await res.json()) as any };
}

beforeAll(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lites-e2e-'));
  const showFile = path.join(dir, 'show.json');
  fs.writeFileSync(showFile, JSON.stringify(buildShow()));
  process.env.SHOW_FILE = showFile;
  process.env.OUTPUT_DRIVER = 'null';
  process.env.ADMIN_PASSWORD = 'secret';
  process.env.API_KEY = API_KEY;
  process.env.WS_PORT = String(41000 + Math.floor(Math.random() * 2000));
  const { startServer } = await import('../src/index.js');
  const srv = await startServer();
  base = `http://127.0.0.1:${srv.port}`;
  shutdown = srv.shutdown;
}, 20000);

afterAll(async () => { await shutdown?.(); });

describe('auth', () => {
  it('rejects requests without a key', async () => {
    expect((await api('GET', '/api/status', undefined, null)).status).toBe(401);
    expect((await api('GET', '/api/status', undefined, 'wrong')).status).toBe(401);
  });

  it('accepts the API key as a login password', async () => {
    const r = await api('POST', '/api/auth/login', { password: API_KEY }, null);
    expect(r.status).toBe(200);
    expect((await api('GET', '/api/status', undefined, r.json.token)).status).toBe(200);
  });
});

describe('control API', () => {
  it('reports a status summary', async () => {
    const { status, json } = await api('GET', '/api/status');
    const s = json as ControlStatus;
    expect(status).toBe(200);
    expect(s.cuelists[0]).toMatchObject({ id: 'c1', name: 'Main', activeCue: null, nextCue: { id: 'q1', label: 'Opening' } });
    expect(s.presets).toEqual([{ id: 'p1', name: 'Red wash' }]);
    expect(s.groups[0]).toMatchObject({ id: 'g1', name: 'Front' });
    expect(s.timelines[0]).toMatchObject({ id: 't1', playing: false, durationMs: 10000 });
  });

  it('runs cuelist GO and reports the new active/next cue', async () => {
    const r = await api('POST', '/api/control', { type: 'cuelistGo', cuelistId: 'c1' });
    expect(r.status).toBe(200);
    expect(r.json.status.cuelists[0].activeCue.label).toBe('Opening');
    expect(r.json.status.cuelists[0].nextCue.label).toBe('Verse');
  });

  it('runs an array of commands in order', async () => {
    const r = await api('POST', '/api/control', [
      { type: 'setMasterDimmer', value: 255 },
      { type: 'adjustMasterDimmer', delta: -55 },
      { type: 'toggleBlackout' },
    ]);
    expect(r.json.status).toMatchObject({ masterDimmer: 200, blackout: true });
    await api('POST', '/api/control', { type: 'toggleBlackout' });
  });

  it('broadcasts group changes to connected clients', async () => {
    const tokenRes = await api('POST', '/api/auth/login', { password: 'secret' }, null);
    const ws = new WebSocket(base.replace('http', 'ws') + `/ws?token=${tokenRes.json.token}`);
    const updates: any[] = [];
    await new Promise<void>((resolve) => ws.on('message', (d) => {
      const m = JSON.parse(d.toString());
      if (m.type === 'state') resolve();
      if (m.type === 'dmxUpdate') updates.push(m);
    }));
    await api('POST', '/api/control', { type: 'setGroup', groupId: 'g1', params: { green: 77 } });
    await new Promise((r) => setTimeout(r, 150));
    ws.close();
    expect(updates.some((u) => u.fixtures.par?.green === 77 && u.fixtures.bar?.green === 77)).toBe(true);
  });

  it('returns 404 for unknown ids, 403 for editing commands, 400 for bad input', async () => {
    expect((await api('POST', '/api/control', { type: 'cuelistGo', cuelistId: 'nope' })).status).toBe(404);
    expect((await api('POST', '/api/control', { type: 'jumpToCue', cuelistId: 'c1', cueId: 'nope' })).status).toBe(404);
    expect((await api('POST', '/api/control', { type: 'recallPreset', presetId: 'nope' })).status).toBe(404);
    expect((await api('POST', '/api/control', { type: 'setGroup', groupId: 'nope', params: {} })).status).toBe(404);
    expect((await api('POST', '/api/control', { type: 'deleteFixture', fixtureId: 'par' })).status).toBe(403);
    expect((await api('POST', '/api/control', { type: 'setMasterDimmer', value: 999 })).status).toBe(400);
    expect((await api('POST', '/api/control', '{not json')).status).toBe(400);
  });

  it('sets, nudges and taps the tempo, and tells connected clients', async () => {
    const ws = new WebSocket(`${base.replace('http', 'ws')}/ws?token=${API_KEY}`);
    const bpms: number[] = [];
    ws.on('message', (d) => { const m = JSON.parse(d.toString()); if (m.type === 'tempoUpdate') bpms.push(m.bpm); });
    await new Promise((r) => ws.on('open', r));
    const set = await api('POST', '/api/control', [{ type: 'setTempo', bpm: 128 }, { type: 'adjustTempo', delta: -3 }]);
    expect(set.json.status.tempoBpm).toBe(125);
    expect((await api('POST', '/api/control', { type: 'tapTempo' })).json.status.tempoBpm).toBe(125); // one tap: beat only
    expect((await api('POST', '/api/control', { type: 'setTempo', bpm: 5 })).status).toBe(400);
    await new Promise((r) => setTimeout(r, 50));
    ws.close();
    expect(bpms.slice(-3)).toEqual([128, 125, 125]);
  });
});

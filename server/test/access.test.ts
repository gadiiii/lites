/** Boots the real server without ADMIN_PASSWORD and sets a password from the app. */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import WebSocket from 'ws';
import { Auth } from '../src/auth.js';
import { makeShow } from './helpers.js';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lites-access-'));
const file = path.join(dir, 'access.json');
let base = '';
let shutdown: () => Promise<void>;

async function post(p: string, body: object = {}, token = '', headers: Record<string, string> = {}) {
  const res = await fetch(base + p, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(token && { Authorization: `Bearer ${token}` }), ...headers },
    body: JSON.stringify(body),
  });
  return { status: res.status, json: await res.json() as any };
}
const works = async (token: string) =>
  (await fetch(`${base}/api/auth/check`, { headers: { Authorization: `Bearer ${token}` } })).status === 200;

/** Resolves to the close code, or 'open' once connected. */
async function socket(query: string) {
  const ws = new WebSocket(`${base.replace('http', 'ws')}/ws?${query}`);
  const closed = new Promise<number>((r) => ws.on('close', r));
  const opened = await new Promise<boolean>((r) => { ws.on('open', () => r(true)); ws.on('error', () => r(false)); });
  return { ws, opened, closed };
}

beforeAll(async () => {
  const show = { ...makeShow(), outputDriverConfig: { driver: 'null' }, oscConfig: { enabled: false, port: 9 } };
  fs.writeFileSync(path.join(dir, 'show.json'), JSON.stringify(show));
  process.env.SHOW_FILE = path.join(dir, 'show.json');
  process.env.OUTPUT_DRIVER = 'null';
  process.env.ADMIN_PASSWORD = '';
  process.env.API_KEY = 'companion-key';
  process.env.WS_PORT = String(45000 + Math.floor(Math.random() * 2000));
  const { startServer } = await import('../src/index.js');
  const srv = await startServer();
  base = `http://127.0.0.1:${srv.port}`;
  shutdown = srv.shutdown;
}, 20000);
afterAll(async () => { await shutdown?.(); });

describe('password set from the app', () => {
  it('locks the admin side, keeps the performer page open, and signs devices out on a change', async () => {
    const early = await socket('');
    const performer = await socket('role=simple');
    expect(early.opened).toBe(true);
    expect((await post('/api/auth/password', { password: 'short' })).status).toBe(400);

    const set = await post('/api/auth/password', { password: 'sunday-lights' });
    expect(set.status).toBe(200);
    expect(await early.closed).toBe(4401); // was in without a password
    expect(performer.ws.readyState).toBe(WebSocket.OPEN);
    expect((await socket('')).opened).toBe(false);
    expect((await socket('role=simple')).opened).toBe(true);
    expect(await works(set.json.token)).toBe(true);

    const ipad = (await post('/api/auth/login', { password: 'sunday-lights' })).json.token as string;
    const ipadSocket = await socket(`token=${ipad}`);
    expect(ipadSocket.opened).toBe(true);

    // Being signed in isn't enough to change it
    expect((await post('/api/auth/password', { password: 'something-else' }, ipad)).status).toBe(401);
    expect((await post('/api/auth/password', { current: 'companion-key', password: 'something-else' }, ipad)).status).toBe(401);
    const changed = await post('/api/auth/password', { current: 'sunday-lights', password: 'something-else' }, set.json.token);
    expect(changed.status).toBe(200);
    expect(await ipadSocket.closed).toBe(4401);
    expect(await works(ipad)).toBe(false);
    expect((await post('/api/auth/login', { password: 'sunday-lights' })).status).toBe(401);
    expect(await works('companion-key')).toBe(true);

    await post('/api/auth/logout', {}, changed.json.token);
    expect(await works(changed.json.token)).toBe(false);
  }, 15000);

  it('refuses to shut down without the password, or for another website', async () => {
    expect((await post('/api/shutdown')).status).toBe(401);
    expect((await post('/api/system-shutdown')).status).toBe(401);
    expect((await post('/api/shutdown', {}, 'companion-key', { Origin: 'http://evil.example' })).status).toBe(403);
    expect((await fetch(`${base}/api/status?key=companion-key`)).status).toBe(200); // still running
  });

  it('never puts the password in the show', async () => {
    const show = fs.readFileSync(path.join(dir, 'show.json'), 'utf8');
    const access = fs.readFileSync(file, 'utf8');
    expect(show).not.toContain('something-else');
    expect(access).not.toContain('something-else');
    expect(show).not.toContain(JSON.parse(access).hash);
    expect(fs.statSync(file).mode & 0o077).toBe(0); // only the owner can read it
  });

  it('opens up again when the password is removed', async () => {
    const { token } = (await post('/api/auth/login', { password: 'something-else' })).json;
    expect((await post('/api/auth/password', { current: 'something-else', password: null }, token)).status).toBe(200);
    expect(fs.existsSync(file)).toBe(false);
    expect((await socket('')).opened).toBe(true);
  });
});

describe('Auth', () => {
  const fresh = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'lites-auth-')), 'access.json');

  it('keeps devices signed in over a restart', async () => {
    const f = fresh();
    const token = await new Auth(null, null, f).setPassword('sunday-lights');
    const restarted = new Auth(null, null, f);
    expect(restarted.isValid(token)).toBe(true);
    expect(restarted.isValid('')).toBe(false);
    expect(await restarted.login('wrong')).toBeNull();
    expect(await restarted.login('sunday-lights')).toBeTruthy();
    expect(fs.readFileSync(f, 'utf8')).not.toContain(token);
  });

  it('stays locked when the password file is damaged', async () => {
    const f = fresh();
    fs.writeFileSync(f, '{"salt": "ab');
    const auth = new Auth(null, null, f);
    expect(auth.enabled).toBe(true);
    expect(auth.isValid('')).toBe(false);
    expect(await auth.login('')).toBeNull();
  });

  it('lets ADMIN_PASSWORD win over a saved one', async () => {
    const f = fresh();
    await new Auth(null, null, f).setPassword('from-setup');
    const auth = new Auth('from-env', null, f);
    expect(await auth.login('from-setup')).toBeNull();
    expect(await auth.login('from-env')).toBeTruthy();
  });

  it('keeps the old password when the new one cannot be saved', async () => {
    const f = fresh();
    const auth = new Auth(null, null, f);
    const token = await auth.setPassword('sunday-lights');
    fs.rmSync(f);
    fs.mkdirSync(path.join(f, 'in-the-way'), { recursive: true });
    await expect(auth.setPassword('another-one')).rejects.toThrow();
    expect(auth.isValid(token)).toBe(true);
    expect(await auth.isPassword('sunday-lights')).toBe(true);
  });
});

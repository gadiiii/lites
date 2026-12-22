/**
 * index.ts — Server entry point
 *
 * Boot sequence:
 *   1.  Load config (env vars / .env file)
 *   2.  Load show state from disk
 *   3.  Create DMX output driver (pluggable: ENTTEC USB, Art-Net, sACN, Null)
 *   4.  Init DMX engine + open output driver
 *   5.  Init patch + hydrate universe
 *   6.  Init effects engine + register tick processor
 *   7.  Init cuelist engine + register tick processor
 *   8.  Init timeline engine + register tick processor
 *   9.  Init MIDI engine
 *  10.  Init OSC server
 *  11.  Create HTTP server (serves client/dist in production)
 *  12.  Attach WebSocket server
 *  13.  Find a free port and start listening
 *  14.  Print LAN access URLs
 *  15.  Start DMX tick loop
 *
 * Exported `startServer()` is used by the Electron app wrapper.
 * CLI self-execution is preserved for `npm start` / `node dist/index.js`.
 */

import http from 'http';
import net from 'net';
import path from 'path';
import fs from 'fs';
import os from 'os';
import { config } from './config.js';
import { DmxEngine } from './dmxEngine.js';
import { Patch } from './patch.js';
import { Persistence } from './persistence.js';
import { EffectsEngine } from './effectsEngine.js';
import { FadeEngine } from './fadeEngine.js';
import { CuelistEngine } from './cuelistEngine.js';
import { TimelineEngine } from './timelineEngine.js';
import { registerLayers } from './layers.js';
import { MidiEngine } from './midi.js';
import { OscServer } from './osc.js';
import { WsServer } from './websocket.js';
import { Auth, MIN_PASSWORD } from './auth.js';
import { searchFixtures, fetchFixture } from './oflProxy.js';
import { OutputRouter } from './output/OutputRouter.js';
import { usedUniverses } from '@lites/shared';

// ── Port discovery ────────────────────────────────────────────────────────────

async function findFreePort(start: number): Promise<number> {
  for (let port = start; port < start + 20; port++) {
    const free = await new Promise<boolean>((resolve) => {
      const probe = net.createServer();
      probe.listen(port, '0.0.0.0', () => {
        probe.close(() => resolve(true));
      });
      probe.on('error', () => resolve(false));
    });
    if (free) return port;
  }
  throw new Error(`No free port found in range ${start}–${start + 19}`);
}

// ── LAN IP helpers ────────────────────────────────────────────────────────────

function getLanIps(): string[] {
  const nets = os.networkInterfaces();
  const ips: string[] = [];
  for (const ifaces of Object.values(nets)) {
    for (const iface of ifaces ?? []) {
      if (iface.family === 'IPv4' && !iface.internal) ips.push(iface.address);
    }
  }
  return ips;
}

// ── HTTP request handler helpers ──────────────────────────────────────────────

function sendJson(res: http.ServerResponse, status: number, body: unknown): void {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json',
    'Content-Length': Buffer.byteLength(payload),
  });
  res.end(payload);
}

function readBody(req: http.IncomingMessage): Promise<string> {
  return new Promise((resolve) => {
    let body = '';
    req.on('data', (chunk: Buffer) => { body += chunk.toString(); });
    req.on('end', () => resolve(body));
  });
}

/** Read a small JSON object, or null if it isn't one. */
async function readJson(req: http.IncomingMessage): Promise<Record<string, unknown> | null> {
  try {
    const v = JSON.parse((await readBodyBuffer(req, 10_000)).toString()) as unknown;
    return v && typeof v === 'object' ? v as Record<string, unknown> : null;
  } catch {
    return null;
  }
}

/** Read a raw binary request body, rejecting when it exceeds maxBytes. */
function readBodyBuffer(req: http.IncomingMessage, maxBytes: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    req.on('data', (chunk: Buffer) => {
      total += chunk.length;
      if (total > maxBytes) {
        req.destroy();
        reject(new Error('Body too large'));
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

/** Stage-background upload types. One file on disk, overwritten per upload. */
const STAGE_BG_MIME: Record<string, string> = {
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/webp': '.webp',
};

function stageBgPathFor(ext: string): string {
  return path.join(path.dirname(config.showFilePath), `stage-bg${ext}`);
}

/** Find whichever stage-bg file currently exists (any allowed extension). */
function findStageBgFile(): { filePath: string; mime: string } | null {
  for (const [mime, ext] of Object.entries(STAGE_BG_MIME)) {
    const p = stageBgPathFor(ext);
    if (fs.existsSync(p)) return { filePath: p, mime };
  }
  return null;
}

// ── startServer ───────────────────────────────────────────────────────────────

export interface ServerInstance {
  port: number;
  serverUrl: string;
  lanUrls: string[];
  shutdown: () => Promise<void>;
}

export async function startServer(overrides?: { port?: number; serialPort?: string }): Promise<ServerInstance> {
  console.log('[Boot] Starting lites v2 server…');
  // ── 1. Auth ──────────────────────────────────────────────────────────────────
  const auth = new Auth(config.adminPassword, config.apiKey, path.join(path.dirname(config.showFilePath), 'access.json'));
  console.log(auth.enabled
    ? '[Boot] Password: on'
    : '[Boot] Password: OFF. Anyone on this network can control lites. Set one in Setup, Access.');

  /** Answer 401/403 unless this is a signed-in admin (or there's no password). */
  const allowAdmin = (req: http.IncomingMessage, res: http.ServerResponse, token: string): boolean => {
    // Another website open on the same device could otherwise post here for the user
    const { origin, host } = req.headers;
    if (origin && origin.replace(/^https?:\/\//, '') !== host) { sendJson(res, 403, { error: 'Forbidden' }); return false; }
    if (!auth.isValid(token)) { sendJson(res, 401, { error: 'Unauthorized' }); return false; }
    return true;
  };

  /** Wrong passwords being answered now, per address */
  const wrong = new Map<string, number>();
  /**
   * Run a password check, answering for it when it fails. A wrong one is slow,
   * and only a few run at once, so guessing takes forever. Nobody is locked
   * out: Companion retrying an old password shares an address with the operator.
   */
  const guessPassword = async <V>(req: http.IncomingMessage, res: http.ServerResponse, check: () => Promise<V>): Promise<V | null> => {
    const from = req.socket.remoteAddress ?? '';
    const pending = wrong.get(from) ?? 0;
    if (pending >= 5) { sendJson(res, 429, { error: 'Too many tries. Wait a moment.' }); return null; }
    wrong.set(from, pending + 1);
    try {
      const result = await check();
      if (result) return result;
      await new Promise((r) => setTimeout(r, 1000));
      sendJson(res, 401, { error: 'Invalid password' });
      return null;
    } finally {
      const left = (wrong.get(from) ?? 1) - 1;
      if (left > 0) wrong.set(from, left); else wrong.delete(from);
    }
  };

  // ── 2. Load show ─────────────────────────────────────────────────────────────
  const persistence = new Persistence(config.showFilePath);
  const showState = await persistence.load();
  console.log(`[Boot] Show file: ${config.showFilePath}`);

  // ── 3. Create output driver ───────────────────────────────────────────────────
  const savedDriverCfg = showState.outputDriverConfig;
  const driverCfg = {
    ...savedDriverCfg,
    // CLI override takes precedence over saved config
    ...(overrides?.serialPort ? { serialPort: overrides.serialPort } : {}),
  };
  // Env var OUTPUT_DRIVER overrides saved driver type
  if (config.outputDriver !== 'enttec-usb' || !savedDriverCfg.driver) {
    driverCfg.driver = config.outputDriver;
  }
  const outputs = new OutputRouter(driverCfg, showState.universeOutputs, usedUniverses(showState.fixtures));

  // ── 4. Init DMX engine ───────────────────────────────────────────────────────
  const engine = new DmxEngine(config.dmxFps, outputs);
  // A missing output is reported, not fatal: the UI is where it gets fixed
  await engine.openOutput().catch(() => {});

  // ── 5. Init patch + hydrate universe ─────────────────────────────────────────
  const patch = new Patch(engine);
  patch.init(showState);
  engine.setMasterDimmer(showState.masterDimmer ?? 255);

  // ── 5b. Init fade engine (preset/scene crossfades) ───────────────────────────
  const fadeEngine = new FadeEngine(patch);

  // ── 6. Init effects engine ───────────────────────────────────────────────────
  const effectsEngine = new EffectsEngine(patch);
  effectsEngine.init(showState.effectInstances ?? []);
  effectsEngine.setTempo(showState.tempoBpm);

  // Need forward reference for wsServer used in engine callbacks
  let wsServer: WsServer;

  // ── 7. Init cuelist engine ────────────────────────────────────────────────────
  const cuelistEngine = new CuelistEngine(patch, (_cuelists, _playback) => {
    wsServer?.broadcastCuelistUpdate();
  });
  cuelistEngine.init(showState.cuelists ?? {});

  // ── 8. Init timeline engine ───────────────────────────────────────────────────
  const timelineEngine = new TimelineEngine(patch, (_timelines, _playback) => {
    wsServer?.broadcastTimelinesUpdate();
  });
  timelineEngine.init(showState.timelines ?? {});

  // Frame composition order: base (fades, cuelists) → overlays (effects, timelines)
  registerLayers(engine, patch, { fade: fadeEngine, cuelist: cuelistEngine, effects: effectsEngine, timeline: timelineEngine });

  // ── 9. Init MIDI engine ───────────────────────────────────────────────────────
  const midiEngine = new MidiEngine(
    showState.midiMappings ?? [],
    patch,
    (mappings) => wsServer?.broadcastMidiMappings(mappings),
    (ports, activePort) => wsServer?.broadcastMidiPorts(ports, activePort),
    (mappingId) => wsServer?.broadcastMidiLearn(mappingId)
  );
  await midiEngine.init();

  // Wire action callbacks for MIDI targets
  midiEngine.registerPresetCallback((presetId) => wsServer?.recallPresetById(presetId));
  midiEngine.registerBlackoutCallback(() => wsServer?.toggleBlackout());
  midiEngine.registerCueGoCallback((cuelistId) => cuelistEngine.go(cuelistId));

  // ── 10. Init OSC server ───────────────────────────────────────────────────────
  const oscServer = new OscServer(showState.oscConfig ?? { enabled: false, port: config.oscPort }, patch);
  oscServer.registerPresetCallback((presetId) => wsServer?.recallPresetById(presetId));
  oscServer.registerBlackoutCallback(() => wsServer?.toggleBlackout());
  oscServer.registerMasterDimmerCallback((v) => {
    engine.setMasterDimmer(v);
    wsServer?.broadcastMasterDimmer(v);
  });
  oscServer.registerCueGoCallback((cuelistId) => cuelistEngine.go(cuelistId));
  await oscServer.start();

  // ── 11. HTTP server ───────────────────────────────────────────────────────────
  const clientDist = path.resolve(__dirname, 'public');

  const httpServer = http.createServer(async (req, res) => {
    const urlPath = req.url ?? '/';
    const url = new URL(urlPath, 'http://x');
    const pathname = url.pathname;

    const bearer = (req.headers['authorization'] ?? '').replace(/^Bearer\s+/i, '');

    if (req.method === 'POST' && pathname === '/api/auth/login') {
      const body = await readJson(req);
      if (typeof body?.password !== 'string') { sendJson(res, 400, { error: 'Bad request' }); return; }
      const token = await guessPassword(req, res, () => auth.login(body.password as string));
      if (token) sendJson(res, 200, { token });
      return;
    }

    if (req.method === 'GET' && pathname === '/api/auth/check') {
      const ok = auth.isValid(bearer);
      sendJson(res, ok ? 200 : 401, { ok, authEnabled: auth.enabled, fromEnvironment: auth.fromEnvironment });
      return;
    }

    if (req.method === 'POST' && pathname === '/api/auth/logout') {
      auth.logout(bearer);
      wsServer.dropSignedOut();
      sendJson(res, 200, { ok: true });
      return;
    }

    // Set, change or (password: null) remove the admin password
    if (req.method === 'POST' && pathname === '/api/auth/password') {
      if (!allowAdmin(req, res, bearer)) return;
      if (auth.fromEnvironment) { sendJson(res, 409, { error: 'The password is set in the .env file on the lites computer.' }); return; }
      const body = await readJson(req);
      const next = body?.password;
      if (next !== null && (typeof next !== 'string' || next.length < MIN_PASSWORD)) {
        sendJson(res, 400, { error: `Use at least ${MIN_PASSWORD} characters.` });
        return;
      }
      // A signed-in iPad left on a chair mustn't be enough to lock everyone else out
      if (auth.enabled && !await guessPassword(req, res, () => auth.isPassword(String(body?.current ?? '')))) return;
      try {
        const token = await auth.setPassword(next);
        sendJson(res, 200, { token });
        // Lets the device that asked store its new token before its connection drops
        setTimeout(() => wsServer.dropSignedOut(), 1000);
      } catch (e) {
        console.error('[Auth] Could not save the password:', (e as Error).message);
        sendJson(res, 500, { error: "The password couldn't be saved. The disk may be full." });
      }
      return;
    }

    // ── Control API — for Companion, Stream Deck HTTP buttons, scripts ──────
    // Auth: `Authorization: Bearer <token|API_KEY>` (or ?key=) when auth is on.
    if (pathname === '/api/status' || pathname === '/api/control') {
      const key = bearer || url.searchParams.get('key') || '';
      if (!auth.isValid(key)) { sendJson(res, 401, { ok: false, error: 'Unauthorized' }); return; }

      if (req.method === 'GET' && pathname === '/api/status') {
        sendJson(res, 200, wsServer.getStatus());
        return;
      }
      if (req.method === 'POST' && pathname === '/api/control') {
        let body: unknown;
        try { body = JSON.parse(await readBody(req)); }
        catch { sendJson(res, 400, { ok: false, code: 'PARSE_ERROR', error: 'Body must be JSON' }); return; }
        // Accept one command or an array run in order (stops at the first failure)
        const commands = Array.isArray(body) ? body : [body];
        for (let i = 0; i < commands.length; i++) {
          const r = await wsServer.executeControl(commands[i]);
          if (!r.ok) {
            const status = r.code === 'NOT_FOUND' ? 404 : r.code === 'FORBIDDEN' ? 403 : 400;
            sendJson(res, status, { ...r, index: i });
            return;
          }
        }
        sendJson(res, 200, { ok: true, status: wsServer.getStatus() });
        return;
      }
      sendJson(res, 405, { ok: false, error: 'Method not allowed' });
      return;
    }

    // LAN addresses, so the admin UI can show a performer link/QR that works
    // from a phone even when the admin page itself was opened as localhost.
    if (req.method === 'GET' && pathname === '/api/network') {
      sendJson(res, 200, { ips: getLanIps(), port: req.socket.localPort });
      return;
    }

    if (req.method === 'GET' && pathname === '/api/ports') {
      try {
        const { SerialPort } = await import('serialport');
        const ports = await SerialPort.list();
        const recommended = ports.filter((p) => {
          const vid = (p.vendorId ?? '').toLowerCase();
          const mfr = (p.manufacturer ?? '').toLowerCase();
          const pt  = (p.path ?? '').toLowerCase();
          return (
            vid === '0403' ||
            pt.includes('usbserial') ||
            mfr.includes('enttec') ||
            mfr.includes('ftdi') ||
            mfr.includes('dmx')
          );
        });

        if (process.platform === 'linux') {
          for (const p of recommended as (typeof recommended[0] & { permissionError?: boolean })[]) {
            try {
              fs.accessSync(p.path, fs.constants.R_OK | fs.constants.W_OK);
            } catch {
              p.permissionError = true;
            }
          }
        }

        sendJson(res, 200, { ports, recommended });
      } catch (e) {
        sendJson(res, 500, { ports: [], recommended: [], error: String(e) });
      }
      return;
    }

    if (req.method === 'GET' && pathname === '/api/ofl/search') {
      const q = url.searchParams.get('q') ?? '';
      try {
        const results = await searchFixtures(q);
        sendJson(res, 200, results);
      } catch (e) {
        sendJson(res, 500, { error: String(e) });
      }
      return;
    }

    if (req.method === 'POST' && pathname === '/api/shutdown') {
      if (!allowAdmin(req, res, bearer)) return;
      sendJson(res, 200, { ok: true, message: 'Server shutting down…' });
      setTimeout(() => {
        shutdown().then(() => process.exit(0)).catch(() => process.exit(1));
      }, 200);
      return;
    }

    if (req.method === 'POST' && pathname === '/api/system-shutdown') {
      if (!allowAdmin(req, res, bearer)) return;
      if (process.env.ALLOW_SYSTEM_SHUTDOWN !== 'true') {
        sendJson(res, 403, { error: 'System shutdown not enabled. Set ALLOW_SYSTEM_SHUTDOWN=true in .env to enable.' });
        return;
      }
      sendJson(res, 200, { ok: true, message: 'System shutting down…' });
      setTimeout(async () => {
        await shutdown();
        const { exec } = await import('child_process');
        const cmd = process.platform === 'win32' ? 'shutdown /s /t 3' : 'shutdown -h now';
        exec(cmd, (err) => {
          if (err) console.error('[Boot] System shutdown command failed:', err.message);
          process.exit(0);
        });
      }, 200);
      return;
    }

    if (req.method === 'POST' && pathname === '/api/stage-background') {
      if (!allowAdmin(req, res, bearer)) return;
      const contentType = req.headers['content-type'] ?? '';
      const ext = STAGE_BG_MIME[contentType];
      if (!ext) { sendJson(res, 415, { error: 'Use image/png, image/jpeg, or image/webp' }); return; }
      try {
        const body = await readBodyBuffer(req, 10 * 1024 * 1024);
        // Remove any previous background with a different extension first
        const existing = findStageBgFile();
        if (existing && existing.filePath !== stageBgPathFor(ext)) fs.unlinkSync(existing.filePath);
        fs.mkdirSync(path.dirname(stageBgPathFor(ext)), { recursive: true });
        fs.writeFileSync(stageBgPathFor(ext), body);
        sendJson(res, 200, { url: `/api/stage-background/file?v=${Date.now()}` });
      } catch (e) {
        sendJson(res, 413, { error: (e as Error).message });
      }
      return;
    }

    if (req.method === 'GET' && pathname === '/api/stage-background/file') {
      const bg = findStageBgFile();
      if (!bg) { sendJson(res, 404, { error: 'No stage background uploaded' }); return; }
      res.writeHead(200, { 'Content-Type': bg.mime, 'Cache-Control': 'no-cache' });
      fs.createReadStream(bg.filePath).pipe(res);
      return;
    }

    if (req.method === 'GET' && pathname === '/api/ofl/fixture') {
      const key = url.searchParams.get('key') ?? '';
      if (!key) { sendJson(res, 400, { error: 'Missing key' }); return; }
      try {
        const profile = await fetchFixture(key);
        if (profile) {
          sendJson(res, 200, profile);
        } else {
          sendJson(res, 404, { error: 'Fixture not found' });
        }
      } catch (e) {
        sendJson(res, 500, { error: String(e) });
      }
      return;
    }

    if (!fs.existsSync(clientDist)) {
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      res.end('lites server running.\nRun "npm run build" to build the client.\n');
      return;
    }

    const mimeTypes: Record<string, string> = {
      '.html': 'text/html',
      '.js':   'application/javascript',
      '.css':  'text/css',
      '.svg':  'image/svg+xml',
      '.png':  'image/png',
      '.ico':  'image/x-icon',
      '.woff2':'font/woff2',
      '.json': 'application/json',
    };

    const serveSimple = pathname === '/simple' || pathname === '/simple/';
    let filePath: string;
    if (serveSimple) {
      filePath = path.join(clientDist, 'simple.html');
    } else {
      const stripped = pathname === '/' || !path.extname(pathname) ? '/index.html' : pathname;
      filePath = path.join(clientDist, stripped);
    }

    fs.readFile(filePath, (err, data) => {
      if (err) {
        fs.readFile(path.join(clientDist, 'index.html'), (e2, html) => {
          if (e2) { res.writeHead(404); res.end('Not found'); }
          else { res.writeHead(200, { 'Content-Type': 'text/html' }); res.end(html); }
        });
        return;
      }
      const ext = path.extname(filePath);
      res.writeHead(200, { 'Content-Type': mimeTypes[ext] ?? 'application/octet-stream' });
      res.end(data);
    });
  });

  // ── 12. WebSocket server ──────────────────────────────────────────────────────
  wsServer = new WsServer(
    httpServer, engine, patch, persistence,
    effectsEngine, fadeEngine, cuelistEngine, timelineEngine, midiEngine, oscServer,
    showState, auth, outputs
  );

  // ── 13. Find free port + listen ───────────────────────────────────────────────
  const startPort = overrides?.port ?? config.wsPort;
  const port = await findFreePort(startPort);
  if (port !== startPort) {
    console.warn(`[Boot] Port ${startPort} is in use, using ${port} instead.`);
  }

  await new Promise<void>((resolve) => {
    httpServer.listen(port, '0.0.0.0', () => resolve());
  });

  console.log(`[Boot] HTTP + WS server listening on port ${port}`);
  const lanIps = getLanIps();
  const lanUrls: string[] = [];
  if (lanIps.length > 0) {
    console.log('[Boot] Access on your network:');
    lanIps.forEach(ip => {
      console.log(`[Boot]   Admin:     http://${ip}:${port}`);
      console.log(`[Boot]   Performer: http://${ip}:${port}/simple`);
      lanUrls.push(`http://${ip}:${port}`);
    });
  } else {
    console.log(`[Boot]   http://localhost:${port}`);
  }

  // ── 14. Start DMX tick ────────────────────────────────────────────────────────
  engine.startTick();

  // ── 15. Shutdown function ─────────────────────────────────────────────────────
  let shutdown!: () => Promise<void>;
  shutdown = async (): Promise<void> => {
    console.log('[Boot] Shutting down…');
    await engine.close();
    midiEngine.close();
    await oscServer.stop();
    await persistence.flush();
    await wsServer.close();
    await new Promise<void>((resolve) => httpServer.close(() => resolve()));
    console.log('[Boot] Goodbye.');
  };

  const serverUrl = lanUrls[0] ?? `http://localhost:${port}`;
  return { port, serverUrl, lanUrls, shutdown };
}

// ── CLI self-execution ────────────────────────────────────────────────────────

// (guarded so the module can also be imported under ESM, e.g. by tests)
if (typeof require !== 'undefined' && require.main === module) {
  startServer()
    .then(({ shutdown }) => {
      const exit = (signal: string) => {
        console.log(`\n[Boot] Received ${signal}.`);
        shutdown().then(() => process.exit(0)).catch(() => process.exit(1));
      };
      process.on('SIGINT',  () => exit('SIGINT'));
      process.on('SIGTERM', () => exit('SIGTERM'));
    })
    .catch((err) => {
      console.error('[Boot] Fatal error:', err);
      process.exit(1);
    });
}

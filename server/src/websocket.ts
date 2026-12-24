/**
 * websocket.ts
 *
 * WebSocket server for real-time bidirectional communication with clients.
 * Handles all ClientMessage types from the shared protocol.
 *
 * Auth:
 *   Admin connections must provide ?token=xxx (from POST /api/auth/login).
 *   Simple-page connections use ?role=simple and bypass token auth but are
 *   restricted to a safe whitelist of message types.
 */

import http from 'http';
import { WebSocketServer, WebSocket } from 'ws';
import { z } from 'zod';
import {
  ClientMessage,
  CENTER,
  CONTROL_MESSAGE_TYPES,
  ControlCueRef,
  ControlStatus,
  BackupsMsg,
  CuelistsUpdateMsg,
  DmxUpdateMsg,
  EffectsUpdateMsg,
  TempoUpdateMsg,
  SPREAD_MODES,
  TEMPO_MIN,
  TEMPO_MAX,
  Aim,
  FixtureParams,
  Group,
  MidiMapping,
  MAX_UNIVERSES,
  OutputDriverUpdateMsg,
  OscConfig,
  PatchUpdateMsg,
  PresetsUpdateMsg,
  Preset,
  ServerMessage,
  ShowState,
  SimplePageConfig,
  StateMsg,
  TimelinesUpdateMsg,
} from '@lites/shared';
import { DmxEngine } from './dmxEngine.js';
import { Patch } from './patch.js';
import { Persistence } from './persistence.js';
import { EffectsEngine } from './effectsEngine.js';
import { FadeEngine } from './fadeEngine.js';
import { CuelistEngine } from './cuelistEngine.js';
import { TimelineEngine } from './timelineEngine.js';
import { MidiEngine } from './midi.js';
import { OscServer } from './osc.js';
import { Auth } from './auth.js';
import { UndoManager } from './undo.js';
import { followPosition, linkAims } from './positions.js';
import type { OutputRouter } from './output/OutputRouter.js';
import { config } from './config.js';

// ── Zod validation schemas ────────────────────────────────────────────────────

const FixtureParamsPartialSchema = z.record(z.number().min(0).max(255));
const FollowModeSchema = z.enum(['manual', 'follow', 'auto']);
const OutputDriverTypeSchema = z.enum(['enttec-usb', 'artnet', 'sacn', 'null']);
const OutputDriverConfigSchema = z.object({ driver: OutputDriverTypeSchema, serialPort: z.string().optional(), artnetIp: z.string().optional(), artnetUniverse: z.number().int().min(0).max(32767).optional(), sacnUniverse: z.number().int().min(1).max(63999).optional() });
const UniverseSchema = z.number().int().min(1).max(MAX_UNIVERSES);
const MidiTargetTypeSchema = z.enum(['fixtureParam', 'preset', 'blackout', 'cueGo', 'masterDimmer']);

const MidiTargetSchema = z.object({
  type: MidiTargetTypeSchema,
  fixtureId: z.string().optional(),
  param: z.string().optional(),
  presetId: z.string().optional(),
  cuelistId: z.string().optional(),
});

const EffectOptionsShape = {
  rateBpm: z.number().min(1).max(1200).optional(),
  min: z.number().min(0).max(255).optional(),
  max: z.number().min(0).max(255).optional(),
  phaseSpread: z.number().min(-360).max(360).optional(),
  spreadMode: z.enum(SPREAD_MODES).optional(),
  tempoSync: z.boolean().optional(),
  tempoMultiplier: z.number().min(1 / 32).max(16).optional(),
  hueFrom: z.number().min(0).max(360).optional(),
  hueTo: z.number().min(0).max(360).optional(),
  saturation: z.number().min(0).max(100).optional(),
  size: z.number().min(0).max(100).optional(),
};

const TimelineEventSchema = z.object({
  time: z.number().min(0),
  fixtureId: z.string().min(1),
  param: z.string().min(1),
  value: z.number().min(0).max(255),
  fadeIn: z.number().min(0),
});

const MountingShape = { panInvert: z.boolean().optional(), tiltInvert: z.boolean().optional(), panTiltSwap: z.boolean().optional() };
const FadeMsSchema = z.number().min(0).max(60000).optional();

const ClientMessageSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('getState') }),
  z.object({ type: z.literal('setFixture'), fixtureId: z.string().min(1), params: FixtureParamsPartialSchema }),
  z.object({ type: z.literal('setFixtures'), fixtures: z.record(FixtureParamsPartialSchema) }),
  z.object({ type: z.literal('moveFixture'), fixtureId: z.string().min(1), x: z.number(), y: z.number() }),
  z.object({ type: z.literal('setBlackout'), active: z.boolean() }),
  z.object({ type: z.literal('toggleBlackout') }),
  z.object({ type: z.literal('adjustMasterDimmer'), delta: z.number().min(-255).max(255) }),
  z.object({ type: z.literal('setGroup'), groupId: z.string().min(1), params: FixtureParamsPartialSchema }),
  z.object({ type: z.literal('setMasterDimmer'), value: z.number().min(0).max(255) }),

  // Patch CRUD
  z.object({ type: z.literal('addFixture'), name: z.string().min(1), address: z.number().int().min(1).max(512), universe: UniverseSchema.optional(), profileId: z.string().min(1), ...MountingShape }),
  z.object({ type: z.literal('updateFixture'), fixtureId: z.string().min(1), changes: z.object({ name: z.string().min(1).optional(), address: z.number().int().min(1).max(512).optional(), universe: UniverseSchema.optional(), profileId: z.string().min(1).optional(), ...MountingShape }) }),
  z.object({ type: z.literal('deleteFixture'), fixtureId: z.string().min(1) }),
  z.object({ type: z.literal('addProfile'), name: z.string().min(1), channelCount: z.number().int().min(1).max(512), params: z.record(z.number().int().min(0).max(511)), defaults: FixtureParamsPartialSchema.optional(), dimsWithColor: z.boolean().optional() }),
  z.object({ type: z.literal('updateProfile'), profileId: z.string().min(1), changes: z.object({ name: z.string().min(1).optional(), channelCount: z.number().int().min(1).max(512).optional(), params: z.record(z.number().int().min(0).max(511)).optional(), defaults: FixtureParamsPartialSchema.optional(), dimsWithColor: z.boolean().optional() }) }),
  z.object({ type: z.literal('deleteProfile'), profileId: z.string().min(1) }),

  // Groups
  z.object({ type: z.literal('addGroup'), name: z.string().min(1), fixtureIds: z.array(z.string()) }),
  z.object({ type: z.literal('updateGroup'), groupId: z.string().min(1), changes: z.object({ name: z.string().min(1).optional(), fixtureIds: z.array(z.string()).optional() }) }),
  z.object({ type: z.literal('deleteGroup'), groupId: z.string().min(1) }),

  // Presets
  z.object({ type: z.literal('savePreset'), name: z.string().min(1), fixtureIds: z.array(z.string()).optional() }),
  z.object({ type: z.literal('recallPreset'), presetId: z.string().min(1), fadeMs: z.number().min(0).max(60000).optional() }),
  z.object({ type: z.literal('applyScene'), sceneValues: z.record(z.record(z.number().min(0).max(255))), fadeMs: z.number().min(0).max(60000).optional() }),
  z.object({ type: z.literal('deletePreset'), presetId: z.string().min(1) }),
  z.object({ type: z.literal('renamePreset'), presetId: z.string().min(1), name: z.string().min(1) }),
  z.object({ type: z.literal('updatePreset'), presetId: z.string().min(1), fixtureIds: z.array(z.string()).optional() }),

  // Positions
  z.object({ type: z.literal('addPosition'), name: z.string().min(1), fixtureIds: z.array(z.string()).min(1) }),
  z.object({ type: z.literal('updatePosition'), positionId: z.string().min(1), name: z.string().min(1).optional(), fixtureIds: z.array(z.string()).min(1).optional() }),
  z.object({ type: z.literal('deletePosition'), positionId: z.string().min(1) }),
  z.object({ type: z.literal('recallPosition'), positionId: z.string().min(1), fixtureIds: z.array(z.string()).optional(), fadeMs: FadeMsSchema }),

  // Effects
  z.object({ type: z.literal('addEffect'), templateId: z.string().min(1), fixtureIds: z.array(z.string()).min(1), ...EffectOptionsShape }),
  z.object({ type: z.literal('updateEffect'), instanceId: z.string().min(1), changes: z.object({ fixtureIds: z.array(z.string()).min(1).optional(), active: z.boolean().optional(), ...EffectOptionsShape }) }),
  z.object({ type: z.literal('tapTempo') }),
  z.object({ type: z.literal('setTempo'), bpm: z.number().min(TEMPO_MIN).max(TEMPO_MAX) }),
  z.object({ type: z.literal('adjustTempo'), delta: z.number().min(-TEMPO_MAX).max(TEMPO_MAX) }),
  z.object({ type: z.literal('removeEffect'), instanceId: z.string().min(1) }),
  z.object({ type: z.literal('toggleEffect'), instanceId: z.string().min(1), active: z.boolean() }),

  // Cuelists
  z.object({ type: z.literal('addCuelist'), name: z.string().min(1) }),
  z.object({ type: z.literal('deleteCuelist'), cuelistId: z.string().min(1) }),
  z.object({ type: z.literal('recordCue'), cuelistId: z.string().min(1), label: z.string().min(1), fadeIn: z.number().min(0), fadeOut: z.number().min(0), followMode: FollowModeSchema, followTime: z.number().optional(), cueId: z.string().optional() }),
  z.object({ type: z.literal('updateCue'), cuelistId: z.string().min(1), cueId: z.string().min(1), changes: z.object({ label: z.string().min(1).optional(), fadeIn: z.number().min(0).optional(), fadeOut: z.number().min(0).optional(), followMode: FollowModeSchema.optional(), followTime: z.number().optional() }) }),
  z.object({ type: z.literal('deleteCue'), cuelistId: z.string().min(1), cueId: z.string().min(1) }),
  z.object({ type: z.literal('cuelistGo'), cuelistId: z.string().min(1) }),
  z.object({ type: z.literal('cuelistBack'), cuelistId: z.string().min(1) }),
  z.object({ type: z.literal('cuelistStop'), cuelistId: z.string().min(1) }),
  z.object({ type: z.literal('jumpToCue'), cuelistId: z.string().min(1), cueId: z.string().min(1) }),

  // Flash / bump
  z.object({ type: z.literal('flash'), fixtureIds: z.array(z.string()).min(1), active: z.boolean() }),

  // Simple page
  z.object({ type: z.literal('updateSimplePage'), config: z.object({ title: z.string(), columns: z.union([z.literal(2), z.literal(3), z.literal(4)]), tiles: z.array(z.object({ id: z.string(), type: z.enum(['preset', 'cuelistGo', 'blackout', 'flash', 'scene', 'position']), label: z.string(), color: z.string().optional(), order: z.number(), presetId: z.string().optional(), positionId: z.string().optional(), cuelistId: z.string().optional(), fixtureIds: z.array(z.string()).optional(), sceneValues: z.record(z.record(z.number())).optional(), fadeMs: z.number().min(0).max(60000).optional() })), defaultFadeMs: z.number().min(0).max(60000).optional() }) }),

  // Output driver
  z.object({ type: z.literal('setOutputDriver'), config: OutputDriverConfigSchema }),
  z.object({ type: z.literal('setUniverseOutput'), universe: UniverseSchema, config: OutputDriverConfigSchema.nullable() }),
  z.object({ type: z.literal('getOutputDriver') }),

  // MIDI
  z.object({ type: z.literal('listMidiPorts') }),
  z.object({ type: z.literal('setMidiPort'), port: z.string().nullable() }),
  z.object({ type: z.literal('addMidiMapping'), label: z.string(), source: z.enum(['note', 'cc']), channel: z.number().int().min(0).max(15), number: z.number().int().min(0).max(127), target: MidiTargetSchema }),
  z.object({ type: z.literal('updateMidiMapping'), mappingId: z.string().min(1), changes: z.object({ label: z.string().optional(), source: z.enum(['note', 'cc']).optional(), channel: z.number().int().min(0).max(15).optional(), number: z.number().int().min(0).max(127).optional(), target: MidiTargetSchema.optional() }) }),
  z.object({ type: z.literal('deleteMidiMapping'), mappingId: z.string().min(1) }),
  z.object({ type: z.literal('midiLearnStart'), mappingId: z.string().min(1) }),
  z.object({ type: z.literal('midiLearnStop') }),

  // OSC
  z.object({ type: z.literal('setOscConfig'), config: z.object({ enabled: z.boolean(), port: z.number().int().min(1).max(65535) }) }),

  // Timelines
  z.object({ type: z.literal('addTimeline'), name: z.string().min(1), duration: z.number().min(0), loop: z.boolean().optional() }),
  z.object({ type: z.literal('deleteTimeline'), timelineId: z.string().min(1) }),
  z.object({ type: z.literal('updateTimeline'), timelineId: z.string().min(1), changes: z.object({ name: z.string().min(1).optional(), duration: z.number().min(0).optional(), loop: z.boolean().optional() }) }),
  z.object({ type: z.literal('addTimelineEvent'), timelineId: z.string().min(1), event: TimelineEventSchema }),
  z.object({ type: z.literal('updateTimelineEvent'), timelineId: z.string().min(1), eventId: z.string().min(1), changes: TimelineEventSchema.partial() }),
  z.object({ type: z.literal('deleteTimelineEvent'), timelineId: z.string().min(1), eventId: z.string().min(1) }),
  z.object({ type: z.literal('timelineGo'), timelineId: z.string().min(1) }),
  z.object({ type: z.literal('timelineStop'), timelineId: z.string().min(1) }),
  z.object({ type: z.literal('timelineJump'), timelineId: z.string().min(1), positionMs: z.number().min(0) }),

  // Export / Import
  z.object({ type: z.literal('listBackups') }),
  z.object({ type: z.literal('createBackup') }),
  z.object({ type: z.literal('restoreBackup'), backupId: z.string().min(1) }),
  z.object({ type: z.literal('exportShow') }),
  z.object({ type: z.literal('importShow'), data: z.record(z.unknown()) }),

  // Undo
  z.object({ type: z.literal('undo') }),

  // Stage background
  z.object({
    type: z.literal('setStageBackground'),
    background: z.object({ url: z.string().min(1), opacity: z.number().min(0).max(1) }).nullable(),
  }),
]);

// ── WebSocket server ──────────────────────────────────────────────────────────

/** A client with more than this queued is considered lagging (see broadcastVolatile). */
const BACKPRESSURE_BYTES = 256 * 1024;

const CONTROL_ALLOWED: Set<string> = new Set(CONTROL_MESSAGE_TYPES);

const SIMPLE_ALLOWED: Set<string> = new Set([
  'getState', 'setBlackout', 'toggleBlackout', 'recallPreset', 'cuelistGo', 'flash', 'applyScene', 'recallPosition',
]);

export class WsServer {
  private wss: WebSocketServer;
  private engine: DmxEngine;
  private patch: Patch;
  private persistence: Persistence;
  private effectsEngine: EffectsEngine;
  private fadeEngine: FadeEngine;
  private cuelistEngine: CuelistEngine;
  private timelineEngine: TimelineEngine;
  private midiEngine: MidiEngine;
  private oscServer: OscServer;
  private auth: Auth;
  private outputs: OutputRouter;

  private showState: ShowState;
  private clientRoles = new WeakMap<WebSocket, 'admin' | 'simple'>();
  /** The token each admin connected with */
  private adminTokens = new WeakMap<WebSocket, string>();
  private flashSnapshot: Record<string, number> = {};
  /** Clients skipped by broadcastVolatile because their send buffer was full. */
  private laggingClients = new Set<WebSocket>();
  private undoManager = new UndoManager();
  /** ~10Hz broadcast of params written by effects/fades/timelines/MIDI/OSC */
  private liveFlushTimer: ReturnType<typeof setInterval> | null = null;

  constructor(
    httpServer: http.Server,
    engine: DmxEngine,
    patch: Patch,
    persistence: Persistence,
    effectsEngine: EffectsEngine,
    fadeEngine: FadeEngine,
    cuelistEngine: CuelistEngine,
    timelineEngine: TimelineEngine,
    midiEngine: MidiEngine,
    oscServer: OscServer,
    initialState: ShowState,
    auth: Auth,
    outputs: OutputRouter
  ) {
    this.outputs = outputs;
    outputs.onStatus = () => this.broadcast(this.outputMsg());
    this.engine = engine;
    this.patch = patch;
    this.persistence = persistence;
    this.effectsEngine = effectsEngine;
    this.fadeEngine = fadeEngine;
    this.cuelistEngine = cuelistEngine;
    this.timelineEngine = timelineEngine;
    this.midiEngine = midiEngine;
    this.oscServer = oscServer;
    this.showState = initialState;
    effectsEngine.setPositionSource(() => this.showState.fixturePositions);
    this.auth = auth;

    this.wss = new WebSocketServer({
      server: httpServer,
      path: '/ws',
      verifyClient: ({ req }: { req: http.IncomingMessage }) => {
        const url = new URL(req.url ?? '/', 'http://x');
        const role = url.searchParams.get('role');
        if (role === 'simple') return true;
        const token = url.searchParams.get('token') ?? '';
        return this.auth.isValid(token);
      },
    });

    this.wss.on('connection', (ws: WebSocket, req: http.IncomingMessage) => {
      const url = new URL(req.url ?? '/', 'http://x');
      const role = url.searchParams.get('role') === 'simple' ? 'simple' : 'admin';
      this.clientRoles.set(ws, role);
      if (role === 'admin') this.adminTokens.set(ws, url.searchParams.get('token') ?? '');
      console.log(`[WS] ${role} client connected. Total: ${this.wss.clients.size}`);
      this.sendToClient(ws, this.buildStateMsg());
      this.sendToClient(ws, this.tempoMsg());
      if (role === 'admin') this.sendToClient(ws, this.outputMsg());
      this.sendToClient(ws, { type: 'undoUpdate', available: this.undoManager.available, label: this.undoManager.peekLabel() });
      const { recovery } = this.persistence;
      if (recovery && role === 'admin') {
        this.sendError(ws, 'SHOW_DAMAGED', recovery.from
          ? 'The show file was damaged, so lites opened the newest backup. Check that nothing is missing. You can go back to an older one here.'
          : 'The show file was damaged and there was no backup, so lites started a new show. The damaged file is in the backups folder.');
      }
      ws.on('message', (data) => { this.handleMessage(ws, data.toString()).catch((e) => console.error('[WS] handleMessage error:', e)); });
      ws.on('close', () => {
        this.laggingClients.delete(ws);
        console.log(`[WS] Client disconnected. Total: ${this.wss.clients.size}`);
      });
      ws.on('error', (err) => console.error('[WS] Client error:', err.message));
    });

    this.liveFlushTimer = setInterval(() => this.flushLiveValues(), 100);

    console.log('[WS] WebSocket server listening on /ws');
  }

  /**
   * Broadcast params written outside the direct setFixture path (effects,
   * fades, timelines, MIDI, OSC) so all clients see live output. Drains the
   * dirty set even with no clients connected to keep it from growing.
   */
  private flushLiveValues(): void {
    // Cue fades, preset fades, MIDI and OSC change base params outside any
    // WS handler — persist them too, or a restart would lose the look.
    if (this.patch.takeBaseChanged()) {
      this.syncStateFromPatch();
      this.persistence.scheduleSave(this.showState);
    }

    const dirty = this.patch.takeDirtyLive();
    if (this.wss.clients.size === 0) return;
    this.resyncLaggingClients();
    if (!dirty) return;
    this.broadcastVolatile({
      type: 'dmxUpdate',
      fixtures: dirty,
      blackout: this.engine.isBlackout(),
      masterDimmer: this.engine.getMasterDimmer(),
    } as DmxUpdateMsg);
  }

  /**
   * Send a high-rate, superseded-by-the-next-one message (live values). A
   * client whose socket is backed up (slow phone, bad Wi-Fi) is skipped
   * instead of queueing an ever-growing backlog on the server; it's marked
   * stale and gets one full param snapshot once it drains.
   */
  private broadcastVolatile(msg: ServerMessage, exclude?: WebSocket): void {
    const json = JSON.stringify(msg);
    for (const client of this.wss.clients) {
      if (client === exclude || client.readyState !== WebSocket.OPEN) continue;
      if (client.bufferedAmount > BACKPRESSURE_BYTES) {
        this.laggingClients.add(client);
        continue;
      }
      client.send(json);
    }
  }

  private resyncLaggingClients(): void {
    if (this.laggingClients.size === 0) return;
    for (const client of this.laggingClients) {
      if (client.readyState !== WebSocket.OPEN) { this.laggingClients.delete(client); continue; }
      if (client.bufferedAmount > BACKPRESSURE_BYTES) continue;
      this.laggingClients.delete(client);
      this.sendToClient(client, {
        type: 'dmxUpdate',
        fixtures: this.patch.getFixtureParams(),
        blackout: this.engine.isBlackout(),
        masterDimmer: this.engine.getMasterDimmer(),
      } as DmxUpdateMsg);
    }
  }

  /** Disconnect admins whose sign-in no longer counts, after the password changes. */
  dropSignedOut(): void {
    for (const client of this.wss.clients) {
      const token = this.adminTokens.get(client);
      if (token !== undefined && !this.auth.isValid(token)) client.close(4401, 'Signed out');
    }
  }

  close(timeoutMs = 1000): Promise<void> {
    if (this.liveFlushTimer) {
      clearInterval(this.liveFlushTimer);
      this.liveFlushTimer = null;
    }
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        for (const client of this.wss.clients) client.terminate();
        this.wss.close(() => resolve());
      }, timeoutMs);
      for (const client of this.wss.clients) client.close(1001, 'Server shutting down');
      this.wss.close(() => { clearTimeout(timer); resolve(); });
    });
  }

  // ── Public broadcast helpers (called by engines) ──────────────────────────

  broadcastCuelistUpdate(): void {
    const msg: CuelistsUpdateMsg = {
      type: 'cuelistsUpdate',
      cuelists: this.cuelistEngine.getCuelists(),
      cuelistPlayback: this.cuelistEngine.getPlayback(),
    };
    this.broadcast(msg);
  }

  broadcastTimelinesUpdate(): void {
    const msg: TimelinesUpdateMsg = {
      type: 'timelinesUpdate',
      timelines: this.timelineEngine.getTimelines(),
      playback: this.timelineEngine.getPlayback(),
    };
    this.broadcast(msg);
  }

  broadcastMidiMappings(mappings: MidiMapping[]): void {
    this.showState = { ...this.showState, midiMappings: mappings };
    this.persistence.scheduleSave(this.showState);
    this.broadcast({ type: 'midiMappingsUpdate', mappings });
  }

  broadcastMidiPorts(ports: string[], activePort: string | null): void {
    this.broadcast({ type: 'midiPortsUpdate', ports, activePort });
  }

  broadcastMidiLearn(mappingId: string | null): void {
    this.broadcast({ type: 'midiLearnUpdate', mappingId });
  }

  broadcastMasterDimmer(value: number): void {
    this.showState = { ...this.showState, masterDimmer: value };
    this.persistence.scheduleSave(this.showState);
    this.broadcast({ type: 'dmxUpdate', fixtures: {}, blackout: this.engine.isBlackout(), masterDimmer: value } as DmxUpdateMsg);
  }

  /** Called by MIDI/OSC engines (instant) and the recallPreset handler (optionally faded) */
  recallPresetById(presetId: string, fadeMs = 0): void {
    const preset = this.showState.presets[presetId];
    if (!preset) return;

    if (fadeMs > 0) {
      // FadeEngine ramps base params each tick; clients watch via the live flush
      this.fadeEngine.startFade(preset.values, fadeMs);
      this.syncStateFromPatch();
      this.persistence.scheduleSave(this.showState);
      return;
    }

    this.fadeEngine.release(preset.values);
    const changed: Record<string, Partial<FixtureParams>> = {};
    for (const [fixtureId, params] of Object.entries(preset.values)) {
      const merged = this.patch.applyFixtureParams(fixtureId, params);
      if (merged) changed[fixtureId] = merged;
    }
    this.syncStateFromPatch();
    this.persistence.scheduleSave(this.showState);
    this.broadcast({ type: 'dmxUpdate', fixtures: changed, blackout: this.engine.isBlackout(), masterDimmer: this.engine.getMasterDimmer() } as DmxUpdateMsg);
  }

  /** Apply a scene (fixture param map), optionally crossfaded. Performer-safe. */
  private handleApplyScene(sceneValues: Record<string, Partial<FixtureParams>>, fadeMs = 0): void {
    if (fadeMs > 0) {
      this.fadeEngine.startFade(sceneValues, fadeMs);
      this.syncStateFromPatch();
      this.persistence.scheduleSave(this.showState);
      return;
    }

    this.fadeEngine.release(sceneValues);
    const changed: Record<string, Partial<FixtureParams>> = {};
    for (const [fixtureId, params] of Object.entries(sceneValues)) {
      const merged = this.patch.applyFixtureParams(fixtureId, params);
      if (merged) changed[fixtureId] = merged;
    }
    this.syncStateFromPatch();
    this.persistence.scheduleSave(this.showState);
    if (Object.keys(changed).length > 0) {
      this.broadcast({ type: 'dmxUpdate', fixtures: changed, blackout: this.engine.isBlackout(), masterDimmer: this.engine.getMasterDimmer() } as DmxUpdateMsg);
    }
  }

  private setMasterDimmer(value: number): void {
    const v = Math.max(0, Math.min(255, Math.round(value)));
    this.engine.setMasterDimmer(v);
    this.showState = { ...this.showState, masterDimmer: v };
    this.persistence.scheduleSave(this.showState);
    this.broadcast({ type: 'dmxUpdate', fixtures: {}, blackout: this.engine.isBlackout(), masterDimmer: v } as DmxUpdateMsg);
  }

  // ── Control API (HTTP) ────────────────────────────────────────────────────

  /**
   * Run one show-control command from the HTTP API (POST /api/control).
   * Goes through the same validation and handlers as WebSocket messages, but
   * only for CONTROL_MESSAGE_TYPES — editing the show needs the full UI.
   */
  async executeControl(input: unknown): Promise<{ ok: true } | { ok: false; code: string; error: string }> {
    const result = ClientMessageSchema.safeParse(input);
    if (!result.success) {
      return { ok: false, code: 'VALIDATION_ERROR', error: result.error.issues.map((i) => `${i.path.join('.') || 'message'}: ${i.message}`).join('; ') };
    }
    const msg = result.data as ClientMessage;
    if (!CONTROL_ALLOWED.has(msg.type)) {
      return { ok: false, code: 'FORBIDDEN', error: `"${msg.type}" is not a control command` };
    }
    const missing = this.findMissingRef(msg);
    if (missing) return { ok: false, code: 'NOT_FOUND', error: missing };
    // A stand-in socket captures any error the handler reports
    let failure: { code: string; error: string } | null = null;
    const sink = {
      readyState: WebSocket.OPEN,
      bufferedAmount: 0,
      send: (json: string) => {
        const reply = JSON.parse(json) as ServerMessage;
        if (reply.type === 'error' && !failure) failure = { code: reply.code, error: reply.message };
      },
    } as unknown as WebSocket;
    this.clientRoles.set(sink, 'admin');
    await this.dispatch(sink, msg);
    if (failure) {
      const f = failure as { code: string; error: string };
      return { ok: false, code: f.code, error: f.error };
    }
    return { ok: true };
  }

  /** Some engines ignore unknown ids silently; HTTP callers deserve a 404. */
  private findMissingRef(msg: ClientMessage): string | null {
    const m = msg as unknown as Record<string, unknown>;
    if (typeof m.cuelistId === 'string') {
      const cl = this.cuelistEngine.getCuelists()[m.cuelistId];
      if (!cl) return `Cuelist "${m.cuelistId}" not found`;
      if (typeof m.cueId === 'string' && !cl.cues.some((c) => c.id === m.cueId)) return `Cue "${m.cueId}" not found`;
    }
    if (typeof m.presetId === 'string' && !this.showState.presets[m.presetId]) return `Preset "${m.presetId}" not found`;
    if (typeof m.positionId === 'string' && !this.showState.positions[m.positionId]) return `Position "${m.positionId}" not found`;
    if (typeof m.timelineId === 'string' && !this.timelineEngine.getTimelines()[m.timelineId]) return `Timeline "${m.timelineId}" not found`;
    return null;
  }

  /** Compact show summary for external controllers (GET /api/status). */
  getStatus(): ControlStatus {
    const cuelists = this.cuelistEngine.getCuelists();
    const playback = this.cuelistEngine.getPlayback();
    const ref = (c: { id: string; number: number; label: string } | undefined): ControlCueRef | null =>
      c ? { id: c.id, number: c.number, label: c.label } : null;
    const templates = new Map(this.effectsEngine.getTemplates().map((t) => [t.id, t.name]));
    const tlPlayback = this.timelineEngine.getPlayback();
    return {
      blackout: this.engine.isBlackout(),
      masterDimmer: this.engine.getMasterDimmer(),
      tempoBpm: this.effectsEngine.getTempo(),
      cuelists: Object.values(cuelists).map((cl) => {
        const pb = playback[cl.id];
        const idx = pb?.activeCueId ? cl.cues.findIndex((c) => c.id === pb.activeCueId) : -1;
        return {
          id: cl.id,
          name: cl.name,
          activeCue: ref(idx >= 0 ? cl.cues[idx] : undefined),
          nextCue: ref(cl.cues[idx + 1]),
          fading: pb?.playing ?? false,
        };
      }),
      presets: Object.values(this.showState.presets).map((p) => ({ id: p.id, name: p.name })),
      positions: Object.values(this.showState.positions).map((p) => ({ id: p.id, name: p.name })),
      groups: Object.values(this.patch.getGroups()).map((g) => ({ id: g.id, name: g.name, fixtureIds: g.fixtureIds })),
      effects: this.effectsEngine.getInstances().map((e) => ({
        id: e.id, name: templates.get(e.templateId) ?? e.templateId, active: e.active, fixtureIds: e.fixtureIds,
      })),
      timelines: Object.values(this.timelineEngine.getTimelines()).map((t) => ({
        id: t.id, name: t.name,
        playing: tlPlayback[t.id]?.playing ?? false,
        positionMs: Math.round(tlPlayback[t.id]?.position ?? 0),
        durationMs: t.duration, loop: t.loop,
      })),
    };
  }

  /** Toggle blackout (called by MIDI/OSC) */
  toggleBlackout(): void {
    const active = !this.engine.isBlackout();
    this.handleSetBlackout(active);
  }

  clientCount(): number { return this.wss.clients.size; }

  // ── Message handling ──────────────────────────────────────────────────────

  private async handleMessage(ws: WebSocket, raw: string): Promise<void> {
    let parsed: unknown;
    try { parsed = JSON.parse(raw); }
    catch { this.sendError(ws, 'PARSE_ERROR', 'Invalid JSON'); return; }

    const result = ClientMessageSchema.safeParse(parsed);
    if (!result.success) {
      this.sendError(ws, 'VALIDATION_ERROR', result.error.message);
      return;
    }

    await this.dispatch(ws, result.data as ClientMessage);
  }

  /** Route one validated message. `ws` receives any reply/error. */
  private async dispatch(ws: WebSocket, msg: ClientMessage): Promise<void> {
    const role = this.clientRoles.get(ws) ?? 'simple';
    if (role === 'simple' && !SIMPLE_ALLOWED.has(msg.type)) {
      this.sendError(ws, 'FORBIDDEN', `Action "${msg.type}" not allowed for performer connections`);
      return;
    }

    switch (msg.type) {
      case 'getState':
        this.sendToClient(ws, this.buildStateMsg());
        break;
      case 'setFixture':
        this.handleSetFixtures(ws, { [msg.fixtureId]: msg.params as Partial<FixtureParams> });
        break;
      case 'setFixtures':
        this.handleSetFixtures(ws, msg.fixtures as Record<string, Partial<FixtureParams>>);
        break;
      case 'moveFixture':
        this.handleMoveFixture(msg.fixtureId, msg.x, msg.y);
        break;
      case 'setBlackout':
        this.handleSetBlackout(msg.active);
        break;
      case 'setMasterDimmer':
        this.setMasterDimmer(msg.value);
        break;
      case 'adjustMasterDimmer':
        this.setMasterDimmer(this.engine.getMasterDimmer() + msg.delta);
        break;
      case 'toggleBlackout':
        this.toggleBlackout();
        break;
      case 'setGroup': {
        const group = this.patch.getGroups()[msg.groupId];
        if (!group) { this.sendError(ws, 'NOT_FOUND', 'Group not found'); break; }
        const updates: Record<string, Partial<FixtureParams>> = {};
        for (const id of group.fixtureIds) updates[id] = msg.params as Partial<FixtureParams>;
        // Not excluded from the broadcast: the sender has no optimistic copy of group edits
        this.handleSetFixtures(null, updates);
        break;
      }

      // ── Patch CRUD ─────────────────────────────────────────────────────────
      case 'addFixture': {
        // Check for address conflicts (warn but don't block)
        const profile = this.patch.getProfile(msg.profileId);
        if (!profile) { this.sendError(ws, 'NOT_FOUND', 'Profile not found'); break; }
        const conflicts = this.patch.checkAddressConflict(msg.address, profile.channelCount, undefined, msg.universe);
        if (conflicts.length > 0) {
          const names = conflicts.map((c) => `${c.fixtureName} (ch ${c.start}–${c.end})`).join(', ');
          this.sendError(ws, 'ADDRESS_CONFLICT', `Address overlaps: ${names}`);
        }
        const fixture = this.patch.addFixture(msg.name, msg.address, msg.profileId, msg.universe,
          { panInvert: msg.panInvert, tiltInvert: msg.tiltInvert, panTiltSwap: msg.panTiltSwap });
        if (!fixture) { this.sendError(ws, 'NOT_FOUND', 'Profile not found'); break; }
        const count = Object.keys(this.patch.getFixtures()).length;
        const col = (count - 1) % 5;
        const row = Math.floor((count - 1) / 5);
        this.showState = {
          ...this.showState,
          fixturePositions: { ...this.showState.fixturePositions, [fixture.id]: { x: 100 + col * 110, y: 120 + row * 110 } },
        };
        this.syncStateFromPatch();
        this.persistence.scheduleSave(this.showState);
        this.broadcastPatchUpdate();
        break;
      }
      case 'updateFixture': {
        if (msg.changes.address !== undefined || msg.changes.universe !== undefined || msg.changes.profileId !== undefined) {
          const fixture = this.patch.getFixture(msg.fixtureId);
          const profileId = msg.changes.profileId ?? fixture?.profileId ?? '';
          const profile = this.patch.getProfile(profileId);
          if (profile && fixture) {
            const conflicts = this.patch.checkAddressConflict(
              msg.changes.address ?? fixture.address, profile.channelCount, msg.fixtureId,
              msg.changes.universe ?? fixture.universe,
            );
            if (conflicts.length > 0) {
              const names = conflicts.map((c) => `${c.fixtureName} (ch ${c.start}–${c.end})`).join(', ');
              this.sendError(ws, 'ADDRESS_CONFLICT', `Address overlaps: ${names}`);
            }
          }
        }
        const fixture = this.patch.updateFixture(msg.fixtureId, msg.changes);
        if (!fixture) { this.sendError(ws, 'NOT_FOUND', 'Fixture or profile not found'); break; }
        this.syncStateFromPatch();
        this.persistence.scheduleSave(this.showState);
        this.broadcastPatchUpdate();
        break;
      }
      case 'deleteFixture': {
        const fx = this.patch.getFixture(msg.fixtureId);
        if (!fx) { this.sendError(ws, 'NOT_FOUND', 'Fixture not found'); break; }
        this.snapshotUndo(`delete fixture "${fx.name}"`);
        this.patch.deleteFixture(msg.fixtureId);
        this.setPositions(Object.fromEntries(Object.values(this.showState.positions).map((p) => {
          const { [msg.fixtureId]: _gone, ...aims } = p.aims;
          return [p.id, { ...p, aims }];
        })));
        this.syncStateFromPatch();
        this.syncGroups();
        this.persistence.scheduleSave(this.showState);
        this.broadcastPatchUpdate();
        this.broadcastGroupsUpdate();
        break;
      }
      case 'addProfile': {
        this.patch.addProfile(msg.name, msg.channelCount, msg.params, msg.defaults, msg.dimsWithColor);
        this.syncStateFromPatch();
        this.persistence.scheduleSave(this.showState);
        this.broadcastPatchUpdate();
        break;
      }
      case 'updateProfile': {
        const profile = this.patch.updateProfile(msg.profileId, msg.changes);
        if (!profile) { this.sendError(ws, 'NOT_FOUND', 'Profile not found'); break; }
        this.syncStateFromPatch();
        this.persistence.scheduleSave(this.showState);
        this.broadcastPatchUpdate();
        break;
      }
      case 'deleteProfile': {
        this.snapshotUndo('delete profile');
        const res2 = this.patch.deleteProfile(msg.profileId);
        if (!res2.success) { this.rollbackUndoSnapshot(); this.sendError(ws, 'CONFLICT', res2.reason ?? 'Cannot delete'); break; }
        this.syncStateFromPatch();
        this.persistence.scheduleSave(this.showState);
        this.broadcastPatchUpdate();
        break;
      }

      // ── Groups ─────────────────────────────────────────────────────────────
      case 'addGroup': {
        this.patch.addGroup(msg.name, msg.fixtureIds);
        this.syncGroups();
        this.persistence.scheduleSave(this.showState);
        this.broadcastGroupsUpdate();
        break;
      }
      case 'updateGroup': {
        const g = this.patch.updateGroup(msg.groupId, msg.changes);
        if (!g) { this.sendError(ws, 'NOT_FOUND', 'Group not found'); break; }
        this.syncGroups();
        this.persistence.scheduleSave(this.showState);
        this.broadcastGroupsUpdate();
        break;
      }
      case 'deleteGroup': {
        this.snapshotUndo('delete group');
        const ok2 = this.patch.deleteGroup(msg.groupId);
        if (!ok2) { this.rollbackUndoSnapshot(); this.sendError(ws, 'NOT_FOUND', 'Group not found'); break; }
        this.syncGroups();
        this.persistence.scheduleSave(this.showState);
        this.broadcastGroupsUpdate();
        break;
      }

      // ── Presets ────────────────────────────────────────────────────────────
      case 'savePreset': {
        const allParams = this.patch.getFixtureParams();
        const fixtureIds = msg.fixtureIds ?? Object.keys(allParams);
        const values: Record<string, Partial<FixtureParams>> = {};
        for (const id of fixtureIds) {
          if (allParams[id]) values[id] = { ...allParams[id] };
        }
        const preset: Preset = { id: this.newId(), name: msg.name, values, aimedAt: linkAims(values, this.showState.positions), createdAt: Date.now() };
        this.showState = { ...this.showState, presets: { ...this.showState.presets, [preset.id]: preset } };
        this.persistence.scheduleSave(this.showState);
        this.broadcast({ type: 'presetsUpdate', presets: this.showState.presets } as PresetsUpdateMsg);
        break;
      }
      case 'recallPreset': {
        this.recallPresetById(msg.presetId, msg.fadeMs ?? 0);
        break;
      }
      case 'applyScene': {
        this.handleApplyScene(msg.sceneValues as Record<string, Partial<FixtureParams>>, msg.fadeMs ?? 0);
        break;
      }
      case 'deletePreset': {
        const doomed = this.showState.presets[msg.presetId];
        if (!doomed) { this.sendError(ws, 'NOT_FOUND', 'Preset not found'); break; }
        this.snapshotUndo(`delete preset "${doomed.name}"`);
        const presets = { ...this.showState.presets };
        delete presets[msg.presetId];
        this.showState = { ...this.showState, presets };
        this.persistence.scheduleSave(this.showState);
        this.broadcast({ type: 'presetsUpdate', presets } as PresetsUpdateMsg);
        break;
      }
      case 'renamePreset': {
        const preset = this.showState.presets[msg.presetId];
        if (!preset) { this.sendError(ws, 'NOT_FOUND', 'Preset not found'); break; }
        this.snapshotUndo(`rename preset "${preset.name}"`);
        this.showState = { ...this.showState, presets: { ...this.showState.presets, [msg.presetId]: { ...preset, name: msg.name } } };
        this.persistence.scheduleSave(this.showState);
        this.broadcast({ type: 'presetsUpdate', presets: this.showState.presets } as PresetsUpdateMsg);
        break;
      }
      case 'updatePreset': {
        const preset = this.showState.presets[msg.presetId];
        if (!preset) { this.sendError(ws, 'NOT_FOUND', 'Preset not found'); break; }
        this.snapshotUndo(`overwrite preset "${preset.name}"`);
        const scope = (msg.fixtureIds && msg.fixtureIds.length > 0) ? msg.fixtureIds : Object.keys(preset.values);
        const newValues: Record<string, Partial<FixtureParams>> = {};
        for (const id of scope) {
          const p = this.showState.fixtureParams[id];
          if (p) newValues[id] = { ...p };
        }
        this.showState = { ...this.showState, presets: { ...this.showState.presets, [msg.presetId]: { ...preset, values: newValues, aimedAt: linkAims(newValues, this.showState.positions) } } };
        this.persistence.scheduleSave(this.showState);
        this.broadcast({ type: 'presetsUpdate', presets: this.showState.presets } as PresetsUpdateMsg);
        break;
      }

      // ── Positions ──────────────────────────────────────────────────────────
      case 'addPosition': {
        const aims = this.currentAims(msg.fixtureIds);
        if (Object.keys(aims).length === 0) { this.sendError(ws, 'CONFLICT', 'None of these lights can move'); break; }
        const id = this.newId();
        this.setPositions({ ...this.showState.positions, [id]: { id, name: msg.name, aims, createdAt: Date.now() } });
        break;
      }
      case 'updatePosition': {
        const old = this.showState.positions[msg.positionId];
        if (!old) { this.sendError(ws, 'NOT_FOUND', 'Position not found'); break; }
        this.snapshotUndo(`change position "${old.name}"`);
        const position = { ...old, name: msg.name ?? old.name, aims: { ...old.aims, ...this.currentAims(msg.fixtureIds ?? []) } };
        this.setPositions({ ...this.showState.positions, [old.id]: position });
        if (!msg.fixtureIds) break;
        const presets = { ...this.showState.presets };
        for (const p of Object.values(presets)) {
          const values = followPosition(p, position);
          if (values) presets[p.id] = { ...p, values };
        }
        this.showState = { ...this.showState, presets };
        this.broadcast({ type: 'presetsUpdate', presets });
        if (this.cuelistEngine.followPosition(position)) { this.syncCuelists(); this.broadcastCuelistUpdate(); }
        this.persistence.scheduleSave(this.showState);
        break;
      }
      case 'deletePosition': {
        const { [msg.positionId]: doomed, ...rest } = this.showState.positions;
        if (!doomed) { this.sendError(ws, 'NOT_FOUND', 'Position not found'); break; }
        this.snapshotUndo(`delete position "${doomed.name}"`);
        this.setPositions(rest);
        break;
      }
      case 'recallPosition': {
        const position = this.showState.positions[msg.positionId];
        if (!position) { this.sendError(ws, 'NOT_FOUND', 'Position not found'); break; }
        const ids = msg.fixtureIds ?? Object.keys(position.aims);
        this.handleApplyScene(Object.fromEntries(
          ids.filter((id) => position.aims[id]).map((id) => [id, { ...position.aims[id] } as Partial<FixtureParams>]),
        ), msg.fadeMs ?? 0);
        break;
      }

      // ── Effects ────────────────────────────────────────────────────────────
      case 'addEffect': {
        const { type: _type, templateId, fixtureIds, ...options } = msg;
        const inst = this.effectsEngine.addInstance(templateId, fixtureIds, options);
        if (!inst) { this.sendError(ws, 'NOT_FOUND', 'Effect template not found'); break; }
        this.syncEffectInstances();
        this.persistence.scheduleSave(this.showState);
        this.broadcast({ type: 'effectsUpdate', effectInstances: this.effectsEngine.getInstances() } as EffectsUpdateMsg);
        break;
      }
      case 'updateEffect': {
        const inst = this.effectsEngine.updateInstance(msg.instanceId, msg.changes);
        if (!inst) { this.sendError(ws, 'NOT_FOUND', 'Effect instance not found'); break; }
        this.syncEffectInstances();
        this.persistence.scheduleSave(this.showState);
        this.broadcast({ type: 'effectsUpdate', effectInstances: this.effectsEngine.getInstances() } as EffectsUpdateMsg);
        break;
      }
      case 'removeEffect': {
        this.snapshotUndo('remove effect');
        if (!this.effectsEngine.removeInstance(msg.instanceId)) { this.rollbackUndoSnapshot(); break; }
        this.syncEffectInstances();
        this.persistence.scheduleSave(this.showState);
        this.broadcast({ type: 'effectsUpdate', effectInstances: this.effectsEngine.getInstances() } as EffectsUpdateMsg);
        break;
      }
      case 'toggleEffect': {
        const inst = this.effectsEngine.toggleInstance(msg.instanceId, msg.active);
        if (!inst) { this.sendError(ws, 'NOT_FOUND', 'Effect instance not found'); break; }
        this.syncEffectInstances();
        this.persistence.scheduleSave(this.showState);
        this.broadcast({ type: 'effectsUpdate', effectInstances: this.effectsEngine.getInstances() } as EffectsUpdateMsg);
        break;
      }

      case 'tapTempo': this.effectsEngine.tapTempo(); this.publishTempo(); break;
      case 'setTempo': this.effectsEngine.setTempo(msg.bpm); this.publishTempo(); break;
      case 'adjustTempo': this.effectsEngine.setTempo(this.effectsEngine.getTempo() + msg.delta); this.publishTempo(); break;

      // ── Cuelists ───────────────────────────────────────────────────────────
      case 'addCuelist': this.cuelistEngine.addCuelist(msg.name); this.syncCuelists(); this.persistence.scheduleSave(this.showState); this.broadcastCuelistUpdate(); break;
      case 'deleteCuelist': {
        this.snapshotUndo('delete cuelist');
        if (!this.cuelistEngine.deleteCuelist(msg.cuelistId)) { this.rollbackUndoSnapshot(); break; }
        this.syncCuelists(); this.persistence.scheduleSave(this.showState); this.broadcastCuelistUpdate(); break;
      }
      case 'recordCue': {
        const cue = this.cuelistEngine.recordCue(msg.cuelistId, msg.label, msg.fadeIn, msg.fadeOut, msg.followMode, msg.followTime, msg.cueId);
        if (!cue) { this.sendError(ws, 'NOT_FOUND', 'Cuelist not found'); break; }
        if (!msg.cueId) cue.aimedAt = linkAims(cue.values, this.showState.positions);
        this.syncCuelists(); this.persistence.scheduleSave(this.showState); this.broadcastCuelistUpdate(); break;
      }
      case 'updateCue': {
        const cue = this.cuelistEngine.updateCue(msg.cuelistId, msg.cueId, msg.changes);
        if (!cue) { this.sendError(ws, 'NOT_FOUND', 'Cue not found'); break; }
        this.syncCuelists(); this.persistence.scheduleSave(this.showState); this.broadcastCuelistUpdate(); break;
      }
      case 'deleteCue': {
        this.snapshotUndo('delete cue');
        if (!this.cuelistEngine.deleteCue(msg.cuelistId, msg.cueId)) { this.rollbackUndoSnapshot(); break; }
        this.syncCuelists(); this.persistence.scheduleSave(this.showState); this.broadcastCuelistUpdate(); break;
      }
      case 'cuelistGo': this.cuelistEngine.go(msg.cuelistId); break;
      case 'cuelistBack': this.cuelistEngine.back(msg.cuelistId); break;
      case 'cuelistStop': this.cuelistEngine.stop(msg.cuelistId); break;
      case 'jumpToCue': this.cuelistEngine.jumpToCue(msg.cuelistId, msg.cueId); break;

      // ── Flash / bump ───────────────────────────────────────────────────────
      case 'flash':
        this.handleFlash(msg.fixtureIds, msg.active);
        break;

      // ── Simple page ────────────────────────────────────────────────────────
      case 'updateSimplePage':
        this.showState = { ...this.showState, simplePageConfig: msg.config as SimplePageConfig };
        this.persistence.scheduleSave(this.showState);
        this.broadcast({ type: 'simplePageUpdate', config: msg.config as SimplePageConfig });
        break;

      // ── Output driver ──────────────────────────────────────────────────────
      case 'setOutputDriver':
        await this.applyOutputs({ outputDriverConfig: msg.config }, () => this.outputs.setMain(msg.config));
        break;
      case 'setUniverseOutput': {
        const next = { ...this.showState.universeOutputs };
        if (msg.config) next[msg.universe] = msg.config; else delete next[msg.universe];
        await this.applyOutputs({ universeOutputs: next }, () => this.outputs.setOverride(msg.universe, msg.config));
        break;
      }
      case 'getOutputDriver':
        this.sendToClient(ws, this.outputMsg());
        break;

      // ── MIDI ───────────────────────────────────────────────────────────────
      case 'listMidiPorts': {
        const ports = await this.midiEngine.listPorts();
        this.sendToClient(ws, { type: 'midiPortsUpdate', ports, activePort: this.midiEngine.getState().activePort });
        break;
      }
      case 'setMidiPort':
        await this.midiEngine.setPort(msg.port);
        break;
      case 'addMidiMapping': {
        const mapping = this.midiEngine.addMapping(msg.label, msg.source, msg.channel, msg.number, msg.target);
        this.showState = { ...this.showState, midiMappings: this.midiEngine.getMappings() };
        this.persistence.scheduleSave(this.showState);
        this.broadcast({ type: 'midiMappingsUpdate', mappings: this.midiEngine.getMappings() });
        break;
      }
      case 'updateMidiMapping': {
        const m = this.midiEngine.updateMapping(msg.mappingId, msg.changes);
        if (!m) { this.sendError(ws, 'NOT_FOUND', 'MIDI mapping not found'); break; }
        this.showState = { ...this.showState, midiMappings: this.midiEngine.getMappings() };
        this.persistence.scheduleSave(this.showState);
        this.broadcast({ type: 'midiMappingsUpdate', mappings: this.midiEngine.getMappings() });
        break;
      }
      case 'deleteMidiMapping': {
        this.snapshotUndo('delete MIDI mapping');
        if (!this.midiEngine.deleteMapping(msg.mappingId)) { this.rollbackUndoSnapshot(); break; }
        this.showState = { ...this.showState, midiMappings: this.midiEngine.getMappings() };
        this.persistence.scheduleSave(this.showState);
        this.broadcast({ type: 'midiMappingsUpdate', mappings: this.midiEngine.getMappings() });
        break;
      }
      case 'midiLearnStart':
        this.midiEngine.startLearn(msg.mappingId);
        break;
      case 'midiLearnStop':
        this.midiEngine.stopLearn();
        break;

      // ── OSC ────────────────────────────────────────────────────────────────
      case 'setOscConfig': {
        const oscCfg = msg.config as OscConfig;
        this.showState = { ...this.showState, oscConfig: oscCfg };
        this.persistence.scheduleSave(this.showState);
        await this.oscServer.reconfigure(oscCfg);
        this.broadcast({ type: 'oscConfigUpdate', config: oscCfg });
        break;
      }

      // ── Timelines ──────────────────────────────────────────────────────────
      case 'addTimeline': {
        this.timelineEngine.addTimeline(msg.name, msg.duration, msg.loop);
        this.syncTimelines();
        this.persistence.scheduleSave(this.showState);
        this.broadcastTimelinesUpdate();
        break;
      }
      case 'deleteTimeline': {
        this.snapshotUndo('delete timeline');
        if (!this.timelineEngine.deleteTimeline(msg.timelineId)) { this.rollbackUndoSnapshot(); break; }
        this.syncTimelines();
        this.persistence.scheduleSave(this.showState);
        this.broadcastTimelinesUpdate();
        break;
      }
      case 'updateTimeline': {
        const tl = this.timelineEngine.updateTimeline(msg.timelineId, msg.changes);
        if (!tl) { this.sendError(ws, 'NOT_FOUND', 'Timeline not found'); break; }
        this.syncTimelines();
        this.persistence.scheduleSave(this.showState);
        this.broadcastTimelinesUpdate();
        break;
      }
      case 'addTimelineEvent': {
        const ev = this.timelineEngine.addEvent(msg.timelineId, msg.event);
        if (!ev) { this.sendError(ws, 'NOT_FOUND', 'Timeline not found'); break; }
        this.syncTimelines();
        this.persistence.scheduleSave(this.showState);
        this.broadcastTimelinesUpdate();
        break;
      }
      case 'updateTimelineEvent': {
        const ev = this.timelineEngine.updateEvent(msg.timelineId, msg.eventId, msg.changes);
        if (!ev) { this.sendError(ws, 'NOT_FOUND', 'Timeline event not found'); break; }
        this.syncTimelines();
        this.persistence.scheduleSave(this.showState);
        this.broadcastTimelinesUpdate();
        break;
      }
      case 'deleteTimelineEvent': {
        this.snapshotUndo('delete timeline event');
        if (!this.timelineEngine.deleteEvent(msg.timelineId, msg.eventId)) { this.rollbackUndoSnapshot(); break; }
        this.syncTimelines();
        this.persistence.scheduleSave(this.showState);
        this.broadcastTimelinesUpdate();
        break;
      }
      case 'timelineGo': this.timelineEngine.go(msg.timelineId); break;
      case 'timelineStop': this.timelineEngine.stop(msg.timelineId); break;
      case 'timelineJump': this.timelineEngine.jump(msg.timelineId, msg.positionMs); break;

      // ── Export / Import ────────────────────────────────────────────────────
      case 'exportShow':
        this.sendToClient(ws, { type: 'showExport', data: this.buildFullState() });
        break;
      case 'importShow': {
        await this.backUpAround('import');
        this.snapshotUndo('import show');
        const imported = msg.data as Partial<ShowState>;
        await this.handleImportShow(imported);
        await this.backUpAround('auto');
        this.broadcast(this.buildStateMsg());
        break;
      }

      // ── Backups ────────────────────────────────────────────────────────────
      case 'listBackups':
        this.persistence.recovery = null; // they've found the way back; stop announcing it
        await this.sendBackups(ws);
        break;
      case 'createBackup':
        try {
          await this.persistence.backUp(this.buildFullState(), 'manual');
          await this.sendBackups(ws, 'created');
        } catch (e) {
          console.error('[Persistence] Backup failed:', (e as Error).message);
          this.sendError(ws, 'BACKUP_FAILED', "Couldn't save a backup. The disk may be full.");
        }
        break;
      case 'restoreBackup': {
        const show = await this.persistence.readBackup(msg.backupId);
        if (!show) { this.sendError(ws, 'NOT_FOUND', "That backup can't be read"); await this.sendBackups(ws); break; }
        await this.backUpAround('restore');
        this.snapshotUndo('restore backup');
        // Like the outputs, OSC settings and the stage picture belong to this computer, not the backup
        this.restoreState({ ...show, oscConfig: this.showState.oscConfig, stageBackground: this.showState.stageBackground });
        await this.backUpAround('auto');
        this.broadcast(this.buildStateMsg());
        await this.sendBackups(ws, 'restored');
        break;
      }

      // ── Undo ───────────────────────────────────────────────────────────────
      case 'undo': {
        const entry = this.undoManager.pop();
        if (!entry) { this.sendError(ws, 'NOT_FOUND', 'Nothing to undo'); break; }
        this.restoreState(entry.state);
        this.broadcast(this.buildStateMsg());
        this.broadcastUndoUpdate();
        break;
      }

      // ── Stage background ───────────────────────────────────────────────────
      case 'setStageBackground': {
        this.showState = { ...this.showState, stageBackground: msg.background };
        this.persistence.scheduleSave(this.showState);
        this.broadcast({ type: 'stageBackgroundUpdate', background: msg.background });
        break;
      }
    }
  }

  // ── Handlers ──────────────────────────────────────────────────────────────

  private handleFlash(fixtureIds: string[], active: boolean): void {
    const allParams = this.patch.getFixtureParams();
    const changed: Record<string, Partial<FixtureParams>> = {};
    if (active) {
      for (const id of fixtureIds) {
        this.flashSnapshot[id] = (allParams[id]?.dimmer as number | undefined) ?? 0;
        const merged = this.patch.applyFixtureParams(id, { dimmer: 255 });
        if (merged) changed[id] = merged;
      }
    } else {
      for (const id of fixtureIds) {
        const prev = this.flashSnapshot[id] ?? 0;
        const merged = this.patch.applyFixtureParams(id, { dimmer: prev });
        if (merged) changed[id] = merged;
      }
    }
    if (Object.keys(changed).length > 0) {
      this.broadcast({ type: 'dmxUpdate', fixtures: changed, blackout: this.engine.isBlackout(), masterDimmer: this.engine.getMasterDimmer() } as DmxUpdateMsg);
    }
  }

  /**
   * Direct edits from a client. The sender already applied them optimistically,
   * so it's excluded from the broadcast (a late echo would make its slider
   * jump back), and they're kept out of the live flush for the same reason.
   * Only the changed params go over the wire, not the fixture's full state.
   */
  private handleSetFixtures(sender: WebSocket | null, updates: Record<string, Partial<FixtureParams>>): void {
    this.fadeEngine.release(updates);
    const changed: Record<string, Partial<FixtureParams>> = {};
    for (const [fixtureId, params] of Object.entries(updates)) {
      if (!this.patch.applyFixtureParams(fixtureId, params, { live: false })) {
        console.warn(`[WS] setFixture: unknown fixture "${fixtureId}"`);
        continue;
      }
      changed[fixtureId] = params;
    }
    if (Object.keys(changed).length === 0) return;
    this.syncStateFromPatch();
    this.persistence.scheduleSave(this.showState);
    this.broadcastVolatile({ type: 'dmxUpdate', fixtures: changed, blackout: this.engine.isBlackout(), masterDimmer: this.engine.getMasterDimmer() } as DmxUpdateMsg, sender ?? undefined);
  }

  /** Where these lights point now. Lights that can't move are left out. */
  private currentAims(fixtureIds: string[]): Record<string, Aim> {
    const aims: Record<string, Aim> = {};
    for (const id of fixtureIds) {
      const profile = this.patch.getProfile(this.patch.getFixture(id)?.profileId ?? '');
      const now = this.patch.getFixtureParams()[id];
      if (profile?.params.pan === undefined || profile.params.tilt === undefined || !now) continue;
      aims[id] = { pan: now.pan ?? CENTER, tilt: now.tilt ?? CENTER };
    }
    return aims;
  }

  private setPositions(positions: ShowState['positions']): void {
    this.showState = { ...this.showState, positions };
    this.persistence.scheduleSave(this.showState);
    this.broadcast({ type: 'positionsUpdate', positions });
  }

  private handleMoveFixture(fixtureId: string, x: number, y: number): void {
    this.showState = { ...this.showState, fixturePositions: { ...this.showState.fixturePositions, [fixtureId]: { x, y } } };
    this.persistence.scheduleSave(this.showState);
    // patchUpdate carries positions — no need to broadcast the full show state
    this.broadcastPatchUpdate();
  }

  private handleSetBlackout(active: boolean): void {
    this.engine.setBlackout(active);
    const fixtures: Record<string, Partial<FixtureParams>> = {};
    for (const [id, params] of Object.entries(this.patch.getFixtureParams())) {
      fixtures[id] = active ? { ...params, dimmer: 0 } : params;
    }
    this.broadcast({ type: 'dmxUpdate', fixtures, blackout: active, masterDimmer: this.engine.getMasterDimmer() } as DmxUpdateMsg);
  }

  private outputMsg(): OutputDriverUpdateMsg {
    return {
      type: 'outputDriverUpdate',
      config: this.showState.outputDriverConfig,
      universeOutputs: this.showState.universeOutputs ?? {},
      driverStatus: this.outputs.working ? 'connected' : 'error',
    };
  }

  /** Save an output change, apply it, and tell everyone whether it opened. */
  private async applyOutputs(
    changes: Partial<Pick<ShowState, 'outputDriverConfig' | 'universeOutputs'>>,
    apply: () => Promise<void>,
  ): Promise<void> {
    this.showState = { ...this.showState, ...changes };
    this.persistence.scheduleSave(this.showState);
    await apply().catch(() => {}); // the router logged why, and keeps trying
    this.broadcast(this.outputMsg());
  }

  /** Start or stop universes as fixtures move between them. */
  private followPatchedUniverses(): void {
    this.outputs.setUniverses(this.patch.getUniverses()).catch(() => {}); // reported through onStatus
  }

  // ── Backups ───────────────────────────────────────────────────────────────

  private async sendBackups(ws: WebSocket, done?: BackupsMsg['done']): Promise<void> {
    this.sendToClient(ws, { type: 'backups', backups: await this.persistence.listBackups(), done });
  }

  /**
   * Keep the current show before replacing it, and again (as `auto`) after, or
   * the newest backup would be the show they just left, and a damaged file
   * would bring that back. Undo still covers a copy that fails.
   */
  private async backUpAround(reason: 'import' | 'restore' | 'auto'): Promise<void> {
    await this.persistence.backUp(this.buildFullState(), reason)
      .catch((e) => console.error('[Persistence] Backup failed:', (e as Error).message));
  }

  // ── Undo ──────────────────────────────────────────────────────────────────

  /** Snapshot the current state as the point to return to when undoing `label`. */
  private snapshotUndo(label: string): void {
    this.undoManager.push(label, this.buildFullState());
    this.broadcastUndoUpdate();
  }

  /**
   * Discard the snapshot just pushed — used when a fused check-and-mutate
   * call reports failure after the snapshot was already taken.
   */
  private rollbackUndoSnapshot(): void {
    this.undoManager.pop();
    this.broadcastUndoUpdate();
  }

  private broadcastUndoUpdate(): void {
    this.broadcast({ type: 'undoUpdate', available: this.undoManager.available, label: this.undoManager.peekLabel() });
  }

  /**
   * Replace the live show with a snapshot. Mirrors handleImportShow, but keeps
   * the CURRENT blackout/master-dimmer — those are live output state, not data.
   */
  private restoreState(snapshot: ShowState): void {
    const newState: ShowState = {
      ...snapshot,
      blackout: this.engine.isBlackout(),
      masterDimmer: this.engine.getMasterDimmer(),
      tempoBpm: this.effectsEngine.getTempo(), // live control, like master: undo leaves it alone
      effectTemplates: [],
      cuelistPlayback: {},
      timelinePlayback: {},
      // Where the DMX goes belongs to the venue, not to the edit being undone
      outputDriverConfig: this.showState.outputDriverConfig,
      universeOutputs: this.showState.universeOutputs,
      schemaVersion: 2,
    };
    this.showState = newState;
    this.patch.init(newState);
    this.followPatchedUniverses();
    this.effectsEngine.init(newState.effectInstances ?? []);
    this.cuelistEngine.init(newState.cuelists ?? {});
    this.timelineEngine.init(newState.timelines ?? {});
    this.midiEngine.setMappings(newState.midiMappings ?? []);
    this.persistence.scheduleSave(newState);
  }

  private async handleImportShow(imported: Partial<ShowState>): Promise<void> {
    // Re-init patch from imported data
    const newState: ShowState = {
      ...this.showState,
      ...imported,
      positions: imported.positions ?? {}, // older exports have none; the current ones don't fit another rig
      blackout: false,
      effectTemplates: [],
      cuelistPlayback: {},
      timelinePlayback: {},
      schemaVersion: 2,
    };
    this.showState = newState;
    this.patch.init(newState);
    this.effectsEngine.init(newState.effectInstances ?? []);
    this.effectsEngine.setTempo(newState.tempoBpm);
    this.cuelistEngine.init(newState.cuelists ?? {});
    this.timelineEngine.init(newState.timelines ?? {});
    this.midiEngine.setMappings(newState.midiMappings ?? []);
    // OUTPUT_DRIVER in the environment beats whatever main output the file names
    const main = config.outputDriver === 'enttec-usb' ? newState.outputDriverConfig : null;
    await this.applyOutputs({}, () =>
      this.outputs.configure(main, newState.universeOutputs ?? {}, this.patch.getUniverses()));
  }

  // ── State sync helpers ────────────────────────────────────────────────────

  private syncStateFromPatch(): void {
    this.showState = {
      ...this.showState,
      profiles: this.patch.getProfiles(),
      fixtures: this.patch.getFixtures(),
      fixtureParams: this.patch.getFixtureParams(),
    };
  }

  private syncGroups(): void {
    this.showState = { ...this.showState, groups: this.patch.getGroups() };
  }

  private syncEffectInstances(): void {
    this.showState = { ...this.showState, effectInstances: this.effectsEngine.getInstances() };
  }

  private tempoMsg(): TempoUpdateMsg {
    return { type: 'tempoUpdate', bpm: this.effectsEngine.getTempo(), beat: this.effectsEngine.getBeat() };
  }

  private publishTempo(): void {
    this.showState = { ...this.showState, tempoBpm: this.effectsEngine.getTempo() };
    this.persistence.scheduleSave(this.showState);
    this.broadcast(this.tempoMsg());
  }

  private syncCuelists(): void {
    this.showState = { ...this.showState, cuelists: this.cuelistEngine.getCuelists() };
  }

  private syncTimelines(): void {
    this.showState = { ...this.showState, timelines: this.timelineEngine.getTimelines() };
  }

  private broadcastPatchUpdate(): void {
    this.followPatchedUniverses();
    const msg: PatchUpdateMsg = {
      type: 'patchUpdate',
      profiles: this.patch.getProfiles(),
      fixtures: this.patch.getFixtures(),
      fixturePositions: this.showState.fixturePositions,
      fixtureParams: this.patch.getFixtureParams(),
    };
    this.broadcast(msg);
  }

  private broadcastGroupsUpdate(): void {
    this.broadcast({ type: 'groupsUpdate', groups: this.patch.getGroups() } as { type: 'groupsUpdate'; groups: Record<string, Group> });
  }

  private buildStateMsg(): StateMsg {
    return {
      type: 'state',
      payload: this.buildFullState(),
    };
  }

  private buildFullState(): ShowState {
    return {
      ...this.showState,
      profiles: this.patch.getProfiles(),
      fixtures: this.patch.getFixtures(),
      fixtureParams: this.patch.getFixtureParams(),
      groups: this.patch.getGroups(),
      blackout: this.engine.isBlackout(),
      masterDimmer: this.engine.getMasterDimmer(),
      effectTemplates: this.effectsEngine.getTemplates(),
      effectInstances: this.effectsEngine.getInstances(),
      tempoBpm: this.effectsEngine.getTempo(),
      cuelists: this.cuelistEngine.getCuelists(),
      cuelistPlayback: this.cuelistEngine.getPlayback(),
      timelines: this.timelineEngine.getTimelines(),
      timelinePlayback: this.timelineEngine.getPlayback(),
      midiMappings: this.midiEngine.getMappings(),
    };
  }

  private broadcast(msg: ServerMessage): void {
    const json = JSON.stringify(msg);
    for (const client of this.wss.clients) {
      if (client.readyState === WebSocket.OPEN) client.send(json);
    }
  }

  private sendToClient(ws: WebSocket, msg: ServerMessage): void {
    if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
  }

  private sendError(ws: WebSocket, code: string, message: string): void {
    this.sendToClient(ws, { type: 'error', code, message });
  }

  private newId(): string {
    return Math.random().toString(36).slice(2, 10);
  }
}

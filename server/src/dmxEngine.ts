/**
 * dmxEngine.ts
 *
 * Owns the DMX buffer and drives the output at a fixed rate.
 *
 * All universes live in one flat buffer, 512 channels each, so every layer
 * below works the same however many there are. OutputRouter splits it up.
 *
 * Every frame is composed in layers, lowest priority first:
 *
 *   1. base      — `universe`: the programmer's look (fixture params, written
 *                  by direct edits, preset/cue fades, MIDI, OSC). Persistent.
 *   2. base procs — fade + cuelist engines advance and write into `universe`.
 *   3. overlays  — effects and timelines write into the frame buffer only, via
 *                  writeOverlay(). Nothing they write survives the frame, so
 *                  stopping an effect needs no "restore" bookkeeping.
 *   4. master    — grand master scales intensity channels.
 *   5. blackout  — forces intensity channels to zero (pan/tilt/gobo untouched,
 *                  so moving heads don't swing home on blackout).
 *
 * If the driver fails to open (no hardware), the engine continues to maintain
 * the buffer in memory — useful for dev/test without physical gear.
 */

import type { DMXOutput } from './output/DMXOutput.js';
import { DMX_CHANNELS, MAX_UNIVERSES, FixtureDef, FixtureParams, Profile, isFineChannel } from '@lites/shared';

const BUFFER_SIZE = DMX_CHANNELS * MAX_UNIVERSES;
const ZERO_UNIVERSE = new Uint8Array(BUFFER_SIZE); // reused for shutdown frames

type TickFn = (nowMs: number) => void;

function clamp255(v: number): number {
  return v <= 0 ? 0 : v >= 255 ? 255 : Math.round(v);
}

/**
 * Buffer index of a fixture's channel, or -1 when it falls outside the
 * fixture's universe: channels past 512 must never spill into the next one.
 * This is the only place 1-indexed addresses become buffer positions.
 */
export function channelIndex(fixture: FixtureDef, offset: number): number {
  const universe = fixture.universe ?? 1;
  const channel = fixture.address - 1 + offset;
  if (!Number.isInteger(universe) || universe < 1 || universe > MAX_UNIVERSES) return -1;
  if (channel < 0 || channel >= DMX_CHANNELS) return -1;
  return (universe - 1) * DMX_CHANNELS + channel;
}

/**
 * Turn one fixture param into channel bytes. Pan and tilt get the fixture's
 * mounting applied, and a second byte when the profile has a fine channel.
 */
export function eachByte(
  fixture: FixtureDef, profile: Profile, param: string, value: number,
  emit: (index: number, byte: number) => void,
): void {
  const { params } = profile;
  if (isFineChannel(params, param)) return; // written along with pan / tilt
  if (param !== 'pan' && param !== 'tilt') {
    if (params[param] !== undefined) emit(channelIndex(fixture, params[param]), clamp255(value));
    return;
  }
  const v = (param === 'pan' ? fixture.panInvert : fixture.tiltInvert) ? 255 - value : value;
  const motor = fixture.panTiltSwap ? (param === 'pan' ? 'tilt' : 'pan') : param;
  if (params[motor] === undefined) return;
  const fine = params[`${motor}Fine`];
  if (fine === undefined) { emit(channelIndex(fixture, params[motor]), clamp255(v)); return; }
  const word = Math.round(Math.max(0, Math.min(255, v)) * 257); // 0–255 → 0–65535
  emit(channelIndex(fixture, params[motor]), word >> 8);
  emit(channelIndex(fixture, fine), word & 255);
}

export class DmxEngine {
  /** Base layer: indices 0–511 are universe 1, 512–1023 universe 2, and so on */
  readonly universe = new Uint8Array(BUFFER_SIZE);

  private blackoutActive = false;

  /** Grand master: 0–255, applied to intensity channels at frame-build time. */
  private masterDimmer = 255;

  /** Universe indices that carry light output (scaled by master, zeroed by blackout). */
  private intensityIndices: Uint16Array = new Uint16Array(0);

  /** Lights that ignore their dimmer in color: their color channels follow it instead. */
  private colorDimmers: Array<{ dimmer: number; colors: number[] }> = [];

  private readonly output: DMXOutput;
  private tickTimer: ReturnType<typeof setTimeout> | null = null;
  private running = false;
  private fps: number;
  private nextFrameAt = 0;

  /** The frame being composed / last frame sent. Pre-allocated: no per-tick garbage. */
  private readonly frame = new Uint8Array(BUFFER_SIZE);
  /** True only while overlay processors run — writeOverlay is ignored otherwise. */
  private composing = false;

  private baseProcessors: TickFn[] = [];
  private overlayProcessors: TickFn[] = [];

  constructor(fps: number, output: DMXOutput) {
    this.fps = fps;
    this.output = output;
  }

  /** Register a processor that mutates the base layer (fades, cuelists). */
  registerTickProcessor(fn: TickFn): void {
    this.baseProcessors.push(fn);
  }

  /** Register a processor that writes frame-only overlays (effects, timelines). Later = higher priority. */
  registerOverlayProcessor(fn: TickFn): void {
    this.overlayProcessors.push(fn);
  }

  /** Open the current output driver */
  async openOutput(): Promise<void> {
    await this.output.open();
  }

  /**
   * Start the frame loop. Uses a self-correcting setTimeout chain scheduled
   * against absolute target times, so the rate doesn't drift the way a bare
   * setInterval does; if the process stalls, missed frames are skipped rather
   * than burst-sent.
   */
  startTick(): void {
    if (this.running) return;
    this.running = true;
    const intervalMs = 1000 / this.fps;
    this.nextFrameAt = performance.now();
    const loop = () => {
      if (!this.running) return;
      this.tick(Date.now());
      const now = performance.now();
      this.nextFrameAt += intervalMs;
      if (this.nextFrameAt < now) this.nextFrameAt = now + intervalMs; // fell behind: resync
      this.tickTimer = setTimeout(loop, this.nextFrameAt - now);
    };
    loop();
    console.log(`[DMX] Tick loop started at ${this.fps} fps (${intervalMs.toFixed(1)} ms interval).`);
  }

  stopTick(): void {
    this.running = false;
    if (this.tickTimer) {
      clearTimeout(this.tickTimer);
      this.tickTimer = null;
    }
  }

  /** Register which absolute channel indices (0-based) carry intensity. */
  registerIntensityIndices(indices: number[]): void {
    this.intensityIndices = Uint16Array.from(indices.filter((i) => i >= 0 && i < BUFFER_SIZE));
  }

  /** Register the lights whose color channels have to be scaled by their dimmer channel. */
  registerColorDimmers(list: Array<{ dimmer: number; colors: number[] }>): void {
    const ok = (i: number) => i >= 0 && i < BUFFER_SIZE;
    this.colorDimmers = list.filter((l) => ok(l.dimmer)).map((l) => ({ dimmer: l.dimmer, colors: l.colors.filter(ok) }));
  }

  /** @deprecated alias kept for callers that predate intensity tracking */
  registerDimmerIndices(indices: number[]): void {
    this.registerIntensityIndices(indices);
  }

  setMasterDimmer(value: number): void {
    this.masterDimmer = clamp255(value);
  }

  getMasterDimmer(): number {
    return this.masterDimmer;
  }

  /** Write fixture params into the base layer */
  writeFixture(fixture: FixtureDef, profile: Profile, params: Partial<FixtureParams>): void {
    const p = params as Record<string, number | undefined>;
    for (const paramName in profile.params) {
      const value = p[paramName];
      if (value === undefined) continue;
      eachByte(fixture, profile, paramName, value, (index, byte) => this.writeRaw(index, byte));
    }
  }

  /** Zero the whole base layer (used before rehydrating from a restored show state) */
  clearUniverse(): void {
    this.universe.fill(0);
  }

  /** Write a single channel value directly to the base layer */
  writeRaw(index: number, value: number): void {
    if (index >= 0 && index < BUFFER_SIZE) {
      this.universe[index] = clamp255(value);
    }
  }

  /**
   * Write a frame-only value (effects, timelines). Only honoured while overlay
   * processors are running; returns the clamped value actually written.
   */
  writeOverlay(index: number, value: number): number {
    const v = clamp255(value);
    if (this.composing && index >= 0 && index < BUFFER_SIZE) {
      this.frame[index] = v;
    }
    return v;
  }

  isBlackout(): boolean {
    return this.blackoutActive;
  }

  /** Blackout zeroes intensity at output time; the base layer is never touched. */
  setBlackout(active: boolean): void {
    this.blackoutActive = active;
  }

  /**
   * Compose one frame from all layers and return it. Exposed for tests;
   * the returned buffer is reused on the next call.
   */
  renderFrame(nowMs: number): Uint8Array {
    for (const proc of this.baseProcessors) {
      try { proc(nowMs); } catch (e) { console.error('[DMX] Tick processor error:', e); }
    }

    this.frame.set(this.universe);

    this.composing = true;
    for (const proc of this.overlayProcessors) {
      try { proc(nowMs); } catch (e) { console.error('[DMX] Overlay processor error:', e); }
    }
    this.composing = false;

    const idx = this.intensityIndices;
    if (this.blackoutActive) {
      for (let i = 0; i < idx.length; i++) this.frame[idx[i]] = 0;
    } else if (this.masterDimmer < 255) {
      const scale = this.masterDimmer / 255;
      for (let i = 0; i < idx.length; i++) this.frame[idx[i]] = Math.round(this.frame[idx[i]] * scale);
    }
    // Last, so the dimmer already holds effects, master and blackout. It is still
    // sent as well: these lights do use it for their built-in programs.
    for (const { dimmer, colors } of this.colorDimmers) {
      const level = this.frame[dimmer] / 255;
      for (const i of colors) this.frame[i] = Math.round(this.frame[i] * level);
    }
    return this.frame;
  }

  /** The most recently composed frame (what the fixtures are showing). */
  getFrame(): Uint8Array {
    return this.frame;
  }

  private tick(nowMs: number): void {
    this.output.send(this.renderFrame(nowMs));
  }

  /**
   * Zero every channel and send one frame synchronously.
   * Call this before closing the output so fixtures go dark on shutdown.
   */
  sendBlackout(): void {
    this.universe.fill(0);
    this.output.send(ZERO_UNIVERSE);
  }

  async close(): Promise<void> {
    this.stopTick();
    await this.output.close(); // driver handles sending a final zero frame
  }
}

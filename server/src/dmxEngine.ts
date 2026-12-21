/**
 * dmxEngine.ts
 *
 * Owns the DMX universe and drives a pluggable output driver at a fixed rate.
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
import { FixtureDef, FixtureParams, Profile } from '@lites/shared';

const DMX_CHANNELS = 512;
const ZERO_UNIVERSE = new Uint8Array(DMX_CHANNELS); // reused for shutdown frames

type TickFn = (nowMs: number) => void;

function clamp255(v: number): number {
  return v <= 0 ? 0 : v >= 255 ? 255 : Math.round(v);
}

export class DmxEngine {
  /** Base layer: indices 0–511 map to channels 1–512 */
  readonly universe = new Uint8Array(DMX_CHANNELS);

  private blackoutActive = false;

  /** Grand master: 0–255, applied to intensity channels at frame-build time. */
  private masterDimmer = 255;

  /** Universe indices that carry light output (scaled by master, zeroed by blackout). */
  private intensityIndices: Uint16Array = new Uint16Array(0);

  private output: DMXOutput;
  private tickTimer: ReturnType<typeof setTimeout> | null = null;
  private running = false;
  private fps: number;
  private nextFrameAt = 0;

  /** The frame being composed / last frame sent. Pre-allocated: no per-tick garbage. */
  private readonly frame = new Uint8Array(DMX_CHANNELS);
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
   * Hot-swap the output driver at runtime (e.g. switching from ENTTEC to Art-Net).
   * Closes the current driver first, then opens the new one.
   */
  async switchOutput(newOutput: DMXOutput): Promise<void> {
    this.output.close();
    this.output = newOutput;
    await this.output.open();
    console.log('[DMX] Output driver switched.');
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
    this.intensityIndices = Uint16Array.from(indices.filter((i) => i >= 0 && i < DMX_CHANNELS));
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
    const base = fixture.address - 1; // convert 1-indexed DMX address to 0-indexed
    const p = params as Record<string, number | undefined>;
    for (const paramName in profile.params) {
      const value = p[paramName];
      if (value === undefined) continue;
      const channelIndex = base + profile.params[paramName];
      if (channelIndex >= 0 && channelIndex < DMX_CHANNELS) {
        this.universe[channelIndex] = clamp255(value);
      }
    }
  }

  /** Zero the whole base layer (used before rehydrating from a restored show state) */
  clearUniverse(): void {
    this.universe.fill(0);
  }

  /** Write a single channel value directly to the base layer */
  writeRaw(channelIndex: number, value: number): void {
    if (channelIndex >= 0 && channelIndex < DMX_CHANNELS) {
      this.universe[channelIndex] = clamp255(value);
    }
  }

  /**
   * Write a frame-only value (effects, timelines). Only honoured while overlay
   * processors are running; returns the clamped value actually written.
   */
  writeOverlay(channelIndex: number, value: number): number {
    const v = clamp255(value);
    if (this.composing && channelIndex >= 0 && channelIndex < DMX_CHANNELS) {
      this.frame[channelIndex] = v;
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
   * Zero all 512 channels and send one frame synchronously.
   * Call this before closing the output so fixtures go dark on shutdown.
   */
  sendBlackout(): void {
    this.universe.fill(0);
    this.output.send(ZERO_UNIVERSE);
  }

  close(): void {
    this.stopTick();
    this.output.close(); // driver handles sending a final zero frame
  }
}

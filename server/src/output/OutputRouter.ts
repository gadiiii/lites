/**
 * OutputRouter.ts
 *
 * Splits the engine's frame into 512-channel universes and hands each one to
 * its own driver. Where each universe goes is decided by resolveUniverseRoutes
 * (shared with the UI, so the screen always shows what is really happening).
 *
 * Changes are applied one at a time and only touch the universes they affect:
 * re-pointing universe 2 never interrupts the lights on universe 1.
 *
 * An output that won't open, or stops working, is tried again until it does:
 * nobody may be near the computer when a cable is bumped or it boots first.
 */

import {
  DMX_CHANNELS, resolveUniverseRoutes,
  type OutputDriverConfig, type UniverseOutputs, type UniverseRoute,
} from '@lites/shared';
import type { DMXOutput } from './DMXOutput.js';
import { createOutput } from './factory.js';

interface OpenRoute { key: string; driver: DMXOutput }

export class OutputRouter implements DMXOutput {
  private readonly active = new Map<number, OpenRoute>();
  /** Serialises changes so two edits can't open the same port twice. */
  private queue: Promise<void> = Promise.resolve();
  private closed = false;
  /** Universes whose output isn't working, and why. */
  private readonly failed = new Map<number, string>();
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  /** Called when the outputs start or stop working. */
  onStatus?: (working: boolean) => void;

  constructor(
    private main: OutputDriverConfig,
    private overrides: UniverseOutputs = {},
    private universes: number[] = [1],
    private readonly create: (cfg: OutputDriverConfig) => DMXOutput = createOutput,
    private readonly retryMs = 2000,
  ) {}

  /** True unless an output failed to open or was lost. */
  get working(): boolean { return this.failed.size === 0; }

  open(): Promise<void> {
    return this.apply(() => false);
  }

  /** Change the main output. Reopens every universe that follows it. */
  setMain(main: OutputDriverConfig): Promise<void> {
    this.main = main;
    return this.apply((r) => !r.custom);
  }

  /** Give one universe its own output, or null to follow the main one again. */
  setOverride(universe: number, config: OutputDriverConfig | null): Promise<void> {
    const next = { ...this.overrides };
    if (config) next[universe] = config; else delete next[universe];
    this.overrides = next;
    return this.apply((r) => r.universe === universe);
  }

  /** Replace all routing (show import). A null main keeps the current one. */
  configure(main: OutputDriverConfig | null, overrides: UniverseOutputs, universes: number[]): Promise<void> {
    if (main) this.main = main;
    this.overrides = overrides;
    this.universes = universes;
    return this.apply(() => false);
  }

  /** Tell the router which universes have fixtures. Unchanged ones keep running. */
  setUniverses(universes: number[]): Promise<void> {
    if (universes.join() === this.universes.join()) return Promise.resolve();
    this.universes = universes;
    return this.apply(() => false);
  }

  send(frame: Uint8Array): void {
    for (const [universe, { driver }] of this.active) {
      driver.send(frame.subarray((universe - 1) * DMX_CHANNELS, universe * DMX_CHANNELS));
    }
  }

  /** Close every driver; each sends a final dark frame first. */
  close(): Promise<void> {
    this.closed = true;
    if (this.retryTimer) clearTimeout(this.retryTimer);
    return this.enqueue(() => this.closeWhere(() => true));
  }

  private enqueue(job: () => Promise<void>): Promise<void> {
    const run = this.queue.then(job);
    this.queue = run.catch(() => {});
    return run;
  }

  private async closeWhere(match: (universe: number, open: OpenRoute) => boolean): Promise<void> {
    const closing: Promise<void>[] = [];
    for (const [universe, open] of [...this.active]) {
      if (!match(universe, open)) continue;
      this.active.delete(universe);
      closing.push(Promise.resolve(open.driver.close()));
    }
    await Promise.all(closing);
  }

  /** A driver stopped working: release it, then keep trying to get it back. */
  private lost(universe: number, driver: DMXOutput): void {
    void this.enqueue(async () => {
      if (this.closed || this.active.get(universe)?.driver !== driver) return;
      this.active.delete(universe);
      const wasWorking = this.working;
      this.failed.set(universe, 'The connection was lost');
      console.warn(`[DMX] Lost the output for universe ${universe}. Trying to reconnect…`);
      if (wasWorking) this.onStatus?.(false);
      this.retryLater();
      await driver.close();
    }).catch(() => {});
  }

  private retryLater(): void {
    if (this.closed || this.retryTimer) return;
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      this.apply(() => false, true).catch(() => {}); // logged there, and it schedules the next try
    }, this.retryMs);
  }

  private apply(force: (route: UniverseRoute) => boolean, retrying = false): Promise<void> {
    return this.enqueue(async () => {
      if (this.closed) return;
      const wanted = new Map<number, { key: string; route: UniverseRoute }>();
      for (const route of resolveUniverseRoutes(this.main, this.overrides, this.universes)) {
        if (route.config) wanted.set(route.universe, { key: JSON.stringify(route.config), route });
        else if (!retrying) console.warn(`[DMX] Universe ${route.universe} is not being sent: ${route.problem}`);
      }

      // Close first, so a port or address can move between universes
      await this.closeWhere((universe, open) => {
        const w = wanted.get(universe);
        return !w || w.key !== open.key || force(w.route);
      });

      const wasWorking = this.working;
      for (const universe of this.failed.keys()) if (!wanted.has(universe)) this.failed.delete(universe);

      let firstError: unknown;
      for (const [universe, { key, route }] of wanted) {
        if (this.active.has(universe)) continue;
        const driver = this.create(route.config!);
        try {
          await driver.open();
          this.active.set(universe, { key, driver });
          driver.onLost = () => this.lost(universe, driver);
          if (this.failed.delete(universe)) console.log(`[DMX] Universe ${universe} is being sent again.`);
        } catch (e) {
          const why = (e as Error).message;
          // Once per problem, or retrying would fill the log
          if (this.failed.get(universe) !== why) console.error(`[DMX] Could not open the output for universe ${universe}, will keep trying:`, why);
          this.failed.set(universe, why);
          firstError ??= e;
        }
      }
      if (this.working !== wasWorking) this.onStatus?.(this.working);
      if (firstError) {
        this.retryLater();
        throw firstError;
      }
    });
  }
}

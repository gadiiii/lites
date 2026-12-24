/**
 * patch.ts
 *
 * Manages the fixture patch: the mapping of fixtures to DMX addresses and
 * profiles. Provides the single write path from logical fixture params
 * (dimmer/red/green/blue) to the raw DMX universe buffer.
 *
 * Also manages fixture groups — named collections of fixtures for shared
 * live control and preset scoping.
 *
 * Address arithmetic:
 *   handled by channelIndex() in dmxEngine.ts, which also knows the universe.
 */

import { randomUUID } from 'crypto';
import { CENTER, dimsWithColor, isFineChannel, Mounting, usedUniverses, FixtureDef, FixtureParams, Group, Profile, ShowState } from '@lites/shared';
import { DmxEngine, channelIndex, eachByte } from './dmxEngine.js';

/** Map key separator — param names can't contain NUL */
const SEP = '\u0000';

/** Additive colour emitters: scaled by master/blackout when a fixture has no dimmer channel. */
const EMITTER_PARAMS = ['red', 'green', 'blue', 'white', 'amber', 'uv', 'lime', 'warmwhite', 'coldwhite'];

export interface AddressConflict {
  fixtureId: string;
  fixtureName: string;
  start: number;
  end: number;
}

export class Patch {
  private profiles: Record<string, Profile> = {};
  private fixtures: Record<string, FixtureDef> = {};
  private fixtureParams: Record<string, FixtureParams> = {};
  private groups: Record<string, Group> = {};

  /**
   * Params written since the last takeDirtyLive() — the WS server flushes
   * these to clients at ~10Hz so effect/fade/timeline output is visible live.
   * Last write per fixture+param wins within a flush window.
   */
  private dirtyLive: Record<string, Record<string, number>> = {};
  private dirtyLiveCount = 0;

  /** Set whenever base params change — tells the server the show needs saving. */
  private baseChanged = false;

  /**
   * Overlay values written in the previous / current frame, keyed
   * `fixtureId\0param`. Used to (a) only report overlay values that actually
   * changed and (b) detect overlays that stopped, so clients get the base
   * value back without any engine having to "restore" it.
   */
  private overlayPrev = new Map<string, number>();
  private overlayCur = new Map<string, number>();

  private engine: DmxEngine;

  constructor(engine: DmxEngine) {
    this.engine = engine;
  }

  init(state: ShowState): void {
    // Zero the universe first — a re-init (import/undo) may have fewer fixtures
    // than before, and stale channels would otherwise stay lit.
    this.engine.clearUniverse();
    this.profiles = { ...state.profiles };
    this.fixtures = { ...state.fixtures };
    this.fixtureParams = JSON.parse(JSON.stringify(state.fixtureParams));
    this.groups = { ...(state.groups ?? {}) };

    // Hydrate the universe buffer from persisted params
    for (const fixture of Object.values(this.fixtures)) {
      const profile = this.profiles[fixture.profileId];
      const params = this.fixtureParams[fixture.id];
      if (profile && params) {
        this.engine.writeFixture(fixture, profile, params);
      }
    }

    // Register dimmer channel indices for blackout support
    this.updateDimmerIndices();
  }

  getProfiles(): Record<string, Profile> { return this.profiles; }
  getFixtures(): Record<string, FixtureDef> { return this.fixtures; }
  getFixtureParams(): Record<string, FixtureParams> { return this.fixtureParams; }
  getGroups(): Record<string, Group> { return this.groups; }
  getProfile(profileId: string): Profile | undefined { return this.profiles[profileId]; }
  /** Universes that have fixtures (always includes 1). */
  getUniverses(): number[] { return usedUniverses(this.fixtures); }
  getFixture(fixtureId: string): FixtureDef | undefined { return this.fixtures[fixtureId]; }

  /**
   * Check if a proposed address range conflicts with any existing fixture
   * in the same universe.
   * Returns an array of conflicting fixtures (empty = no conflict).
   * Optionally pass `excludeFixtureId` to ignore the fixture being updated.
   */
  checkAddressConflict(
    address: number,
    channelCount: number,
    excludeFixtureId?: string,
    universe = 1
  ): AddressConflict[] {
    const start = address;
    const end = address + channelCount - 1;
    const conflicts: AddressConflict[] = [];

    for (const fixture of Object.values(this.fixtures)) {
      if (fixture.id === excludeFixtureId) continue;
      if ((fixture.universe ?? 1) !== universe) continue;
      const profile = this.profiles[fixture.profileId];
      if (!profile) continue;
      const fStart = fixture.address;
      const fEnd = fixture.address + profile.channelCount - 1;
      if (start <= fEnd && end >= fStart) {
        conflicts.push({ fixtureId: fixture.id, fixtureName: fixture.name, start: fStart, end: fEnd });
      }
    }
    return conflicts;
  }

  /**
   * Apply a partial param update for a fixture.
   * Merges the new values into the stored params, writes to the universe buffer.
   * Returns the full merged params for the fixture.
   */
  applyFixtureParams(
    fixtureId: string,
    params: Partial<FixtureParams>,
    opts: { live?: boolean } = {}
  ): FixtureParams | null {
    const fixture = this.fixtures[fixtureId];
    if (!fixture) return null;

    const profile = this.profiles[fixture.profileId];
    if (!profile) return null;

    const current = this.fixtureParams[fixtureId] ?? this.defaultParams(profile);
    const merged: FixtureParams = { ...current, ...params } as FixtureParams;
    this.fixtureParams[fixtureId] = merged;

    this.engine.writeFixture(fixture, profile, merged);
    this.baseChanged = true;
    // Callers that broadcast the change themselves pass live:false so the
    // ~10Hz live flush doesn't echo it a second time.
    if (opts.live !== false) {
      for (const key of Object.keys(params)) {
        this.markDirty(fixtureId, key, merged[key]);
      }
    }
    return merged;
  }

  /**
   * Write a frame-only overlay value (effects, timelines). Never touches the
   * base layer or fixtureParams; only valid inside an overlay tick.
   */
  writeRawParam(fixtureId: string, paramName: string, value: number): void {
    const fixture = this.fixtures[fixtureId];
    if (!fixture) return;
    const profile = this.profiles[fixture.profileId];
    if (!profile) return;
    if (profile.params[paramName] === undefined) return;
    eachByte(fixture, profile, paramName, value, (index, byte) => this.engine.writeOverlay(index, byte));
    const v = Math.max(0, Math.min(255, value));
    const written = paramName === 'pan' || paramName === 'tilt' ? Math.round(v * 100) / 100 : Math.round(v);
    const key = fixtureId + SEP + paramName;
    this.overlayCur.set(key, written);
    if (this.overlayPrev.get(key) !== written) this.markDirty(fixtureId, paramName, written);
  }

  /** Call before overlay processors run each frame. */
  beginOverlayFrame(): void {
    this.overlayCur.clear();
  }

  /**
   * Call after overlay processors run. Anything overlaid last frame but not
   * this one has been released — report its base value so clients converge.
   */
  endOverlayFrame(): void {
    for (const key of this.overlayPrev.keys()) {
      if (this.overlayCur.has(key)) continue;
      const sep = key.indexOf(SEP);
      this.restoreBaseParam(key.slice(0, sep), key.slice(sep + 1));
    }
    const t = this.overlayPrev;
    this.overlayPrev = this.overlayCur;
    this.overlayCur = t;
  }

  /** Report a fixture's base value for a param to clients (e.g. after an overlay ends). */
  restoreBaseParam(fixtureId: string, paramName: string): void {
    const value = this.fixtureParams[fixtureId]?.[paramName];
    if (value === undefined) return;
    this.markDirty(fixtureId, paramName, value);
  }

  /** True (once) if base params changed since the last call. */
  takeBaseChanged(): boolean {
    const c = this.baseChanged;
    this.baseChanged = false;
    return c;
  }

  private markDirty(fixtureId: string, param: string, value: number): void {
    let entry = this.dirtyLive[fixtureId];
    if (!entry) {
      entry = {};
      this.dirtyLive[fixtureId] = entry;
    }
    entry[param] = value;
    this.dirtyLiveCount++;
  }

  /**
   * Swap out and return all params written since the last call, or null when
   * nothing changed. Called by the WS server's live flush loop (~10Hz).
   */
  takeDirtyLive(): Record<string, Partial<FixtureParams>> | null {
    if (this.dirtyLiveCount === 0) return null;
    const dirty = this.dirtyLive;
    this.dirtyLive = {};
    this.dirtyLiveCount = 0;
    return dirty;
  }

  // ── CRUD: Fixtures ─────────────────────────────────────────────────────────

  addFixture(name: string, address: number, profileId: string, universe = 1, mounting: Mounting = {}): FixtureDef | null {
    const profile = this.profiles[profileId];
    if (!profile) return null;

    const id = randomUUID().slice(0, 8);
    const fixture: FixtureDef = { id, name, address, universe, profileId, ...mounting };
    this.fixtures[id] = fixture;

    this.fixtureParams[id] = this.defaultParams(profile);
    this.engine.writeFixture(fixture, profile, this.fixtureParams[id]);
    this.updateDimmerIndices();
    return fixture;
  }

  updateFixture(fixtureId: string, changes: { name?: string; address?: number; universe?: number; profileId?: string } & Mounting): FixtureDef | null {
    const fixture = this.fixtures[fixtureId];
    if (!fixture) return null;

    if (changes.profileId && changes.profileId !== fixture.profileId) {
      const newProfile = this.profiles[changes.profileId];
      if (!newProfile) return null;
      this.clearFixtureFromUniverse(fixture);
      this.fixtureParams[fixtureId] = this.defaultParams(newProfile);
    } else if (changes.address !== undefined || changes.universe !== undefined) {
      this.clearFixtureFromUniverse(fixture);
    }

    const updated: FixtureDef = { ...fixture, ...changes };
    this.fixtures[fixtureId] = updated;

    const profile = this.profiles[updated.profileId];
    const params = this.fixtureParams[fixtureId];
    if (profile && params) {
      this.engine.writeFixture(updated, profile, params);
    }

    this.updateDimmerIndices();
    return updated;
  }

  deleteFixture(fixtureId: string): boolean {
    const fixture = this.fixtures[fixtureId];
    if (!fixture) return false;

    this.clearFixtureFromUniverse(fixture);
    delete this.fixtures[fixtureId];
    delete this.fixtureParams[fixtureId];

    // Remove from any groups
    for (const group of Object.values(this.groups)) {
      group.fixtureIds = group.fixtureIds.filter((id) => id !== fixtureId);
    }

    this.updateDimmerIndices();
    return true;
  }

  // ── CRUD: Profiles ─────────────────────────────────────────────────────────

  addProfile(
    name: string, channelCount: number, params: Record<string, number>,
    defaults?: Record<string, number>, dimsWithColor?: boolean,
  ): Profile {
    const id = randomUUID().slice(0, 8);
    const profile: Profile = { id, name, channelCount, params, ...(defaults && { defaults }), ...(dimsWithColor !== undefined && { dimsWithColor }) };
    this.profiles[id] = profile;
    return profile;
  }

  updateProfile(profileId: string, changes: { name?: string; channelCount?: number; params?: Record<string, number>; defaults?: Record<string, number>; dimsWithColor?: boolean }): Profile | null {
    const profile = this.profiles[profileId];
    if (!profile) return null;
    const updated: Profile = { ...profile, ...changes };
    const users = Object.values(this.fixtures).filter((f) => f.profileId === profileId);
    for (const f of users) this.clearFixtureFromUniverse(f); // channels may be about to move
    this.profiles[profileId] = updated;
    for (const f of users) {
      const start = this.defaultParams(updated) as Record<string, number>;
      const now = this.fixtureParams[f.id] as Record<string, number> | undefined;
      const next = Object.fromEntries(Object.keys(start).map((k) => [k, now?.[k] ?? start[k]]));
      this.fixtureParams[f.id] = next as FixtureParams;
      this.engine.writeFixture(f, updated, next);
    }
    this.updateDimmerIndices();
    return updated;
  }

  deleteProfile(profileId: string): { success: boolean; reason?: string } {
    const using = Object.values(this.fixtures).find((f) => f.profileId === profileId);
    if (using) {
      return { success: false, reason: `Profile in use by fixture "${using.name}"` };
    }
    if (!this.profiles[profileId]) {
      return { success: false, reason: 'Profile not found' };
    }
    delete this.profiles[profileId];
    return { success: true };
  }

  // ── CRUD: Groups ───────────────────────────────────────────────────────────

  addGroup(name: string, fixtureIds: string[]): Group {
    const id = randomUUID().slice(0, 8);
    const group: Group = { id, name, fixtureIds: fixtureIds.filter((fid) => !!this.fixtures[fid]) };
    this.groups[id] = group;
    return group;
  }

  updateGroup(groupId: string, changes: { name?: string; fixtureIds?: string[] }): Group | null {
    const group = this.groups[groupId];
    if (!group) return null;
    if (changes.name !== undefined) group.name = changes.name;
    if (changes.fixtureIds !== undefined) {
      group.fixtureIds = changes.fixtureIds.filter((fid) => !!this.fixtures[fid]);
    }
    return group;
  }

  deleteGroup(groupId: string): boolean {
    if (!this.groups[groupId]) return false;
    delete this.groups[groupId];
    return true;
  }

  // ── Helpers ────────────────────────────────────────────────────────────────

  private defaultParams(profile: Profile): FixtureParams {
    const p: Record<string, number> = {};
    for (const key of Object.keys(profile.params)) {
      if (isFineChannel(profile.params, key)) continue;
      p[key] = profile.defaults?.[key] ?? (key === 'pan' || key === 'tilt' ? CENTER : 0);
    }
    return p as FixtureParams;
  }

  private clearFixtureFromUniverse(fixture: FixtureDef): void {
    const profile = this.profiles[fixture.profileId];
    if (!profile) return;
    for (let i = 0; i < profile.channelCount; i++) {
      this.engine.writeRaw(channelIndex(fixture, i), 0);
    }
  }

  /**
   * Tell the engine which channels carry light, for grand master + blackout.
   * A fixture with a dimmer channel is controlled through it; one without
   * (e.g. a plain RGB bar) has its emitter channels scaled directly. Some have
   * a dimmer that colors ignore; their emitters follow it (dimsWithColor).
   */
  private updateDimmerIndices(): void {
    const indices: number[] = [];
    const colorDimmers: Array<{ dimmer: number; colors: number[] }> = [];
    for (const fixture of Object.values(this.fixtures)) {
      const profile = this.profiles[fixture.profileId];
      if (!profile) continue;
      const colors = EMITTER_PARAMS.filter((name) => profile.params[name] !== undefined)
        .map((name) => channelIndex(fixture, profile.params[name]));
      const dimmerOffset = profile.params['dimmer'];
      if (dimmerOffset !== undefined) {
        const dimmer = channelIndex(fixture, dimmerOffset);
        indices.push(dimmer);
        if (dimsWithColor(profile)) colorDimmers.push({ dimmer, colors });
      } else {
        indices.push(...colors);
      }
    }
    this.engine.registerIntensityIndices(indices);
    this.engine.registerColorDimmers(colorDimmers);
  }
}

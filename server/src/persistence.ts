/**
 * persistence.ts
 *
 * Loads and saves show.json. Writes are debounced (500ms) and atomic
 * (write to .tmp then rename) to prevent corruption on kill. Dated copies go
 * to backups/ (see backups.ts), and a damaged show file is replaced by the
 * newest of them.
 *
 * Fields NOT persisted (always reset on boot):
 *   - blackout (always false)
 *   - effectTemplates (built-in, code-defined)
 *   - cuelistPlayback (ephemeral runtime state)
 *   - timelinePlayback (ephemeral runtime state)
 */

import fs from 'fs/promises';
import path from 'path';
import { BackupReason, OutputDriverConfig, OscConfig, ShowBackup, ShowState } from '@lites/shared';
import { Backups, readShow } from './backups.js';

export const SCHEMA_VERSION = 2;

const DEFAULT_OUTPUT_DRIVER: OutputDriverConfig = { driver: 'enttec-usb', serialPort: '/dev/ttyUSB0' };
const DEFAULT_OSC_CONFIG: OscConfig = { enabled: false, port: 8000 };

const DEFAULT_SHOW: ShowState = {
  schemaVersion: SCHEMA_VERSION,
  profiles: {
    RGB_D: {
      id: 'RGB_D',
      name: 'RGB + Dimmer',
      channelCount: 4,
      params: { dimmer: 0, red: 1, green: 2, blue: 3 },
    },
  },
  fixtures: {
    wash1: { id: 'wash1', name: 'Wash 1', address: 1, profileId: 'RGB_D' },
    wash2: { id: 'wash2', name: 'Wash 2', address: 10, profileId: 'RGB_D' },
    wash3: { id: 'wash3', name: 'Wash 3', address: 19, profileId: 'RGB_D' },
  },
  fixtureParams: {
    wash1: { dimmer: 0, red: 0, green: 0, blue: 0 },
    wash2: { dimmer: 0, red: 0, green: 0, blue: 0 },
    wash3: { dimmer: 0, red: 0, green: 0, blue: 0 },
  },
  fixturePositions: {
    wash1: { x: 120, y: 300 },
    wash2: { x: 400, y: 300 },
    wash3: { x: 680, y: 300 },
  },
  blackout: false,
  masterDimmer: 255,
  groups: {},
  presets: {},
  positions: {},
  effectTemplates: [], // not persisted, populated by effectsEngine
  effectInstances: [],
  tempoBpm: 120,
  cuelists: {},
  cuelistPlayback: {}, // not persisted
  simplePageConfig: {
    title: 'Performer View',
    columns: 3,
    tiles: [],
  },
  midiMappings: [],
  timelines: {},
  timelinePlayback: {}, // not persisted
  outputDriverConfig: DEFAULT_OUTPUT_DRIVER,
  universeOutputs: {},
  oscConfig: DEFAULT_OSC_CONFIG,
  stageBackground: null,
};

/** Fill in whatever an older or hand-written show file leaves out. */
function withDefaults(parsed: Partial<ShowState>): ShowState {
  // Merge with defaults to handle older show files missing new fields
  return {
    ...structuredClone(DEFAULT_SHOW),
    ...parsed,
    // Always reset transient state on load
    blackout: false,
    effectTemplates: [],
    cuelistPlayback: {},
    timelinePlayback: {},
    // Ensure new v2 fields default gracefully
    schemaVersion: SCHEMA_VERSION,
    masterDimmer: parsed.masterDimmer ?? 255,
    groups: parsed.groups ?? {},
    presets: parsed.presets ?? {},
    positions: parsed.positions ?? {},
    effectInstances: parsed.effectInstances ?? [],
    tempoBpm: parsed.tempoBpm ?? 120,
    cuelists: parsed.cuelists ?? {},
    simplePageConfig: parsed.simplePageConfig ?? { title: 'Performer View', columns: 3, tiles: [] },
    midiMappings: parsed.midiMappings ?? [],
    timelines: parsed.timelines ?? {},
    outputDriverConfig: parsed.outputDriverConfig ?? DEFAULT_OUTPUT_DRIVER,
    universeOutputs: parsed.universeOutputs ?? {},
    oscConfig: parsed.oscConfig ?? DEFAULT_OSC_CONFIG,
    stageBackground: parsed.stageBackground ?? null,
  };
}

/**
 * The part of a show worth a backup, as text to compare. Moving a fader or
 * starting an effect changes the file too, but isn't an edit to the show.
 */
function contentOf(state: ShowState): string {
  const {
    fixtureParams, blackout, masterDimmer, tempoBpm, effectTemplates, cuelistPlayback, timelinePlayback,
    ...show
  } = state;
  return JSON.stringify({
    ...show,
    effectInstances: show.effectInstances.map((e) => ({ ...e, active: null, startTime: null })),
  });
}

/** While a show is being edited, the version before a change is copied this often. */
const BACKUP_EVERY_MS = 10 * 60_000;
const DEBOUNCE_MS = 500;
const MAX_WAIT_MS = 5000;

export class Persistence {
  private filePath: string;
  private debounceTimer: ReturnType<typeof setTimeout> | null = null;
  private pendingState: ShowState | null = null;
  /** When the oldest unsaved change was scheduled (0 = nothing pending). */
  private pendingSince = 0;
  /** Serialises writes so two flushes can't race on the same .tmp file. */
  private writeChain: Promise<void> = Promise.resolve();

  private backups: Backups;
  /** What the show file and the newest backup hold, from contentOf */
  private onDisk = '';
  private backedUp = '';
  private lastBackupAt = 0;
  /** Set when the show file was damaged at startup. `from` is the backup's time. */
  recovery: { from: number | null } | null = null;

  constructor(filePath: string) {
    this.filePath = filePath;
    this.backups = new Backups(filePath);
  }

  async load(): Promise<ShowState> {
    let state: ShowState;
    try {
      const parsed = await readShow(this.filePath);
      state = withDefaults(parsed);
      console.log(`[Persistence] Loaded show from "${this.filePath}" (schema v${parsed.schemaVersion ?? 1}).`);
    } catch (err: unknown) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
        console.log('[Persistence] No show file found; using defaults.');
        return withDefaults({});
      }
      console.warn(`[Persistence] Failed to load show file: ${(err as Error).message}`);
      return this.recover();
    }

    // The last session's final edits have no backup yet: the show file was their only copy
    this.onDisk = contentOf(state);
    const newest = await this.backups.newest();
    if (newest) this.backedUp = contentOf(withDefaults(newest.show));
    this.lastBackupAt = Date.now();
    if (this.onDisk !== this.backedUp) await this.takeBackup('start');
    return state;
  }

  /** The show file is damaged. Set it aside and carry on from the newest backup. */
  private async recover(): Promise<ShowState> {
    const kept = await this.backups.add('damaged').then(() => true, () => false);
    const newest = await this.backups.newest();
    if (!newest) {
      this.recovery = { from: null };
      console.warn('[Persistence] No backup to recover from; using defaults.');
      return withDefaults({});
    }
    this.recovery = { from: newest.createdAt };
    console.warn(`[Persistence] Recovered the show from backup "${newest.id}".`);
    const state = withDefaults(newest.show);
    this.backedUp = contentOf(state);
    this.lastBackupAt = Date.now();
    if (kept) this.scheduleSave(state);
    return state;
  }

  // ── Backups ───────────────────────────────────────────────────────────────

  listBackups(): Promise<ShowBackup[]> {
    return this.backups.list();
  }

  /** The complete show in a backup, or null if it's gone or can't be read. */
  async readBackup(id: string): Promise<ShowState | null> {
    const show = await this.backups.read(id);
    return show && withDefaults(show);
  }

  /** Back up `state` now, whatever the schedule says. */
  backUp(state: ShowState, reason: BackupReason): Promise<void> {
    this.pendingState = state;
    const run = this.writeChain.then(async () => {
      await this.writeNow();
      await this.backups.add(reason);
      this.backedUp = this.onDisk;
      this.lastBackupAt = Date.now();
    });
    this.writeChain = run.catch(() => {});
    return run;
  }

  /** Copy the show file. A backup that fails must never stop the show from saving. */
  private async takeBackup(reason: BackupReason): Promise<void> {
    try {
      await this.backups.add(reason);
      this.backedUp = this.onDisk;
      this.lastBackupAt = Date.now();
    } catch (e) {
      console.error('[Persistence] Backup failed:', (e as Error).message);
    }
  }

  /**
   * Schedule a debounced save. Rapid calls coalesce into a single write, but
   * a save is never postponed more than MAX_WAIT_MS — a continuously running
   * source (long cue chain, a MIDI fader being ridden) can't starve it.
   */
  scheduleSave(state: ShowState): void {
    this.pendingState = state;
    const now = Date.now();
    if (this.pendingSince === 0) this.pendingSince = now;
    if (this.debounceTimer) clearTimeout(this.debounceTimer);
    const wait = Math.max(0, Math.min(DEBOUNCE_MS, this.pendingSince + MAX_WAIT_MS - now));
    this.debounceTimer = setTimeout(() => {
      this.debounceTimer = null;
      this.pendingSince = 0;
      this.flush().catch((e) =>
        console.error('[Persistence] Save failed:', (e as Error).message)
      );
    }, wait);
  }

  /** Force an immediate write (call on clean shutdown). Writes never overlap. */
  flush(): Promise<void> {
    const run = this.writeChain.then(() => this.writeNow());
    this.writeChain = run.catch(() => {});
    return run;
  }

  private async writeNow(): Promise<void> {
    if (!this.pendingState) return;
    const state = this.pendingState;
    this.pendingState = null;
    this.pendingSince = 0;
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }

    // Strip transient fields before writing
    const toSave: ShowState = {
      ...state,
      schemaVersion: SCHEMA_VERSION,
      blackout: false,       // transient
      effectTemplates: [],   // built-in, not stored
      cuelistPlayback: {},   // ephemeral
      timelinePlayback: {},  // ephemeral
    };

    const tmpPath = this.filePath + '.tmp';
    const dir = path.dirname(this.filePath);

    const text = JSON.stringify(toSave, null, 2);
    const content = contentOf(toSave);

    await fs.mkdir(dir, { recursive: true });
    // Copy the version this write replaces, so a bad edit can be taken back
    if (this.onDisk && content !== this.onDisk && this.onDisk !== this.backedUp
      && Date.now() - this.lastBackupAt >= BACKUP_EVERY_MS) await this.takeBackup('auto');

    // Synced before the rename, or pulling the plug could leave an empty file
    const file = await fs.open(tmpPath, 'w');
    try {
      await file.writeFile(text, 'utf8');
      await file.sync();
    } finally {
      await file.close();
    }
    await fs.rename(tmpPath, this.filePath);
    this.onDisk = content;
    console.log(`[Persistence] Show saved to "${this.filePath}".`);
  }
}

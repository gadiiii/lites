/**
 * backups.ts
 *
 * Dated copies of the show file, kept in `backups/` beside it. Persistence
 * decides when to take one; this file names, lists, reads and prunes them.
 */

import fs from 'fs/promises';
import path from 'path';
import type { BackupReason, ShowBackup, ShowState } from '@lites/shared';

/** The newest automatic copies, all kept. */
const KEEP_RECENT = 30;
/** Beyond those, the last copy of each day, for this many days that have one. */
const KEEP_DAYS = 60;
/** Copies someone asked for, counted apart so automatic ones can't push them out. */
const KEEP_MANUAL = 50;

const REASONS: readonly BackupReason[] = ['auto', 'start', 'manual', 'import', 'restore', 'damaged'];
const ID = /^(\d{4}-\d\d-\d\d)T(\d\d)-(\d\d)-(\d\d)-(\d{3})Z\.([a-z]+)$/;

function parseId(id: string): { createdAt: number; reason: BackupReason } | null {
  const m = ID.exec(id);
  if (!m || !REASONS.includes(m[6] as BackupReason)) return null;
  const createdAt = Date.parse(`${m[1]}T${m[2]}:${m[3]}:${m[4]}.${m[5]}Z`);
  return Number.isNaN(createdAt) ? null : { createdAt, reason: m[6] as BackupReason };
}

const count = (v: unknown) => (v && typeof v === 'object' ? Object.keys(v).length : 0);

/** Read a show file, or throw if what's in it isn't a show. */
export async function readShow(file: string): Promise<Partial<ShowState>> {
  const show = JSON.parse(await fs.readFile(file, 'utf8')) as Partial<ShowState> | null;
  if (!show || typeof show !== 'object' || Array.isArray(show)) throw new Error('Not a lites show');
  return show;
}

export class Backups {
  private dir: string;
  /** `show` for show.json, so two shows in one folder keep separate copies */
  private prefix: string;
  /** Copies never change once written, so each is only read once */
  private details = new Map<string, ShowBackup>();

  constructor(private showFile: string) {
    this.dir = path.join(path.dirname(showFile), 'backups');
    this.prefix = path.basename(showFile, path.extname(showFile));
  }

  private fileFor(id: string): string {
    return path.join(this.dir, `${this.prefix}.${id}.json`);
  }

  /** Newest first. */
  private async ids(): Promise<string[]> {
    const names = await fs.readdir(this.dir).catch(() => [] as string[]);
    const start = `${this.prefix}.`;
    return names
      .filter((n) => n.startsWith(start) && n.endsWith('.json'))
      .map((n) => n.slice(start.length, -'.json'.length))
      .filter((id) => parseId(id))
      .sort()
      .reverse();
  }

  /** Copy the show file as it is on disk now. */
  async add(reason: BackupReason): Promise<string> {
    await fs.mkdir(this.dir, { recursive: true });
    // Two in the same millisecond would share a name
    let at = Date.now();
    let id: string;
    do {
      id = `${new Date(at++).toISOString().replace(/[:.]/g, '-')}.${reason}`;
    } while (await fs.access(this.fileFor(id)).then(() => true, () => false));
    // Copied under another name first, so a power cut can't leave half a backup
    const tmp = `${this.fileFor(id)}.tmp`;
    await fs.copyFile(this.showFile, tmp);
    await fs.rename(tmp, this.fileFor(id));
    await this.prune();
    return id;
  }

  async list(): Promise<ShowBackup[]> {
    const list: ShowBackup[] = [];
    for (const id of await this.ids()) {
      let b = this.details.get(id);
      if (!b) {
        const { createdAt, reason } = parseId(id)!;
        try {
          const show = await readShow(this.fileFor(id));
          b = {
            id, createdAt, reason,
            fixtures: count(show.fixtures),
            presets: count(show.presets),
            cues: Object.values(show.cuelists ?? {}).reduce((n, l) => n + (l.cues?.length ?? 0), 0),
          };
        } catch { continue; } // damaged copies stay on disk, but there's nothing to restore
        this.details.set(id, b);
      }
      list.push(b);
    }
    return list;
  }

  /** The show in a backup, or null if there's no such backup. Ids come from clients. */
  async read(id: string): Promise<Partial<ShowState> | null> {
    if (!parseId(id)) return null;
    return readShow(this.fileFor(id)).catch(() => null);
  }

  /** The newest copy that can be read. */
  async newest(): Promise<{ id: string; createdAt: number; show: Partial<ShowState> } | null> {
    for (const id of await this.ids()) {
      const show = await this.read(id);
      if (show) return { id, createdAt: parseId(id)!.createdAt, show };
    }
    return null;
  }

  private async prune(): Promise<void> {
    const ids = await this.ids();
    const manual = ids.filter((id) => parseId(id)!.reason === 'manual');
    const others = ids.filter((id) => parseId(id)!.reason !== 'manual');
    const keep = new Set([...manual.slice(0, KEEP_MANUAL), ...others.slice(0, KEEP_RECENT)]);
    const days = new Set<string>();
    for (const id of others) {
      const day = new Date(parseId(id)!.createdAt).toDateString();
      if (days.has(day)) continue;
      days.add(day);
      if (days.size <= KEEP_DAYS) keep.add(id);
    }
    for (const id of ids) {
      if (keep.has(id)) continue;
      await fs.unlink(this.fileFor(id)).catch(() => {});
      this.details.delete(id);
    }
  }
}

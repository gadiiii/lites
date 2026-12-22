/**
 * timelineEngine.ts
 *
 * Manages timeline playback. Timelines are time-coded sequences of fixture
 * parameter events that play back at a configurable speed.
 *
 * Runs as a DmxEngine overlay processor (like EffectsEngine): its output is
 * composed on top of the base look each frame and never written into base
 * fixture params.
 *
 * Event interpolation: linear ramp from the param's previous event value (or
 * its base value) up to the event's target value over the event's `fadeIn` ms.
 */

import { randomUUID } from 'crypto';
import { fadeValue, Timeline, TimelineEvent, TimelinePlayback } from '@lites/shared';
import type { Patch } from './patch.js';

interface PlaybackState {
  playing: boolean;
  startRealMs: number;   // real clock when playback started
  startPosMs: number;    // timeline position when playback started (for resume)
}

type OnUpdate = (timelines: Record<string, Timeline>, playback: Record<string, TimelinePlayback>) => void;

export class TimelineEngine {
  private timelines = new Map<string, Timeline>();
  private playback = new Map<string, PlaybackState>();
  private patch: Patch;
  private onUpdate: OnUpdate;

  constructor(patch: Patch, onUpdate: OnUpdate) {
    this.patch = patch;
    this.onUpdate = onUpdate;
  }

  /** Load persisted timelines. Clears existing state so re-init (import/undo) can't resurrect deleted entries. */
  init(timelines: Record<string, Timeline>): void {
    this.timelines.clear();
    this.playback.clear();
    for (const tl of Object.values(timelines)) {
      tl.events.sort((a, b) => a.time - b.time);
      this.timelines.set(tl.id, tl);
      this.playback.set(tl.id, { playing: false, startRealMs: 0, startPosMs: 0 });
    }
  }

  /**
   * Overlay processor, called every DMX frame. A timeline drives output while
   * it is playing and also while paused mid-way or parked at its end (it
   * holds its look, like a paused playback on a console). Rewinding a stopped
   * timeline to 0 releases it and fixtures fall back to their base values.
   */
  tick(nowMs: number): void {
    let anyUpdate = false;

    for (const [id, pb] of this.playback.entries()) {
      const tl = this.timelines.get(id);
      if (!tl) continue;

      let pos: number;
      if (pb.playing) {
        pos = pb.startPosMs + (nowMs - pb.startRealMs);
        if (pos > tl.duration) {
          if (tl.loop && tl.duration > 0) {
            pos = pos % tl.duration;
            pb.startPosMs = pos;
            pb.startRealMs = nowMs;
          } else {
            pb.playing = false;
            pb.startPosMs = tl.duration; // park the playhead at the end
            pos = tl.duration;
            anyUpdate = true;
          }
        }
      } else {
        if (pb.startPosMs <= 0) continue; // rewound + stopped → released
        pos = pb.startPosMs;
      }

      this.renderAt(tl, pos);
    }

    if (anyUpdate) this.broadcastUpdate();
  }

  /**
   * Write every fixture param the timeline has touched by `pos`. Each param
   * holds the value of its most recent event, ramping over that event's
   * fadeIn from the param's previous event value (or its base value if this
   * is the first event for that param).
   */
  private renderAt(tl: Timeline, pos: number): void {
    const held = new Map<string, { prev: number | undefined; ev: TimelineEvent }>();
    for (const ev of tl.events) {
      if (ev.time > pos) break; // events are kept sorted by time
      const key = ev.fixtureId + '\u0000' + ev.param;
      held.set(key, { prev: held.get(key)?.ev.value, ev });
    }
    if (held.size === 0) return;
    const base = this.patch.getFixtureParams();
    for (const { prev, ev } of held.values()) {
      const from = prev ?? base[ev.fixtureId]?.[ev.param] ?? 0;
      const t = ev.fadeIn > 0 ? Math.min(1, (pos - ev.time) / ev.fadeIn) : 1;
      this.patch.writeRawParam(ev.fixtureId, ev.param, fadeValue(ev.param, from, ev.value, t));
    }
  }

  // ── Transport ──────────────────────────────────────────────────────────────

  go(timelineId: string): void {
    const pb = this.playback.get(timelineId);
    if (!pb) return;
    // If paused at the end, restart from the top instead of instantly finishing
    const tl = this.timelines.get(timelineId);
    if (tl && pb.startPosMs >= tl.duration) pb.startPosMs = 0;
    pb.playing = true;
    pb.startRealMs = Date.now();
    this.broadcastUpdate();
  }

  stop(timelineId: string): void {
    const pb = this.playback.get(timelineId);
    if (!pb) return;
    if (pb.playing) {
      // Capture the position so a subsequent go() resumes from the pause point
      const tl = this.timelines.get(timelineId);
      const pos = pb.startPosMs + (Date.now() - pb.startRealMs);
      pb.startPosMs = tl ? Math.min(tl.duration, pos) : pos;
    }
    pb.playing = false;
    this.broadcastUpdate();
  }

  jump(timelineId: string, positionMs: number): void {
    const pb = this.playback.get(timelineId);
    if (!pb) return;
    pb.startPosMs = positionMs;
    pb.startRealMs = Date.now();
    this.broadcastUpdate();
  }

  // ── CRUD ───────────────────────────────────────────────────────────────────

  addTimeline(name: string, duration: number, loop = false): Timeline {
    const id = randomUUID().slice(0, 8);
    const tl: Timeline = { id, name, duration, events: [], loop };
    this.timelines.set(id, tl);
    this.playback.set(id, { playing: false, startRealMs: 0, startPosMs: 0 });
    return tl;
  }

  updateTimeline(timelineId: string, changes: { name?: string; duration?: number; loop?: boolean }): Timeline | null {
    const tl = this.timelines.get(timelineId);
    if (!tl) return null;
    if (changes.name !== undefined) tl.name = changes.name;
    if (changes.duration !== undefined) tl.duration = changes.duration;
    if (changes.loop !== undefined) tl.loop = changes.loop;
    return tl;
  }

  deleteTimeline(timelineId: string): boolean {
    this.playback.delete(timelineId);
    return this.timelines.delete(timelineId);
  }

  addEvent(timelineId: string, eventData: Omit<TimelineEvent, 'id'>): TimelineEvent | null {
    const tl = this.timelines.get(timelineId);
    if (!tl) return null;
    const event: TimelineEvent = { ...eventData, id: randomUUID().slice(0, 8) };
    tl.events.push(event);
    tl.events.sort((a, b) => a.time - b.time);
    return event;
  }

  updateEvent(timelineId: string, eventId: string, changes: Partial<Omit<TimelineEvent, 'id'>>): TimelineEvent | null {
    const tl = this.timelines.get(timelineId);
    if (!tl) return null;
    const event = tl.events.find((e) => e.id === eventId);
    if (!event) return null;
    Object.assign(event, changes);
    tl.events.sort((a, b) => a.time - b.time);
    return event;
  }

  deleteEvent(timelineId: string, eventId: string): boolean {
    const tl = this.timelines.get(timelineId);
    if (!tl) return false;
    const idx = tl.events.findIndex((e) => e.id === eventId);
    if (idx === -1) return false;
    tl.events.splice(idx, 1);
    return true;
  }

  // ── Accessors ──────────────────────────────────────────────────────────────

  getTimelines(): Record<string, Timeline> {
    const result: Record<string, Timeline> = {};
    for (const [id, tl] of this.timelines.entries()) {
      result[id] = tl;
    }
    return result;
  }

  getPlayback(): Record<string, TimelinePlayback> {
    const result: Record<string, TimelinePlayback> = {};
    for (const [id, pb] of this.playback.entries()) {
      const tl = this.timelines.get(id);
      let position = pb.startPosMs;
      if (pb.playing && tl) {
        position = Math.min(tl.duration, pb.startPosMs + (Date.now() - pb.startRealMs));
      }
      result[id] = { playing: pb.playing, position };
    }
    return result;
  }

  private broadcastUpdate(): void {
    this.onUpdate(this.getTimelines(), this.getPlayback());
  }
}

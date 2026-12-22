import React, { useState, useEffect, useRef } from 'react';
import { useShowStore } from '../store/useShowStore.js';
import { useShallow } from 'zustand/react/shallow';
import type { Timeline, TimelineEvent, TimelinePlayback, ClientMessage } from '../types.js';
import { T } from '../theme.js';
import { Btn, Input, Select, Label, Section, EmptyState } from '../ui.js';
import { useViewportClass } from '../useViewport.js';

interface TimelinePageProps {
  ws: { send: (msg: ClientMessage) => void };
}

const RULER_HEIGHT = 28;
const ROW_HEIGHT = 32;
const LABEL_WIDTH = 120;
const PX_PER_SEC = 80; // pixels per second at zoom=1

export default function TimelinePage({ ws }: TimelinePageProps) {
  const { timelines, timelinePlayback, fixtures } = useShowStore(useShallow((s) => ({
    timelines: s.timelines,
    timelinePlayback: s.timelinePlayback,
    fixtures: s.fixtures,
  })));

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const phone = useViewportClass() === 'narrow';
  const [zoom, setZoom] = useState(1);

  const selected = selectedId ? timelines[selectedId] : null;
  const playback: TimelinePlayback = (selectedId && timelinePlayback[selectedId]) ? timelinePlayback[selectedId] : { playing: false, position: 0 };

  const addTimeline = () => {
    ws.send({ type: 'addTimeline', name: 'New Timeline', duration: 10000, loop: false });
  };

  const deleteTimeline = (id: string) => {
    ws.send({ type: 'deleteTimeline', timelineId: id });
    if (selectedId === id) setSelectedId(null);
  };

  return (
    <div style={{ display: 'flex', height: '100%', overflow: 'hidden' }}>
      {/* ── Timeline list sidebar ──────────────────────────────────────────────── */}
      <div style={{
        width: phone ? '100%' : 200,
        borderRight: phone ? 'none' : `1px solid ${T.border}`,
        display: phone && selected ? 'none' : 'flex',
        flexDirection: 'column',
        flexShrink: 0,
      }}>
        <Section
          title="Timelines"
          toolbar={<Btn variant="primary" size="sm" onClick={addTimeline}>+</Btn>}
          headerStyle={{ padding: '7px 10px' }}
        />
        <div style={{ flex: 1, overflowY: 'auto' }}>
          {Object.values(timelines).map((tl) => {
            const pb = timelinePlayback[tl.id];
            const isSelected = tl.id === selectedId;
            return (
              <div
                key={tl.id}
                onClick={() => setSelectedId(tl.id)}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  padding: '6px 10px',
                  background: isSelected ? T.surface2 : 'transparent',
                  borderLeft: isSelected ? `2px solid ${T.select}` : '2px solid transparent',
                  cursor: 'pointer',
                  gap: 4,
                }}
              >
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontSize: 14, color: T.text, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {tl.name}
                  </div>
                  <div style={{ fontSize: 13, color: T.muted }}>{(tl.duration / 1000).toFixed(1)}s {tl.loop ? '↻' : ''}</div>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                  {pb?.playing && <span style={{ color: T.success, fontSize: 13 }}>▶</span>}
                  <button
                    onClick={(e) => { e.stopPropagation(); deleteTimeline(tl.id); }}
                    style={{ background: 'none', border: 'none', color: T.danger, cursor: 'pointer', fontSize: 14, padding: 2 }}
                  >
                    ×
                  </button>
                </div>
              </div>
            );
          })}
          {Object.keys(timelines).length === 0 && (
            <EmptyState message="No timelines." detail="Click + to create one." />
          )}
        </div>
      </div>

      {/* ── Timeline editor ────────────────────────────────────────────────────── */}
      <div style={{ flex: 1, display: phone && !selected ? 'none' : 'flex', flexDirection: 'column', overflow: 'hidden' }}>
        {selected && phone && (
          <div style={{ padding: '6px 10px', borderBottom: `1px solid ${T.border}`, display: 'flex', alignItems: 'center', gap: 8 }}>
            <Btn onClick={() => setSelectedId(null)} aria-label="Back to timelines">‹</Btn>
            <span style={{ fontWeight: 600, fontSize: 14 }}>{selected.name}</span>
          </div>
        )}
        {selected ? (
          <TimelineEditor
            timeline={selected}
            playback={playback}
            fixtures={fixtures}
            zoom={zoom}
            onZoomChange={setZoom}
            ws={ws}
          />
        ) : (
          <EmptyState message="Select a timeline to edit" />
        )}
      </div>
    </div>
  );
}

// ── Timeline editor ────────────────────────────────────────────────────────────

interface TimelineEditorProps {
  timeline: Timeline;
  playback: TimelinePlayback;
  fixtures: Record<string, import('../types.js').FixtureDef>;
  zoom: number;
  onZoomChange: (z: number) => void;
  ws: { send: (msg: ClientMessage) => void };
}

function TimelineEditor({ timeline, playback, fixtures, zoom, onZoomChange, ws }: TimelineEditorProps) {
  const pxPerMs = (PX_PER_SEC * zoom) / 1000;
  const totalWidth = Math.max(timeline.duration * pxPerMs + 80, 400);

  // Fixture rows that appear on the timeline (fixtures referenced by events)
  const fixtureIds = [...new Set(timeline.events.map((e) => e.fixtureId))];

  const [editing, setEditing] = useState<{ name: string; duration: string; loop: boolean }>({
    name: timeline.name,
    duration: String(timeline.duration / 1000),
    loop: timeline.loop,
  });
  const [showProps, setShowProps] = useState(false);
  const phone = useViewportClass() === 'narrow'; // the name is already in the back bar

  const saveProps = () => {
    ws.send({
      type: 'updateTimeline',
      timelineId: timeline.id,
      changes: {
        name: editing.name,
        duration: Math.max(100, Math.round(parseFloat(editing.duration) * 1000)),
        loop: editing.loop,
      },
    });
    setShowProps(false);
  };

  const [newEventFixtureId, setNewEventFixtureId] = useState('');
  const [newEventParam, setNewEventParam] = useState('dimmer');
  const [newEventTime, setNewEventTime] = useState('0');
  const [newEventValue, setNewEventValue] = useState('255');
  const [newEventFadeIn, setNewEventFadeIn] = useState('1000');

  const addEvent = () => {
    const fixtureId = newEventFixtureId || Object.keys(fixtures)[0];
    if (!fixtureId) return;
    ws.send({
      type: 'addTimelineEvent',
      timelineId: timeline.id,
      event: {
        fixtureId,
        param: newEventParam,
        time: Math.round(parseFloat(newEventTime) * 1000),
        value: Math.min(255, Math.max(0, parseInt(newEventValue))),
        fadeIn: Math.max(0, parseInt(newEventFadeIn)),
      },
    });
  };

  const deleteEvent = (eventId: string) => {
    ws.send({ type: 'deleteTimelineEvent', timelineId: timeline.id, eventId });
  };

  const commitEvent = (eventId: string, changes: { time?: number; fadeIn?: number }) => {
    ws.send({ type: 'updateTimelineEvent', timelineId: timeline.id, eventId, changes });
  };

  /** Click on empty ruler/track space → jump the playhead there (100ms snap) */
  const jumpToClick = (e: React.MouseEvent<HTMLElement>, el: HTMLElement) => {
    const rect = el.getBoundingClientRect();
    const ms = Math.max(0, Math.min(timeline.duration, snapMs((e.clientX - rect.left) / pxPerMs)));
    ws.send({ type: 'timelineJump', timelineId: timeline.id, positionMs: ms });
  };

  const isPlaying = playback.playing;

  // The server only broadcasts playback position on transport events
  // (play/stop/jump), so extrapolate between broadcasts with the local clock
  // to keep the playhead moving during playback.
  const [position, setPosition] = useState(playback.position);
  useEffect(() => {
    if (!playback.playing) {
      setPosition(playback.position);
      return;
    }
    const receivedAt = performance.now();
    let raf: number;
    const step = () => {
      let pos = playback.position + (performance.now() - receivedAt);
      pos = timeline.loop && timeline.duration > 0
        ? pos % timeline.duration
        : Math.min(pos, timeline.duration);
      setPosition(pos);
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [playback.playing, playback.position, timeline.duration, timeline.loop]);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
      {/* Transport bar */}
      <div style={{
        display: 'flex',
        alignItems: 'center',
        flexWrap: 'wrap',
        gap: 8,
        padding: '6px 12px',
        borderBottom: `1px solid ${T.border}`,
        flexShrink: 0,
      }}>
        <span style={{ display: phone ? 'none' : undefined, fontWeight: 600, color: T.text, fontSize: 14, minWidth: 120, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          {timeline.name}
        </span>
        <Btn
          variant={isPlaying ? 'danger' : 'primary'}
          onClick={() => { isPlaying ? ws.send({ type: 'timelineStop', timelineId: timeline.id }) : ws.send({ type: 'timelineGo', timelineId: timeline.id }); }}
        >
          {isPlaying ? 'Stop' : 'Play'}
        </Btn>
        <Btn
          variant="ghost"
          size="sm"
          onClick={() => ws.send({ type: 'timelineJump', timelineId: timeline.id, positionMs: 0 })}
        >Rewind</Btn>
        <span style={{ fontSize: 13, color: T.muted, fontFamily: T.font }}>
          {(position / 1000).toFixed(2)}s / {(timeline.duration / 1000).toFixed(1)}s
        </span>
        <label style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 13, color: T.muted }}>
          Zoom
          <input
            type="range"
            min={0.2}
            max={5}
            step={0.1}
            value={zoom}
            onChange={(e) => onZoomChange(Number(e.target.value))}
            style={{ width: 80 }}
          />
          {zoom.toFixed(1)}×
        </label>
        <Btn variant="ghost" size="sm" onClick={() => setShowProps(!showProps)} style={{ marginLeft: 'auto' }}>
          Edit details
        </Btn>
      </div>

      {/* Properties drawer */}
      {showProps && (
        <div style={{ padding: '8px 12px', borderBottom: `1px solid ${T.border}`, display: 'flex', gap: 12, alignItems: 'center', flexShrink: 0, flexWrap: 'wrap' }}>
          <label style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
            <Label>Name</Label>
            <Input value={editing.name} onChange={(e) => setEditing((p) => ({ ...p, name: e.target.value }))} />
          </label>
          <label style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
            <Label>Duration (s)</Label>
            <Input type="number" min={0.1} step={0.1} value={editing.duration} onChange={(e) => setEditing((p) => ({ ...p, duration: e.target.value }))} style={{ width: 70 }} />
          </label>
          <label style={{ display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}>
            <input type="checkbox" checked={editing.loop} onChange={(e) => setEditing((p) => ({ ...p, loop: e.target.checked }))} />
            <Label style={{ marginBottom: 0 }}>Loop</Label>
          </label>
          <Btn variant="primary" onClick={saveProps}>Save</Btn>
        </div>
      )}

      {/* Ruler + event rows */}
      <div style={{ flex: 1, overflow: 'auto', position: 'relative' }}>
        <div style={{ minWidth: totalWidth, position: 'relative' }}>
          {/* Ruler */}
          <TimelineRuler duration={timeline.duration} pxPerMs={pxPerMs} labelWidth={LABEL_WIDTH} onJump={jumpToClick} />

          {/* Playhead */}
          <div style={{
            position: 'absolute',
            top: RULER_HEIGHT,
            left: LABEL_WIDTH + position * pxPerMs,
            width: 2,
            bottom: 0,
            background: T.accent,
            pointerEvents: 'none',
            zIndex: 10,
          }} />

          {/* Fixture rows */}
          {fixtureIds.map((fixtureId) => {
            const fixture = fixtures[fixtureId];
            const events = timeline.events.filter((e) => e.fixtureId === fixtureId);
            return (
              <div key={fixtureId} style={{ display: 'flex', height: ROW_HEIGHT, borderBottom: `1px solid ${T.border}` }}>
                <div style={{
                  width: LABEL_WIDTH,
                  flexShrink: 0,
                  display: 'flex',
                  alignItems: 'center',
                  padding: '0 8px',
                  background: T.surface,
                  borderRight: `1px solid ${T.border}`,
                  fontSize: 13,
                  color: T.text,
                  overflow: 'hidden',
                  whiteSpace: 'nowrap',
                  textOverflow: 'ellipsis',
                }}>
                  {fixture?.name ?? fixtureId}
                </div>
                <div
                  style={{ position: 'relative', flex: 1 }}
                  onClick={(e) => {
                    if (e.target === e.currentTarget) jumpToClick(e, e.currentTarget);
                  }}
                >
                  {events.map((ev) => (
                    <EventBlock
                      key={ev.id}
                      event={ev}
                      pxPerMs={pxPerMs}
                      duration={timeline.duration}
                      onCommit={(changes) => commitEvent(ev.id, changes)}
                      onDelete={() => deleteEvent(ev.id)}
                    />
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Add event form */}
      <div style={{
        borderTop: `1px solid ${T.border}`,
        padding: '8px 12px',
        flexShrink: 0,
        display: 'flex',
        alignItems: 'center',
        gap: 8,
        flexWrap: 'wrap',
      }}>
        <Label style={{ marginBottom: 0 }}>Add event</Label>
        <Select value={newEventFixtureId} onChange={(e) => setNewEventFixtureId(e.target.value)}>
          {Object.values(fixtures).map((f) => (
            <option key={f.id} value={f.id}>{f.name}</option>
          ))}
        </Select>
        <Input placeholder="param" value={newEventParam} onChange={(e) => setNewEventParam(e.target.value)} style={{ width: 70 }} />
        <label style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
          <Label style={{ marginBottom: 0 }}>t (s)</Label>
          <Input type="number" min={0} step={0.1} value={newEventTime} onChange={(e) => setNewEventTime(e.target.value)} style={{ width: 60 }} />
        </label>
        <label style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
          <Label style={{ marginBottom: 0 }}>Val</Label>
          <Input type="number" min={0} max={255} value={newEventValue} onChange={(e) => setNewEventValue(e.target.value)} style={{ width: 50 }} />
        </label>
        <label style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
          <Label style={{ marginBottom: 0 }}>Fade (ms)</Label>
          <Input type="number" min={0} step={100} value={newEventFadeIn} onChange={(e) => setNewEventFadeIn(e.target.value)} style={{ width: 70 }} />
        </label>
        <Btn variant="primary" onClick={addEvent}>+ Add</Btn>
      </div>
    </div>
  );
}

// ── Ruler ─────────────────────────────────────────────────────────────────────

function TimelineRuler({ duration, pxPerMs, labelWidth, onJump }: {
  duration: number;
  pxPerMs: number;
  labelWidth: number;
  onJump?: (e: React.MouseEvent<HTMLElement>, el: HTMLElement) => void;
}) {
  const step = pxPerMs > 0.2 ? 1000 : pxPerMs > 0.05 ? 5000 : 10000;
  const marks: number[] = [];
  for (let ms = 0; ms <= duration; ms += step) marks.push(ms);

  return (
    <div style={{
      height: RULER_HEIGHT,
      background: T.surface,
      borderBottom: `1px solid ${T.border}`,
      display: 'flex',
      position: 'relative',
    }}>
      <div style={{ width: labelWidth, flexShrink: 0, borderRight: `1px solid ${T.border}` }} />
      <div
        style={{ flex: 1, position: 'relative', cursor: onJump ? 'pointer' : 'default' }}
        onClick={onJump ? (e) => onJump(e, e.currentTarget) : undefined}
        title="Click to move the playhead"
      >
        {marks.map((ms) => (
          <div
            key={ms}
            style={{
              position: 'absolute',
              left: ms * pxPerMs,
              top: 0,
              height: '100%',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'flex-start',
            }}
          >
            <span style={{ fontSize: 13, color: T.muted, marginLeft: 2, paddingTop: 3 }}>
              {ms / 1000}s
            </span>
            <div style={{ width: 1, height: 6, background: T.muted, marginTop: 'auto' }} />
          </div>
        ))}
      </div>
    </div>
  );
}

// ── Event block ────────────────────────────────────────────────────────────────

/** Snap a ms value to the 100ms editing grid */
const snapMs = (v: number) => Math.round(v / 100) * 100;

interface EventBlockProps {
  event: TimelineEvent;
  pxPerMs: number;
  /** Timeline duration (ms) — clamps drags */
  duration: number;
  onCommit: (changes: { time?: number; fadeIn?: number }) => void;
  onDelete: () => void;
}

function EventBlock({ event, pxPerMs, duration, onCommit, onDelete }: EventBlockProps) {
  // Drag body = move (time); drag right-edge handle = stretch (fadeIn).
  // `preview` holds the local position during the drag AND until the server's
  // timelinesUpdate confirms it — otherwise the block snaps back for a frame.
  const drag = useRef<{ mode: 'move' | 'stretch'; startX: number; startTime: number; startFade: number; moved: boolean } | null>(null);
  const [preview, setPreview] = useState<{ time: number; fadeIn: number } | null>(null);

  useEffect(() => {
    if (preview && event.time === preview.time && event.fadeIn === preview.fadeIn) {
      setPreview(null);
    }
  }, [event.time, event.fadeIn, preview]);

  const beginDrag = (e: React.PointerEvent, mode: 'move' | 'stretch') => {
    e.stopPropagation();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    drag.current = { mode, startX: e.clientX, startTime: event.time, startFade: event.fadeIn, moved: false };
  };

  const handleMove = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const dx = e.clientX - d.startX;
    if (!d.moved && Math.abs(dx) < 3) return; // plain clicks don't commit
    d.moved = true;
    const deltaMs = dx / pxPerMs;
    if (d.mode === 'move') {
      setPreview({ time: Math.max(0, Math.min(duration, d.startTime + deltaMs)), fadeIn: d.startFade });
    } else {
      setPreview({ time: d.startTime, fadeIn: Math.max(0, d.startFade + deltaMs) });
    }
  };

  const handleUp = (e: React.PointerEvent) => {
    const d = drag.current;
    drag.current = null;
    if (!d) return;
    if (!d.moved) { setPreview(null); return; }
    const deltaMs = (e.clientX - d.startX) / pxPerMs;
    if (d.mode === 'move') {
      const time = snapMs(Math.max(0, Math.min(duration, d.startTime + deltaMs)));
      if (time !== event.time) {
        setPreview({ time, fadeIn: d.startFade });
        onCommit({ time });
      } else {
        setPreview(null);
      }
    } else {
      const fadeIn = snapMs(Math.max(0, d.startFade + deltaMs));
      if (fadeIn !== event.fadeIn) {
        setPreview({ time: d.startTime, fadeIn });
        onCommit({ fadeIn });
      } else {
        setPreview(null);
      }
    }
  };

  const shownTime = preview?.time ?? event.time;
  const shownFade = preview?.fadeIn ?? event.fadeIn;
  const left = shownTime * pxPerMs;
  const width = Math.max(shownFade * pxPerMs, 6);
  const brightness = Math.round((event.value / 255) * 100);

  return (
    <div
      onPointerDown={(e) => beginDrag(e, 'move')}
      onPointerMove={handleMove}
      onPointerUp={handleUp}
      style={{
        position: 'absolute',
        top: 3,
        left,
        width,
        height: ROW_HEIGHT - 6,
        background: `hsl(210, 60%, ${20 + brightness * 0.3}%)`,
        border: `1px solid ${T.select}`,
        borderRadius: 3,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        padding: '0 4px',
        overflow: 'visible',
        cursor: 'grab',
        userSelect: 'none',
        touchAction: 'none',
      }}
      title={`${event.param}=${event.value} @${snapMs(shownTime)}ms fade${snapMs(shownFade)}ms — drag to move, drag right edge to stretch`}
    >
      <span style={{ fontSize: 13, color: T.text, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', pointerEvents: 'none' }}>
        {event.param}:{event.value}
      </span>
      <button
        onPointerDown={(e) => e.stopPropagation()}
        onClick={onDelete}
        style={{ background: 'none', border: 'none', color: T.danger, cursor: 'pointer', fontSize: 13, padding: 0, lineHeight: 1, flexShrink: 0 }}
      >
        ×
      </button>
      {/* Stretch handle — overlaps the right edge so tiny fades stay grabbable */}
      <div
        onPointerDown={(e) => beginDrag(e, 'stretch')}
        onPointerMove={handleMove}
        onPointerUp={handleUp}
        style={{
          position: 'absolute',
          right: -4,
          top: 0,
          width: 8,
          height: '100%',
          cursor: 'ew-resize',
          touchAction: 'none',
        }}
      />
    </div>
  );
}

// (local style constants removed — using ui.tsx primitives)

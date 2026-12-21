/**
 * StageView.tsx — Konva canvas stage for fixture placement.
 *
 * View transform (client-local, never persisted):
 *   - starts fitted to the rig, and re-fits on resize until the user moves it
 *   - wheel or two-finger pinch: zoom toward the pointer (clamped 0.3–3×)
 *   - drag empty space: pan (fixture drags win — nearest draggable ancestor)
 *   - double-click/double-tap empty space (or the Fit button): fit the rig
 *
 * Optional stage-plot background image renders behind fixtures in world
 * coordinates, so it pans/zooms with them. Clicking the background deselects.
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Stage, Layer, Rect, Image as KonvaImage } from 'react-konva';
import type { KonvaEventObject } from 'konva/lib/Node';
import { useShowStore } from '../store/useShowStore.js';
import FixtureCircle, { LightPool } from './FixtureCircle.js';
import { T } from '../theme.js';
import { Btn } from '../ui.js';
import type { useWebSocket } from '../ws/useWebSocket.js';
import { useCoarsePointer } from '../useViewport.js';

interface Props {
  ws: ReturnType<typeof useWebSocket>;
  /** When set (phones/tablets), shows a Fixtures button that calls it */
  onShowFixtures?: () => void;
}

/** World-space margin around fixtures when fitting: ring radius + label. */
const FIT_PAD = 56;
const FIT_MAX_SCALE = 1.5;

/** View that shows every fixture, centred, inside a w×h viewport. */
export function fitView(points: { x: number; y: number }[], w: number, h: number) {
  if (points.length === 0 || w <= 0 || h <= 0) return { scale: 1, x: 0, y: 0 };
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const p of points) {
    minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x);
    minY = Math.min(minY, p.y); maxY = Math.max(maxY, p.y);
  }
  minX -= FIT_PAD; maxX += FIT_PAD; minY -= FIT_PAD; maxY += FIT_PAD + 16; // label below ring
  const scale = Math.max(MIN_SCALE, Math.min(FIT_MAX_SCALE, w / (maxX - minX), h / (maxY - minY)));
  return {
    scale,
    x: w / 2 - ((minX + maxX) / 2) * scale,
    y: h / 2 - ((minY + maxY) / 2) * scale,
  };
}

const MIN_SCALE = 0.3;
const MAX_SCALE = 3;
const ZOOM_FACTOR = 1.08;

export default function StageView({ ws, onShowFixtures }: Props) {
  const containerRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const [size, setSize] = useState({ width: 800, height: 600 });
  const [dropActive, setDropActive] = useState(false);
  const [view, setView] = useState({ scale: 1, x: 0, y: 0 });

  const fixtures = useShowStore((s) => s.fixtures);
  const fixtureIds = useMemo(() => Object.keys(fixtures), [fixtures]);
  const setSelected = useShowStore((s) => s.setSelectedFixture);
  const stageBackground = useShowStore((s) => s.stageBackground);
  const addToast = useShowStore((s) => s.addToast);
  const selectedCount = useShowStore((s) => s.selectedFixtureIds.length);
  const coarse = useCoarsePointer();

  // Auto-fit until the user zooms or pans by hand
  const autoFit = useRef(true);
  const positionCount = useShowStore((s) => Object.keys(s.fixturePositions).length);
  const fit = useCallback(() => {
    const pts = Object.values(useShowStore.getState().fixturePositions);
    setView(fitView(pts, size.width, size.height));
  }, [size.width, size.height]);
  useEffect(() => {
    if (autoFit.current) fit();
  }, [fit, positionCount]);

  // Load the background image element when the URL changes
  const [bgImage, setBgImage] = useState<HTMLImageElement | null>(null);
  useEffect(() => {
    if (!stageBackground?.url) {
      setBgImage(null);
      return;
    }
    const img = new window.Image();
    img.onload = () => setBgImage(img);
    img.onerror = () => setBgImage(null);
    img.src = stageBackground.url;
  }, [stageBackground?.url]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const observe = () => setSize({ width: el.clientWidth, height: el.clientHeight });
    observe();
    const ro = new ResizeObserver(observe);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const handleStageClick = useCallback(
    (e: KonvaEventObject<MouseEvent | TouchEvent>) => {
      if (e.target === e.target.getStage() || e.target.name() === 'bg') {
        setSelected(null);
      }
    },
    [setSelected]
  );

  // Wheel zoom toward the pointer — keeps the world point under the cursor fixed
  const handleWheel = useCallback((e: KonvaEventObject<WheelEvent>) => {
    e.evt.preventDefault();
    const stage = e.target.getStage();
    if (!stage) return;
    autoFit.current = false;
    const pointer = stage.getPointerPosition();
    if (!pointer) return;
    setView((v) => {
      const next = Math.max(MIN_SCALE, Math.min(MAX_SCALE, v.scale * (e.evt.deltaY < 0 ? ZOOM_FACTOR : 1 / ZOOM_FACTOR)));
      const world = { x: (pointer.x - v.x) / v.scale, y: (pointer.y - v.y) / v.scale };
      return { scale: next, x: pointer.x - world.x * next, y: pointer.y - world.y * next };
    });
  }, []);

  // Sync pan state after a stage drag. Fixture drags bubble their dragend up
  // here too — the target guard is load-bearing (without it fixture drags
  // corrupt the pan offset).
  const handleStageDragEnd = useCallback((e: KonvaEventObject<DragEvent>) => {
    const stage = e.target.getStage();
    if (!stage || e.target !== stage) return;
    autoFit.current = false;
    setView((v) => ({ ...v, x: stage.x(), y: stage.y() }));
  }, []);

  const resetView = useCallback(() => {
    autoFit.current = true;
    fit();
  }, [fit]);

  // Two-finger pinch: zoom about the midpoint, and pan with it
  const pinch = useRef<{ dist: number; cx: number; cy: number } | null>(null);
  const handleTouchMove = useCallback((e: KonvaEventObject<TouchEvent>) => {
    const t = e.evt.touches;
    if (t.length !== 2) return;
    e.evt.preventDefault();
    const stage = e.target.getStage();
    if (!stage) return;
    if (stage.isDragging()) stage.stopDrag();
    const rect = stage.container().getBoundingClientRect();
    const ax = t[0].clientX - rect.left, ay = t[0].clientY - rect.top;
    const bx = t[1].clientX - rect.left, by = t[1].clientY - rect.top;
    const cur = { dist: Math.hypot(bx - ax, by - ay), cx: (ax + bx) / 2, cy: (ay + by) / 2 };
    const prev = pinch.current;
    pinch.current = cur;
    if (!prev || prev.dist === 0) return;
    autoFit.current = false;
    setView((v) => {
      const scale = Math.max(MIN_SCALE, Math.min(MAX_SCALE, v.scale * (cur.dist / prev.dist)));
      const wx = (prev.cx - v.x) / v.scale, wy = (prev.cy - v.y) / v.scale;
      return { scale, x: cur.cx - wx * scale, y: cur.cy - wy * scale };
    });
  }, []);
  const handleTouchEnd = useCallback(() => { pinch.current = null; }, []);

  const handleStageDblClick = useCallback((e: KonvaEventObject<MouseEvent>) => {
    if (e.target === e.target.getStage() || e.target.name() === 'bg') resetView();
  }, [resetView]);

  const handleDragOver = useCallback((e: React.DragEvent<HTMLDivElement>) => {
    if (e.dataTransfer.types.includes('lites/fixture-id')) {
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      setDropActive(true);
    }
  }, []);

  const handleDragLeave = useCallback(() => setDropActive(false), []);

  const handleDrop = useCallback(
    (e: React.DragEvent<HTMLDivElement>) => {
      e.preventDefault();
      setDropActive(false);
      const fixtureId = e.dataTransfer.getData('lites/fixture-id');
      if (!fixtureId || !containerRef.current) return;
      const rect = containerRef.current.getBoundingClientRect();
      // Inverse view transform: screen px → world coordinates
      const x = Math.round((e.clientX - rect.left - view.x) / view.scale);
      const y = Math.round((e.clientY - rect.top - view.y) / view.scale);
      ws.send({ type: 'moveFixture', fixtureId, x, y });
      useShowStore.getState().optimisticMoveFixture(fixtureId, x, y);
      useShowStore.getState().setSelectedFixture(fixtureId);
    },
    [ws, view]
  );

  // ── Background upload / opacity / clear ────────────────────────────────────

  const uploadBackground = useCallback(async (file: File) => {
    try {
      const token = localStorage.getItem('lites_token') ?? '';
      const res = await fetch('/api/stage-background', {
        method: 'POST',
        headers: {
          'Content-Type': file.type,
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: file,
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({ error: 'Upload failed' })) as { error?: string };
        addToast('error', err.error ?? 'Background upload failed');
        return;
      }
      const { url } = await res.json() as { url: string };
      ws.send({ type: 'setStageBackground', background: { url, opacity: stageBackground?.opacity ?? 0.5 } });
    } catch {
      addToast('error', "Couldn't upload the image. Check that the lites server is running.");
    }
  }, [ws, stageBackground?.opacity, addToast]);

  const setBgOpacity = useCallback((opacity: number) => {
    if (!stageBackground) return;
    ws.send({ type: 'setStageBackground', background: { ...stageBackground, opacity } });
  }, [ws, stageBackground]);

  // World-coordinate rect that covers the visible viewport (for deselect clicks)
  const bgRect = {
    x: -view.x / view.scale,
    y: -view.y / view.scale,
    width: size.width / view.scale,
    height: size.height / view.scale,
  };

  // Canvas text doesn't pick up a web font by itself: redraw once it has loaded
  const [fontReady, setFontReady] = useState(false);
  useEffect(() => { void document.fonts.load(`500 13px ${T.font}`).then(() => setFontReady(true)); }, []);

  return (
    <div
      ref={containerRef}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      style={{
        flex: 1,
        overflow: 'hidden',
        background: T.stage,
        outline: dropActive ? `2px dashed ${T.select}` : 'none',
        outlineOffset: -2,
        position: 'relative',
      }}
    >
      <Stage
        width={size.width}
        height={size.height}
        scaleX={view.scale}
        scaleY={view.scale}
        x={view.x}
        y={view.y}
        draggable
        dragDistance={3}
        onWheel={handleWheel}
        onDragEnd={handleStageDragEnd}
        onClick={handleStageClick}
        onTap={handleStageClick}
        onDblClick={handleStageDblClick}
        onDblTap={handleStageDblClick as never}
        onTouchMove={handleTouchMove}
        onTouchEnd={handleTouchEnd}
      >
        <Layer>
          {/* Full bg — catches deselect clicks; sized to the visible viewport */}
          <Rect
            name="bg"
            x={bgRect.x} y={bgRect.y}
            width={bgRect.width}
            height={bgRect.height}
            fill={T.stage}
          />

          {/* Stage-plot underlay (world coords — pans/zooms with fixtures) */}
          {bgImage && stageBackground && (
            <KonvaImage
              image={bgImage}
              x={0} y={0}
              opacity={stageBackground.opacity}
              listening={false}
            />
          )}

        </Layer>
        <Layer listening={false}>
          {fixtureIds.map((id) => <LightPool key={id} fixtureId={id} />)}
        </Layer>
        <Layer>
          {fixtureIds.map((id) => (
            <FixtureCircle key={fontReady ? id : `${id}-fallback`} fixtureId={id} zoom={view.scale} ws={ws} />
          ))}
        </Layer>
      </Stage>

      {onShowFixtures && (
        <Btn
          onClick={onShowFixtures}
          style={{
            position: 'absolute', top: 8, left: 8,
            background: T.surface, boxShadow: T.shadow.sm,
            color: T.text, borderColor: selectedCount ? T.select : T.border2,
          }}
        >
          Fixtures{selectedCount ? ` (${selectedCount})` : ''}
        </Btn>
      )}

      {/* View + background controls overlay */}
      <div
        style={{
          position: 'absolute',
          top: 8,
          right: 8,
          display: 'flex',
          alignItems: 'center',
          gap: 6,
          background: T.surface,
          border: `1px solid ${T.border}`,
          borderRadius: T.radiusSm,
          padding: coarse ? 4 : '4px 8px',
          boxShadow: T.shadow.sm,
        }}
      >
        <span style={{ fontFamily: T.font, fontSize: 12, color: T.muted, minWidth: 34, textAlign: 'right' }}>
          {Math.round(view.scale * 100)}%
        </span>
        <Btn size="sm" variant="ghost" onClick={resetView} title="Fit all fixtures (or double-click the stage)">Fit</Btn>
        <Btn size="sm" variant="ghost" onClick={() => fileRef.current?.click()} title="Upload a stage-plot background image">Image</Btn>
        {stageBackground && (
          <>
            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={stageBackground.opacity}
              onChange={(e) => setBgOpacity(Number(e.target.value))}
              title="Background opacity"
              style={{ width: 60, accentColor: T.select }}
            />
            <Btn
              size="sm"
              variant="ghost"
              onClick={() => ws.send({ type: 'setStageBackground', background: null })}
              title="Remove background image"
              style={{ color: T.danger }}
            >
              ×
            </Btn>
          </>
        )}
        <input
          ref={fileRef}
          type="file"
          accept="image/png,image/jpeg,image/webp"
          style={{ display: 'none' }}
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) void uploadBackground(file);
            e.target.value = '';
          }}
        />
      </div>
    </div>
  );
}

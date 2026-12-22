/**
 * StageView.tsx — Konva canvas stage for fixture placement.
 *
 * View transform (client-local, never persisted):
 *   - starts fitted to the rig, and re-fits on resize until the user moves it
 *   - wheel or two-finger pinch: zoom toward the pointer (clamped 0.3–3×)
 *   - drag empty space: pan (fixture drags win — nearest draggable ancestor)
 *   - double-click/double-tap empty space (or the fit button): fit the rig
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
import * as Popover from '@radix-ui/react-popover';
import { Image as ImageIcon, Maximize } from 'lucide-react';
import Slider from './Slider.js';
import css from './live.module.css';
import overlay from './overlay.module.css';
import type { useWebSocket } from '../ws/useWebSocket.js';

interface Props {
  ws: ReturnType<typeof useWebSocket>;
  /** Edges covered by floating controls; the fitted rig stays clear of them */
  insets?: { top: number; right: number };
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
  minX -= FIT_PAD; maxX += FIT_PAD; minY -= FIT_PAD; maxY += FIT_PAD + 16; // label below lens
  const scale = Math.max(MIN_FIT_SCALE, Math.min(FIT_MAX_SCALE, w / (maxX - minX), h / (maxY - minY)));
  return {
    scale,
    x: w / 2 - ((minX + maxX) / 2) * scale,
    y: h / 2 - ((minY + maxY) / 2) * scale,
  };
}

const MIN_SCALE = 0.3;
/** A docked inspector on a small phone leaves very little stage */
const MIN_FIT_SCALE = 0.15;
const MAX_SCALE = 3;
const ZOOM_FACTOR = 1.08;

export default function StageView({ ws, insets }: Props) {
  const top = insets?.top ?? 0, right = insets?.right ?? 0;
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

  // Auto-fit until the user zooms or pans by hand
  const autoFit = useRef(true);
  const positionCount = useShowStore((s) => Object.keys(s.fixturePositions).length);
  const fit = useCallback(() => {
    const pts = Object.values(useShowStore.getState().fixturePositions);
    const v = fitView(pts, size.width - right, size.height - top - 14); // names are drawn in px, below the lens
    return { ...v, y: v.y + top };
  }, [size.width, size.height, top, right]);

  // Glide when controls open or close, so the lights don't jump under your finger
  const glide = useRef(0);
  const shownInsets = useRef(`${top},${right}`);
  const viewRef = useRef(view);
  viewRef.current = view;
  const moveTo = useCallback((to: typeof view, animate: boolean) => {
    cancelAnimationFrame(glide.current);
    if (!animate || window.matchMedia('(prefers-reduced-motion: reduce)').matches) { setView(to); return; }
    const from = viewRef.current, start = performance.now();
    const step = (now: number) => {
      const t = Math.min(1, Math.max(0, (now - start) / 220)), k = 1 - Math.pow(1 - t, 4);
      const mix = (a: number, b: number) => a + (b - a) * k;
      setView({ scale: mix(from.scale, to.scale), x: mix(from.x, to.x), y: mix(from.y, to.y) });
      if (t < 1) glide.current = requestAnimationFrame(step);
    };
    glide.current = requestAnimationFrame(step);
  }, []);
  useEffect(() => () => cancelAnimationFrame(glide.current), []);

  useEffect(() => {
    const key = `${top},${right}`;
    if (autoFit.current) moveTo(fit(), shownInsets.current !== key);
    shownInsets.current = key;
  }, [fit, moveTo, positionCount, top, right]);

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
    cancelAnimationFrame(glide.current);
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
    cancelAnimationFrame(glide.current);
    setView((v) => ({ ...v, x: stage.x(), y: stage.y() }));
  }, []);

  const resetView = useCallback(() => {
    autoFit.current = true;
    moveTo(fit(), true);
  }, [fit, moveTo]);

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
    cancelAnimationFrame(glide.current);
    setView((v) => {
      const scale = Math.max(MIN_FIT_SCALE, Math.min(MAX_SCALE, v.scale * (cur.dist / prev.dist)));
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
  useEffect(() => { void document.fonts.load(`600 15px ${T.font}`).then(() => setFontReady(true)); }, []);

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

      <div className={css.stageTools}>
        <button className={css.tool} onClick={resetView} aria-label="Fit all lights on screen" title="Fit all lights on screen">
          <Maximize size={20} aria-hidden />
        </button>
        <Popover.Root>
          <Popover.Trigger className={css.tool} aria-label="Stage picture" title="Stage picture"><ImageIcon size={20} aria-hidden /></Popover.Trigger>
          <Popover.Portal>
            <Popover.Content className={overlay.popover} side="top" align="start" sideOffset={10} collisionPadding={12}>
              <strong style={{ fontSize: 17 }}>Stage picture</strong>
              {stageBackground ? (
                <Slider label="Opacity" value={Math.round(stageBackground.opacity * 100)} max={100} display={`${Math.round(stageBackground.opacity * 100)}%`} onChange={(v) => setBgOpacity(v / 100)} />
              ) : <span style={{ fontSize: 15, color: T.muted, lineHeight: 1.45 }}>Put a photo or plan of your stage behind the lights.</span>}
              <button className={`${overlay.btn} ${stageBackground ? '' : overlay.confirm}`} onClick={() => fileRef.current?.click()}>
                {stageBackground ? 'Replace picture' : 'Choose a picture'}
              </button>
              {stageBackground && (
                <button className={`${overlay.btn} ${overlay.danger}`} onClick={() => ws.send({ type: 'setStageBackground', background: null })}>Remove picture</button>
              )}
            </Popover.Content>
          </Popover.Portal>
        </Popover.Root>
        <input
          ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp" hidden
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

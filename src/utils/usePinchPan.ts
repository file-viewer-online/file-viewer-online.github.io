import { useCallback, useRef } from 'react';
import type React from 'react';

export interface PinchPanPoint {
  x: number;
  y: number;
}

export interface UsePinchPanOptions {
  /** Current scale value */
  scale: number;
  /** Current pan offset (px) */
  pan: PinchPanPoint;
  minScale?: number;
  maxScale?: number;
  /** Whether single-finger drag should pan (e.g. true when zoomed in or on infinite canvas) */
  canSingleFingerPan: boolean;
  /** Temporarily disable gestures (e.g. eyedropper active) */
  disabled?: boolean;
  /** Optional filter to ignore pointerdown on interactive children (e.g. nodes/buttons) */
  shouldIgnoreTarget?: (target: EventTarget | null) => boolean;
  /** Transform origin of the scaled element ('center' for images/CSS, 'top-left' for SVG g transform) */
  origin?: 'center' | 'top-left';
  /** Called whenever scale and/or pan changes during pinch or drag */
  onChange: (nextScale: number, nextPan: PinchPanPoint, fromPinch: boolean) => void;
  /** Called on double-tap (touch) or double-click if desired */
  onDoubleTap?: (clientX: number, clientY: number, rect: DOMRect) => void;
  /** Called when panning starts/ends (for cursor feedback) */
  onPanningChange?: (isPanning: boolean) => void;
}

interface ActivePointer {
  x: number;
  y: number;
  type: string;
}

interface PinchSnapshot {
  startDist: number;
  startMidX: number;
  startMidY: number;
  startScale: number;
  startPanX: number;
  startPanY: number;
  centerX: number;
  centerY: number;
}

interface DragSnapshot {
  pointerId: number;
  startX: number;
  startY: number;
  startPanX: number;
  startPanY: number;
  moved: boolean;
}

export function usePinchPan({
  scale,
  pan,
  minScale = 0.2,
  maxScale = 8,
  canSingleFingerPan,
  disabled = false,
  shouldIgnoreTarget,
  origin = 'center',
  onChange,
  onDoubleTap,
  onPanningChange,
}: UsePinchPanOptions) {
  const pointersRef = useRef<Map<number, ActivePointer>>(new Map());
  const pinchRef = useRef<PinchSnapshot | null>(null);
  const dragRef = useRef<DragSnapshot | null>(null);
  const lastTapRef = useRef<{ time: number; x: number; y: number } | null>(null);

  const stateRef = useRef({ scale, pan, canSingleFingerPan, disabled });
  stateRef.current = { scale, pan, canSingleFingerPan, disabled };

  const clampScale = useCallback(
    (s: number) => Math.min(maxScale, Math.max(minScale, s)),
    [minScale, maxScale]
  );

  const startPinchFromActive = useCallback((el: HTMLElement) => {
    const pts = Array.from(pointersRef.current.values());
    if (pts.length < 2) return;
    const [a, b] = pts;
    const dist = Math.hypot(b.x - a.x, b.y - a.y);
    if (dist < 4) return;
    const rect = el.getBoundingClientRect();
    const { scale: curScale, pan: curPan } = stateRef.current;
    pinchRef.current = {
      startDist: dist,
      startMidX: (a.x + b.x) / 2,
      startMidY: (a.y + b.y) / 2,
      startScale: curScale,
      startPanX: curPan.x,
      startPanY: curPan.y,
      centerX: origin === 'top-left' ? rect.left : rect.left + rect.width / 2,
      centerY: origin === 'top-left' ? rect.top : rect.top + rect.height / 2,
    };
    dragRef.current = null;
    onPanningChange?.(true);
  }, [origin, onPanningChange]);

  const onPointerDown = useCallback(
    (e: React.PointerEvent<HTMLElement>) => {
      if (stateRef.current.disabled) return;
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      if (shouldIgnoreTarget?.(e.target)) return;

      const el = e.currentTarget;
      try {
        el.setPointerCapture(e.pointerId);
      } catch {
        // Ignore if capture is unsupported
      }

      pointersRef.current.set(e.pointerId, {
        x: e.clientX,
        y: e.clientY,
        type: e.pointerType,
      });

      if (pointersRef.current.size === 2) {
        startPinchFromActive(el);
        return;
      }

      if (pointersRef.current.size === 1) {
        pinchRef.current = null;
        if (stateRef.current.canSingleFingerPan || e.pointerType === 'touch') {
          dragRef.current = {
            pointerId: e.pointerId,
            startX: e.clientX,
            startY: e.clientY,
            startPanX: stateRef.current.pan.x,
            startPanY: stateRef.current.pan.y,
            moved: false,
          };
          if (stateRef.current.canSingleFingerPan) {
            onPanningChange?.(true);
          }
        }
      }
    },
    [shouldIgnoreTarget, startPinchFromActive, onPanningChange]
  );

  const onPointerMove = useCallback(
    (e: React.PointerEvent<HTMLElement>) => {
      if (stateRef.current.disabled) return;
      const existing = pointersRef.current.get(e.pointerId);
      if (!existing) return;

      existing.x = e.clientX;
      existing.y = e.clientY;

      // Two-finger pinch-to-zoom + simultaneous two-finger pan
      if (pointersRef.current.size >= 2) {
        if (!pinchRef.current) {
          startPinchFromActive(e.currentTarget);
        }
        const snap = pinchRef.current;
        if (!snap) return;

        const pts = Array.from(pointersRef.current.values());
        const [a, b] = pts;
        const curDist = Math.hypot(b.x - a.x, b.y - a.y);
        if (curDist < 4) return;

        const curMidX = (a.x + b.x) / 2;
        const curMidY = (a.y + b.y) / 2;
        const nextScale = clampScale(snap.startScale * (curDist / snap.startDist));
        const ratio = nextScale / snap.startScale;

        // Keep the initial pinch midpoint anchored beneath the user's fingers
        const startRelX = snap.startMidX - snap.centerX;
        const startRelY = snap.startMidY - snap.centerY;
        const curRelX = curMidX - snap.centerX;
        const curRelY = curMidY - snap.centerY;

        const nextPanX = curRelX - (startRelX - snap.startPanX) * ratio;
        const nextPanY = curRelY - (startRelY - snap.startPanY) * ratio;

        onChange(Number(nextScale.toFixed(3)), { x: nextPanX, y: nextPanY }, true);
        return;
      }

      // Single-pointer drag pan
      const drag = dragRef.current;
      if (!drag || drag.pointerId !== e.pointerId) return;

      const dx = e.clientX - drag.startX;
      const dy = e.clientY - drag.startY;
      if (!drag.moved && Math.hypot(dx, dy) > 6) {
        drag.moved = true;
      }

      if (stateRef.current.canSingleFingerPan && drag.moved) {
        onChange(
          stateRef.current.scale,
          { x: drag.startPanX + dx, y: drag.startPanY + dy },
          false
        );
      }
    },
    [clampScale, onChange, startPinchFromActive]
  );

  const handlePointerEnd = useCallback(
    (e: React.PointerEvent<HTMLElement>, canceled: boolean) => {
      const wasTouch = pointersRef.current.get(e.pointerId)?.type === 'touch';
      const hadPinch = pinchRef.current !== null;
      const drag = dragRef.current;

      pointersRef.current.delete(e.pointerId);

      if (pointersRef.current.size < 2) {
        pinchRef.current = null;
      }

      // Transition smoothly back to single-finger drag if one finger remains after a pinch
      if (pointersRef.current.size === 1) {
        const [remId, remPt] = Array.from(pointersRef.current.entries())[0];
        dragRef.current = {
          pointerId: remId,
          startX: remPt.x,
          startY: remPt.y,
          startPanX: stateRef.current.pan.x,
          startPanY: stateRef.current.pan.y,
          moved: true,
        };
        return;
      }

      dragRef.current = null;
      onPanningChange?.(false);

      // Detect touch double-tap (short tap without dragging or pinching)
      if (!canceled && wasTouch && !hadPinch && drag && !drag.moved && onDoubleTap) {
        const now = performance.now();
        const prev = lastTapRef.current;
        if (prev && now - prev.time < 320 && Math.hypot(e.clientX - prev.x, e.clientY - prev.y) < 36) {
          lastTapRef.current = null;
          onDoubleTap(e.clientX, e.clientY, e.currentTarget.getBoundingClientRect());
        } else {
          lastTapRef.current = { time: now, x: e.clientX, y: e.clientY };
        }
      }
    },
    [onDoubleTap, onPanningChange]
  );

  const onPointerUp = useCallback(
    (e: React.PointerEvent<HTMLElement>) => handlePointerEnd(e, false),
    [handlePointerEnd]
  );

  const onPointerCancel = useCallback(
    (e: React.PointerEvent<HTMLElement>) => handlePointerEnd(e, true),
    [handlePointerEnd]
  );

  return {
    onPointerDown,
    onPointerMove,
    onPointerUp,
    onPointerCancel,
  };
}

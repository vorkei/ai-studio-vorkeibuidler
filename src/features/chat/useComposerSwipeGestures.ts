import { useCallback, useRef, useState, type TouchEvent } from 'react';

export interface ComposerSwipeGestureOptions {
  onSwipeUp: () => void;
  onSwipeDown: () => void;
  thresholdPx?: number;
  velocityThreshold?: number;
}

/**
 * Lightweight touch gesture hook attached to the composer handle / top edge:
 * - Swipe up (deltaY < -32 or fast upward flick) -> focus input
 * - Swipe down (deltaY > 32 or fast downward flick) -> blur & dismiss keyboard
 * Does NOT intercept normal textarea text selection or message list scrolling.
 */
export function useComposerSwipeGestures({
  onSwipeUp,
  onSwipeDown,
  thresholdPx = 32,
  velocityThreshold = 0.36,
}: ComposerSwipeGestureOptions) {
  const startYRef = useRef<number | null>(null);
  const startTimeRef = useRef<number>(0);
  const [dragOffsetY, setDragOffsetY] = useState(0);
  const [isDragging, setIsDragging] = useState(false);

  const onTouchStart = useCallback((e: TouchEvent<HTMLElement>) => {
    const touch = e.touches[0];
    if (!touch) return;
    startYRef.current = touch.clientY;
    startTimeRef.current = performance.now();
    setIsDragging(true);
  }, []);

  const onTouchMove = useCallback((e: TouchEvent<HTMLElement>) => {
    if (startYRef.current === null) return;
    const touch = e.touches[0];
    if (!touch) return;
    const deltaY = touch.clientY - startYRef.current;
    // Clamp subtle rubber-band visual feedback strictly to [-14, +14]px.
    const clamped = Math.max(-14, Math.min(14, deltaY * 0.35));
    setDragOffsetY(clamped);
  }, []);

  const finishGesture = useCallback(
    (endY: number | null) => {
      const startY = startYRef.current;
      startYRef.current = null;
      setIsDragging(false);
      setDragOffsetY(0);

      if (startY === null || endY === null) return;
      const deltaY = endY - startY;
      const elapsed = Math.max(16, performance.now() - startTimeRef.current);
      const velocityY = deltaY / elapsed; // px per ms (negative = up, positive = down)

      if (deltaY < -thresholdPx || (velocityY < -velocityThreshold && deltaY < -12)) {
        onSwipeUp();
      } else if (deltaY > thresholdPx || (velocityY > velocityThreshold && deltaY > 12)) {
        onSwipeDown();
      }
    },
    [onSwipeUp, onSwipeDown, thresholdPx, velocityThreshold],
  );

  const onTouchEnd = useCallback(
    (e: TouchEvent<HTMLElement>) => {
      const touch = e.changedTouches[0];
      finishGesture(touch ? touch.clientY : null);
    },
    [finishGesture],
  );

  const onTouchCancel = useCallback(() => {
    finishGesture(null);
  }, [finishGesture]);

  return {
    dragOffsetY,
    isDragging,
    handleTouchProps: {
      onTouchStart,
      onTouchMove,
      onTouchEnd,
      onTouchCancel,
    },
  };
}

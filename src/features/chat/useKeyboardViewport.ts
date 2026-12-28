import { useEffect, useRef, useState } from 'react';

export interface KeyboardViewportState {
  keyboardHeight: number;
  isKeyboardOpen: boolean;
  viewportHeight: number;
  keyboardOffsetTop: number;
}

const KEYBOARD_MIN_PX = 60;

/**
 * Tracks window.visualViewport for iOS Safari + Android Chrome PWAs:
 * - keyboardHeight = Math.max(0, window.innerHeight - vv.height - vv.offsetTop)
 * - Deduplicates identical rounded values so listeners never spam updates
 * - Coalesces visibilitychange resume bursts via a single rAF pass to avoid
 *   the triple scroll/layout recalculation bug on iOS resume.
 */
export function useKeyboardViewport(): KeyboardViewportState {
  const [state, setState] = useState<KeyboardViewportState>(() => {
    const vh = typeof window !== 'undefined' ? window.innerHeight : 0;
    return {
      keyboardHeight: 0,
      isKeyboardOpen: false,
      viewportHeight: vh,
      keyboardOffsetTop: 0,
    };
  });

  const lastSnapshotRef = useRef<string>('');

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const vv = window.visualViewport;
    if (!vv) return;

    let rafId = 0;
    let resumeSuppressUntil = 0;

    const commitMeasurement = () => {
      rafId = 0;
      const innerH = window.innerHeight;
      const vvHeight = Math.round(vv.height);
      const offsetTop = Math.round(vv.offsetTop);
      const rawKeyboard = Math.max(0, Math.round(innerH - vv.height - vv.offsetTop));
      const keyboardHeight = rawKeyboard > KEYBOARD_MIN_PX ? rawKeyboard : 0;

      const signature = `${keyboardHeight}:${vvHeight}:${offsetTop}`;
      if (signature === lastSnapshotRef.current) return;
      lastSnapshotRef.current = signature;

      setState({
        keyboardHeight,
        isKeyboardOpen: keyboardHeight > 0,
        viewportHeight: vvHeight,
        keyboardOffsetTop: offsetTop,
      });
    };

    const scheduleSync = () => {
      if (rafId) return;
      // Ignore noisy duplicate bursts fired immediately after returning from background on iOS.
      const now = performance.now();
      if (now < resumeSuppressUntil) {
        rafId = requestAnimationFrame(() => {
          rafId = requestAnimationFrame(commitMeasurement);
        });
        return;
      }
      rafId = requestAnimationFrame(commitMeasurement);
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState !== 'visible') return;
      // Suppress transient multi-fire events for ~180ms and settle cleanly once.
      resumeSuppressUntil = performance.now() + 180;
      if (rafId) cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(() => {
        rafId = requestAnimationFrame(commitMeasurement);
      });
    };

    commitMeasurement();
    vv.addEventListener('resize', scheduleSync);
    vv.addEventListener('scroll', scheduleSync);
    window.addEventListener('orientationchange', scheduleSync);
    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      if (rafId) cancelAnimationFrame(rafId);
      vv.removeEventListener('resize', scheduleSync);
      vv.removeEventListener('scroll', scheduleSync);
      window.removeEventListener('orientationchange', scheduleSync);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, []);

  return state;
}

import { useEffect, useState } from 'react';

const KEYBOARD_MIN_PX = 60;

/**
 * Height of the on-screen keyboard. Tracks window.visualViewport for iOS Safari + Android Chrome PWAs:
 * - keyboardHeight = Math.max(0, window.innerHeight - vv.height - vv.offsetTop)
 * - Coalesces visibilitychange resume bursts via a single rAF pass to avoid
 *   the triple scroll/layout recalculation bug on iOS resume.
 */
export function useKeyboardViewport(): number {
  const [keyboardHeight, setKeyboardHeight] = useState(0);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const vv = window.visualViewport;
    if (!vv) return;

    let rafId = 0;
    let resumeSuppressUntil = 0;

    const commitMeasurement = () => {
      rafId = 0;
      const rawKeyboard = Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop));
      setKeyboardHeight(rawKeyboard > KEYBOARD_MIN_PX ? rawKeyboard : 0);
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

  return keyboardHeight;
}

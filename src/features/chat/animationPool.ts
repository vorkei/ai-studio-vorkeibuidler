/**
 * External staggered animation pool living outside the React render cycle.
 * Caps concurrent word fade-ins to keep mobile browsers smooth while scaling
 * batch size proportionally when a fast stream builds a backlog (> 10 items).
 */

export const DEFAULT_MAX_CONCURRENT = 4;
export const STAGGER_INTERVAL_MS = 32;
export const NORMAL_BATCH_SIZE = 2;
export const BACKLOG_THRESHOLD = 10;
export const BASE_FADE_DURATION_MS = 500;
export const MIN_FADE_DURATION_MS = 140;

export interface AnimationPoolItem {
  id: string;
  onStart: (durationMs: number) => void;
  onComplete: () => void;
}

interface ActiveEntry {
  item: AnimationPoolItem;
  timerId: number;
}

export interface AnimationPoolStats {
  active: number;
  queued: number;
  maxConcurrent: number;
}

export interface AnimationPool {
  enqueue: (item: AnimationPoolItem) => () => void;
  evict: (id: string) => void;
  cancel: (id: string) => void;
  clear: () => void;
  getStats: () => AnimationPoolStats;
}

function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/**
 * Computes fade duration based on remaining queue length so fast streams
 * remain legible without trailing seconds behind the live cursor.
 */
function computeDurationMs(queueLength: number): number {
  if (queueLength <= BACKLOG_THRESHOLD) return BASE_FADE_DURATION_MS;
  return Math.max(
    MIN_FADE_DURATION_MS,
    Math.round(BASE_FADE_DURATION_MS / (1 + queueLength / 18)),
  );
}

/**
 * Computes items to launch per 32ms tick: 2 normally, proportional to queue
 * length when backlog exceeds 10 items.
 */
function computeBatchSize(queueLength: number): number {
  if (queueLength <= BACKLOG_THRESHOLD) return NORMAL_BATCH_SIZE;
  return Math.max(NORMAL_BATCH_SIZE, Math.ceil(queueLength / 4));
}

export function createAnimationPool(maxConcurrent = DEFAULT_MAX_CONCURRENT): AnimationPool {
  const queue: AnimationPoolItem[] = [];
  const active = new Map<string, ActiveEntry>();
  const queuedIds = new Set<string>();
  let tickTimer: number | null = null;

  const stopScheduler = () => {
    if (tickTimer !== null && typeof window !== 'undefined') {
      window.clearInterval(tickTimer);
      tickTimer = null;
    }
  };

  const evict = (id: string) => {
    const entry = active.get(id);
    if (entry) {
      if (typeof window !== 'undefined') window.clearTimeout(entry.timerId);
      active.delete(id);
      entry.item.onComplete();
    }
    if (queue.length === 0 && active.size === 0) {
      stopScheduler();
    }
  };

  const pump = () => {
    if (queue.length === 0) {
      if (active.size === 0) stopScheduler();
      return;
    }

    const backlog = queue.length;
    const isCatchingUp = backlog > BACKLOG_THRESHOLD;
    const allowedConcurrent = isCatchingUp
      ? Math.max(maxConcurrent, Math.ceil(backlog / 3))
      : maxConcurrent;
    const availableSlots = Math.max(0, allowedConcurrent - active.size);
    if (availableSlots === 0) return;

    const batchSize = Math.min(computeBatchSize(backlog), availableSlots, queue.length);
    const durationMs = computeDurationMs(backlog);

    for (let i = 0; i < batchSize; i++) {
      const next = queue.shift();
      if (!next) break;
      queuedIds.delete(next.id);

      if (prefersReducedMotion()) {
        next.onStart(0);
        next.onComplete();
        continue;
      }

      next.onStart(durationMs);
      const timerId = window.setTimeout(() => {
        evict(next.id);
      }, durationMs);

      active.set(next.id, { item: next, timerId });
    }

    if (queue.length === 0 && active.size === 0) {
      stopScheduler();
    }
  };

  const ensureScheduler = () => {
    if (tickTimer !== null || typeof window === 'undefined') return;
    tickTimer = window.setInterval(pump, STAGGER_INTERVAL_MS);
  };

  const cancel = (id: string) => {
    if (queuedIds.has(id)) {
      const idx = queue.findIndex(entry => entry.id === id);
      if (idx >= 0) queue.splice(idx, 1);
      queuedIds.delete(id);
    }
    const activeEntry = active.get(id);
    if (activeEntry) {
      if (typeof window !== 'undefined') window.clearTimeout(activeEntry.timerId);
      active.delete(id);
    }
    if (queue.length === 0 && active.size === 0) {
      stopScheduler();
    }
  };

  const enqueue = (item: AnimationPoolItem): (() => void) => {
    if (typeof window === 'undefined' || prefersReducedMotion()) {
      item.onStart(0);
      item.onComplete();
      return () => {};
    }

    if (active.has(item.id) || queuedIds.has(item.id)) {
      return () => cancel(item.id);
    }

    queue.push(item);
    queuedIds.add(item.id);
    // Always let the 32ms staggered scheduler launch batches (so mounted spans paint at opacity: 0 first
    // and arrive in crisp batches of 2 rather than snapping 4 words simultaneously).
    ensureScheduler();

    return () => cancel(item.id);
  };

  const clear = () => {
    stopScheduler();
    queue.length = 0;
    queuedIds.clear();
    for (const entry of active.values()) {
      if (typeof window !== 'undefined') window.clearTimeout(entry.timerId);
    }
    active.clear();
  };

  const getStats = (): AnimationPoolStats => ({
    active: active.size,
    queued: queue.length,
    maxConcurrent,
  });

  return { enqueue, evict, cancel, clear, getStats };
}

/** Shared singleton pool used by streaming messages across the app. */
export const globalStreamAnimationPool = createAnimationPool(DEFAULT_MAX_CONCURRENT);

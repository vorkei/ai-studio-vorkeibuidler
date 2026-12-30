import { useEffect, useSyncExternalStore } from 'react';
import { errorKind } from '../../shared/errorKind';

/**
 * New versions of the app. The service worker of a new version waits until the person presses the
 * button in this tab. Nothing here reloads a tab that did not ask for it, also when another tab did.
 */
const CHECK_EVERY_MS = 60 * 60 * 1000;

let ready = false;
let waiting: ServiceWorker | null = null;
let unfinished = 0;
const listeners = new Set<() => void>();

function change(update: () => void): void {
  update();
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

const offer = (worker: ServiceWorker | null) =>
  change(() => {
    waiting = worker;
    ready = true;
  });

export const useUpdateReady = () => useSyncExternalStore(subscribe, () => ready);
/** Something in this tab would be lost by a reload. */
export const useUnfinishedWork = () => useSyncExternalStore(subscribe, () => unfinished > 0);

/** Holds the update while a component keeps something that is saved nowhere, such as an attachment. */
export function useHoldUpdate(active: boolean): void {
  useEffect(() => {
    if (!active) return;
    change(() => (unfinished += 1));
    return () => change(() => (unfinished -= 1));
  }, [active]);
}

export function hideUpdate(): void {
  change(() => (ready = false));
}

export function applyUpdate(): void {
  const worker = waiting;
  if (worker?.state !== 'installed') {
    // Another tab has already switched the version, this one only has to load it.
    window.location.reload();
    return;
  }
  worker.addEventListener('statechange', () => {
    if (worker.state === 'activated') window.location.reload();
  });
  worker.postMessage({ type: 'SKIP_WAITING' });
}

export async function startUpdates(): Promise<void> {
  // A part of the old version that the server no longer has.
  window.addEventListener('vite:preloadError', () => offer(null));
  if (!('serviceWorker' in navigator)) return;
  const workers = navigator.serviceWorker;
  let controlled = Boolean(workers.controller);
  workers.addEventListener('controllerchange', () => {
    if (controlled) offer(null);
    controlled = true;
  });

  try {
    const registration = import.meta.env.DEV
      ? await workers.register('/dev-sw.js?dev-sw', { type: 'module' })
      : await workers.register('/sw.js');
    const follow = (worker: ServiceWorker | null) => {
      const check = () => {
        // Without an active one this is the first installation, not an update.
        if (worker?.state === 'installed' && registration.active) offer(worker);
      };
      check();
      worker?.addEventListener('statechange', check);
    };
    follow(registration.waiting);
    follow(registration.installing);
    registration.addEventListener('updatefound', () => follow(registration.installing));

    let checkedAt = Date.now();
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState !== 'visible' || Date.now() - checkedAt < CHECK_EVERY_MS) return;
      checkedAt = Date.now();
      registration.update().catch(() => {});
    });
  } catch (error) {
    console.warn('Registrácia Service Workera zlyhala:', errorKind(error));
  }
}

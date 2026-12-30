import { useEffect, useRef } from 'react';

/**
 * Addresses of the screens and the Back button.
 *
 * Every open window (a bottom sheet, a dialog, the project list) has its own entry in the browser
 * history, so Back closes the top window first and only then changes the screen. A window closed by
 * its own button leaves its entry behind; Back skips such an entry, because nothing would change.
 */

export type Route =
  | { screen: 'home' }
  /** The home page with the cursor in the idea; it has no address of its own once it is shown. */
  | { screen: 'new' }
  | { screen: 'projects' }
  | { screen: 'templates' }
  | { screen: 'account' }
  | { screen: 'project'; id: string; version?: number };

export const PROJECTS_PATH = '/projects';

export function parseRoute(path: string): Route {
  if (path === PROJECTS_PATH) return { screen: 'projects' };
  if (path === '/new') return { screen: 'new' };
  if (path === '/templates') return { screen: 'templates' };
  if (path === '/account') return { screen: 'account' };
  const project = /^\/project\/([\w-]{1,128})(?:\/v\/([1-9]\d{0,5}))?\/?$/.exec(path);
  if (project) {
    return { screen: 'project', id: project[1], ...(project[2] ? { version: Number(project[2]) } : {}) };
  }
  return { screen: 'home' };
}

export function routePath(route: Route): string {
  if (route.screen === 'home' || route.screen === 'new') return '/';
  if (route.screen !== 'project') return `/${route.screen}`;
  return `/project/${route.id}${route.version ? `/v/${route.version}` : ''}`;
}

interface Entry {
  /** How many windows were open when this entry was made. */
  windows: number;
  /** Address of the screen under the windows. */
  screen: string;
  /** The part of the workspace shown on a phone. */
  pane?: string;
}

function readEntry(): Entry {
  const state = (window.history.state ?? {}) as Partial<Entry>;
  return {
    windows: typeof state.windows === 'number' ? state.windows : 0,
    screen: typeof state.screen === 'string' ? state.screen : window.location.pathname,
    ...(typeof state.pane === 'string' ? { pane: state.pane } : {}),
  };
}

const projectOf = (path: string) => {
  const route = parseRoute(path);
  return route.screen === 'project' ? route.id : null;
};

type OpenWindow = { close: () => void };
const openWindows: OpenWindow[] = [];
let entry: Entry = { windows: 0, screen: '/' };
let onScreen: ((route: Route) => void) | null = null;

/** Records the screen that is shown. A new screen is a new entry unless `replace` is set. */
export function showScreen(path: string, replace = false): void {
  if (!onScreen || path === entry.screen) return;
  const { pane } = entry;
  const keepPane = pane !== undefined && projectOf(path) !== null && projectOf(path) === projectOf(entry.screen);
  // The entry of a window becomes the new screen, so that Back does not return to that window.
  const reuse = replace || entry.windows > 0;
  entry = { windows: 0, screen: path, ...(keepPane ? { pane } : {}) };
  window.history[reuse ? 'replaceState' : 'pushState'](entry, '', path);
}

/** Adds a window that Back should close. The result must be called when it closes in another way. */
export function openWindow(close: () => void, path?: string): () => void {
  const item: OpenWindow = { close };
  openWindows.push(item);
  if (onScreen && openWindows.length > entry.windows) {
    entry = { ...entry, windows: openWindows.length };
    window.history.pushState(entry, '', path ?? window.location.pathname);
  } else if (onScreen && path && window.location.pathname !== path) {
    window.history.replaceState(entry, '', path);
  }
  return () => {
    const index = openWindows.indexOf(item);
    if (index < 0) return;
    openWindows.splice(index, 1);
    if (onScreen && path && window.location.pathname === path) {
      window.history.replaceState(entry, '', entry.screen);
    }
  };
}

/** Back closes the window while it is open. */
export function useBackToClose(open: boolean, onClose: () => void, path?: string): void {
  const latest = useRef(onClose);
  latest.current = onClose;
  useEffect(() => (open ? openWindow(() => latest.current(), path) : undefined), [open, path]);
}

export const rememberedPane = (): string | undefined => readEntry().pane;

export function rememberPane(pane: string): void {
  if (!onScreen || entry.pane === pane) return;
  entry = { ...entry, pane };
  window.history.replaceState(entry, '', window.location.pathname);
}

function onPopState(): void {
  const before = entry;
  entry = readEntry();
  let closed = false;
  while (openWindows.length > entry.windows) {
    openWindows.pop()?.close();
    closed = true;
  }
  if (window.location.pathname === PROJECTS_PATH && openWindows.length === 0) {
    onScreen?.({ screen: 'projects' });
    return;
  }
  if (entry.screen !== before.screen) {
    onScreen?.(parseRoute(entry.screen));
    return;
  }
  // The entry of a window that is already closed: nothing changed for the person, so go on.
  if (!closed) window.history.back();
}

/** `show` is called when the person moves in the history; it must bring the app to that screen. */
export function startNavigation(show: (route: Route) => void): () => void {
  onScreen = show;
  entry = readEntry();
  if (window.location.pathname === PROJECTS_PATH && entry.windows === 0) {
    // The list was opened directly by its address, so there is no screen under it to go back to.
    entry = { windows: 0, screen: '/' };
    window.history.replaceState(entry, '', '/');
    if (openWindows.length > 0) {
      entry = { ...entry, windows: openWindows.length };
      window.history.pushState(entry, '', PROJECTS_PATH);
    }
  }
  window.addEventListener('popstate', onPopState);
  return stopNavigation;
}

export function stopNavigation(): void {
  onScreen = null;
  window.removeEventListener('popstate', onPopState);
}

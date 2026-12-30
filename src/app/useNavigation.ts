import { useEffect } from 'react';
import { openLocalWorkspace } from '../services/projects/workspace';
import { useStore } from '../stores/useAppStore';
import { parseRoute, routePath, showScreen, startNavigation, type Route } from '../lib/navigation';

type State = ReturnType<typeof useStore.getState>;

function screenPath({ mode, projectId, viewing, liveId }: State): string {
  if (mode === 'editor') return routePath({ screen: 'templates' });
  if (mode === 'account') return routePath({ screen: 'account' });
  if (mode !== 'work') return routePath({ screen: 'home' });
  const version = viewing && viewing.id !== liveId ? viewing.v : undefined;
  return routePath({ screen: 'project', id: projectId, version });
}

const isOpen = (id: string) => {
  const { projectId, messages, snapshots } = useStore.getState();
  return projectId === id && (messages.length > 0 || snapshots.length > 0);
};

async function showVersion(version: number | undefined): Promise<void> {
  const { projectId, backToLive } = useStore.getState();
  const find = () => useStore.getState().snapshots.find(item => item.v === version);
  while (version && !find() && useStore.getState().hasMoreSnapshots) {
    const loaded = useStore.getState().snapshots.length;
    await useStore.getState().loadOlderSnapshots();
    if (useStore.getState().projectId !== projectId) return;
    if (useStore.getState().snapshots.length === loaded) break;
  }
  const snapshot = find();
  if (snapshot && snapshot.id !== useStore.getState().liveId) {
    useStore.getState().viewSnapshot(snapshot.id);
    return;
  }
  backToLive();
  if (version && !snapshot) useStore.getState().toast(`Verzia v${version} v projekte nie je.`, 'warn');
}

async function openProject(route: Extract<Route, { screen: 'project' }>): Promise<void> {
  if (!isOpen(route.id)) await openLocalWorkspace(route.id);
  if (!isOpen(route.id)) {
    useStore.getState().toast('Projekt sa nenašiel. Možno patrí inému účtu alebo bol vymazaný.', 'warn');
    useStore.getState().goHome();
    return;
  }
  useStore.getState().setMode('work');
  await showVersion(route.version);
}

/** The home page appears a moment later than the state that opens it. */
function focusIdea(): void {
  window.setTimeout(() => document.getElementById('homeInput')?.focus(), 100);
}

/** Loads the work of the account and opens the screen from the address. */
export async function openAddress(openLibrary: () => void): Promise<void> {
  const route = parseRoute(window.location.pathname);
  const { restoreFromDb } = useStore.getState();
  if (route.screen === 'project') {
    // Like a normal start, only with this project, so unsaved work is offered too.
    await restoreFromDb(route.id, true);
    if (isOpen(route.id)) return openProject(route);
    await restoreFromDb();
    return openProject(route);
  }
  await restoreFromDb();
  if (route.screen === 'templates') {
    useStore.getState().goEditor();
    return;
  }
  if (route.screen === 'account') {
    useStore.getState().goAccount();
    return;
  }
  useStore.getState().goHome();
  if (route.screen === 'projects') openLibrary();
  if (route.screen === 'new') focusIdea();
}

/** Keeps the address and the screen the same in both directions. */
export function useNavigation(active: boolean, openLibrary: () => void): void {
  useEffect(() => {
    if (!active) return;
    let moving = 0;
    let scheduled = false;

    const follow = (replace = false) => showScreen(screenPath(useStore.getState()), replace);

    const show = async (route: Route) => {
      const { saveOpenEditor } = useStore.getState();
      if (saveOpenEditor && !saveOpenEditor()) {
        follow();
        return;
      }
      moving += 1;
      try {
        if (route.screen === 'project') await openProject(route);
        else if (route.screen === 'templates') useStore.getState().goEditor();
        else if (route.screen === 'account') useStore.getState().goAccount();
        else if (route.screen === 'projects') openLibrary();
        else {
          useStore.getState().goHome();
          if (route.screen === 'new') focusIdea();
        }
      } finally {
        moving -= 1;
        if (moving === 0) follow(true);
      }
    };

    const stop = startNavigation(route => void show(route));
    follow(true);
    // Several changes made at once are one step, for example a new project and its screen.
    const unsubscribe = useStore.subscribe(() => {
      if (scheduled || moving > 0) return;
      scheduled = true;
      queueMicrotask(() => {
        scheduled = false;
        if (moving === 0) follow();
      });
    });
    return () => {
      unsubscribe();
      stop();
    };
  }, [active, openLibrary]);
}

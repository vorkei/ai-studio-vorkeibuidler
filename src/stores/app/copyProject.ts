import { persistenceScope } from '../../services/persistence/db';
import { readLocalWorkspace } from '../../services/persistence/projectStore';
import { loadCloudSnapshotBody, loadCompleteCloudProject } from '../../services/persistence/cloudStore';
import { completeSnapshotBodies } from '../../services/persistence/reconcile';
import { sortMessages } from '../../services/persistence/messageOrder';
import type { VersionBody } from '../../services/persistence/versionBody';
import { uid } from '../../lib/utils';
import { buildVfs } from './content';
import { session, resetCloudCursors } from './session';
import type { AppState } from './types';

/** Copies the open project with its whole history, or leaves everything as it was. */
export async function copyCurrentProject(
  get: () => AppState,
  set: (partial: Partial<AppState>) => void,
  titleSuffix: string,
): Promise<boolean> {
  if (session.copyInProgress) return false;
  session.copyInProgress = true;
  try {
    const scope = persistenceScope();
    const { projectId, hasMoreMessages, hasMoreSnapshots } = get();
    const userId = scope.kind === 'account' ? scope.userId : undefined;
    const unchanged = () => persistenceScope().epoch === scope.epoch && get().projectId === projectId;
    const refuse = () => {
      if (unchanged()) {
        get().toast('Kópia nevznikla: niektoré verzie sa nepodarilo načítať. Skús to znova.', 'err');
      }
      return false;
    };

    // Older pages that were never opened belong to the copy too.
    if (userId && (hasMoreMessages || hasMoreSnapshots)) {
      try {
        const cloud = await loadCompleteCloudProject(userId, projectId);
        if (!unchanged()) return false;
        const messageIds = new Set(get().messages.map(m => m.id));
        const snapshotIds = new Set(get().snapshots.map(s => s.id));
        set({
          messages: sortMessages([...cloud.messages.filter(m => !messageIds.has(m.id)), ...get().messages]),
          snapshots: [...cloud.snapshots.filter(s => !snapshotIds.has(s.id)), ...get().snapshots].sort(
            (a, b) => a.v - b.v,
          ),
          hasMoreMessages: false,
          hasMoreSnapshots: false,
        });
      } catch {
        return refuse();
      }
    }

    const stored = new Map<string, VersionBody>(
      ((await readLocalWorkspace(projectId))?.snapshots ?? [])
        .filter(s => s.html)
        .map(({ id, html, sourceFiles }) => [id, { html, sourceFiles }]),
    );
    const completed = await completeSnapshotBodies(
      get().snapshots,
      async id => stored.get(id) ?? (userId ? loadCloudSnapshotBody(userId, projectId, id) : null),
    );
    if (!unchanged()) return false;
    const s = get();
    if (!completed.ok) return refuse();
    const bodies = new Map(completed.snapshots.map(({ id, html, sourceFiles }) => [id, { html, sourceFiles }]));
    const complete = s.snapshots
      .map(snap => (snap.html ? snap : { ...snap, ...bodies.get(snap.id) }))
      .filter(snap => snap.html);
    if (s.liveId && !complete.some(snap => snap.id === s.liveId)) return refuse();

    const ids = new Map(complete.map(snap => [snap.id, uid()]));
    const snapshots = complete.map(snap => ({
      ...snap,
      id: ids.get(snap.id)!,
      parentId: snap.parentId ? (ids.get(snap.parentId) ?? null) : snap.parentId,
    }));
    const opened = Object.fromEntries(
      [...ids].flatMap(([oldId, newId]) => (s.vfs[oldId] ? [[newId, s.vfs[oldId]]] : [])),
    );
    resetCloudCursors();
    set({
      projectId: 'prj_' + uid(),
      snapshots,
      vfs: { ...buildVfs(snapshots), ...opened },
      projectTitle: s.projectTitle + titleSuffix,
      liveId: s.liveId ? (ids.get(s.liveId) ?? null) : null,
      viewing: null,
      localVersion: null,
      isPublic: false,
      hasMoreMessages: false,
      hasMoreSnapshots: false,
      saveStatus: 'dirty',
    });
    if (complete.length < s.snapshots.length) {
      get().toast(
        `Počet verzií bez uloženého obsahu, ktoré v kópii chýbajú: ${s.snapshots.length - complete.length}.`,
        'warn',
      );
    }
    return await get().persistNow();
  } finally {
    session.copyInProgress = false;
  }
}

import { errorKind } from '../../../shared/errorKind';
import { persistenceScope } from '../../services/persistence/db';
import {
  listDeletedHere,
  listPendingLocalProjects,
  markCloudSynced,
  markDeletedElsewhere,
  readLocalWorkspace,
  removeLocalProject,
} from '../../services/persistence/projectStore';
import {
  loadCompleteCloudProject,
  deleteCloudProject,
  toCloudMeta,
} from '../../services/persistence/cloudStore';
import { mergeWorkspaces } from '../../services/persistence/reconcile';
import { saveToCloud } from './cloudSave';
import { cloudSyncPendingProjects, deletedElsewhereProjects } from './session';
import type { Store } from './types';

export async function rememberDeletedElsewhere(store: Store, projectId: string, title: string): Promise<void> {
  deletedElsewhereProjects.add(projectId);
  cloudSyncPendingProjects.delete(projectId);
  await markDeletedElsewhere(projectId);
  store
    .getState()
    .toast(`Projekt „${title}“ bol vymazaný na inom zariadení. Tvoju kópiu nájdeš v Moje projekty.`, 'warn');
}

let deletionsRunning: Promise<void> | null = null;

/** Deletes in the cloud what was deleted on this device while the cloud was out of reach. */
export function finishDeletions(): Promise<void> {
  const { kind, userId, epoch } = persistenceScope();
  if (kind !== 'account' || !userId) return Promise.resolve();
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return Promise.resolve();
  const previous = deletionsRunning ?? Promise.resolve();
  const run = previous.then(async () => {
    for (const id of await listDeletedHere()) {
      if (persistenceScope().epoch !== epoch) return;
      try {
        await deleteCloudProject(userId, id);
        if (persistenceScope().epoch !== epoch) return;
        await removeLocalProject(id);
      } catch (err) {
        console.warn('Vymazanie projektu v cloude sa zopakuje neskôr:', errorKind(err));
      }
    }
  });
  deletionsRunning = run;
  return run;
}

/** Uploads unsynced projects other than the one being opened. */
export async function syncOtherPendingProjects(
  store: Store,
  userId: string,
  epoch: number,
  openedId: string | null,
): Promise<void> {
  for (const { id } of await listPendingLocalProjects()) {
    if (id === openedId) continue;
    try {
      const local = await readLocalWorkspace(id);
      const cloud = await loadCompleteCloudProject(userId, id);
      if (persistenceScope().epoch !== epoch) return;
      // Opened or changed in the meantime: the normal save path takes over.
      if (!local || store.getState().projectId === id) continue;
      const merged = cloud.project ? mergeWorkspaces(local, { ...cloud, project: cloud.project }) : null;
      const meta = merged?.meta ?? local.project;
      const cloudMeta = toCloudMeta(meta.title, meta.isPublic, meta.liveSnapshotId);
      const result = await saveToCloud(
        userId,
        {
          projectId: id,
          ...cloudMeta,
          messages:
            merged?.messages ??
            (local.project.conversation ?? []).flatMap(turn =>
              turn.id ? [{ id: turn.id, role: turn.role, text: turn.content, done: true, seq: turn.seq }] : [],
            ),
          snapshots: merged?.snapshots ?? local.snapshots,
        },
        () => {
          if (persistenceScope().epoch === epoch) void markCloudSynced(id, cloudMeta, local.project.updatedAt);
        },
      );
      if (persistenceScope().epoch !== epoch) return;
      if (result.ok) await markCloudSynced(id, cloudMeta, local.project.updatedAt);
      else if (result.deleted) await rememberDeletedElsewhere(store, id, meta.title);
    } catch (err) {
      console.warn('Čakajúci projekt sa zatiaľ nepodarilo odoslať do cloudu:', errorKind(err));
    }
  }
}

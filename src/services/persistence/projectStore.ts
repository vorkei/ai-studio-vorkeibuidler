import { clearAllActivityForCurrentScope, clearProjectActivity } from './activityCache';
import {
  clearCurrentAccountData,
  persistenceScope,
  selectPersistenceScope,
  type StoredFile,
  type StoredProject,
  type StoredSnapshot,
} from './db';
import { loadCloudProjects, type CloudProjectsPage, type FirestoreCursor } from './cloudStore';
import { editProject, listProjects, readProject, type ProjectRecord } from './localDatabase';
import { clearAllRecoveryForCurrentScope, discardOwnJournal } from './recovery';

export { selectPersistenceScope };

export interface PersistProjectPayload {
  expectedVersion: number | null;
  project: StoredProject;
  snapshots: StoredSnapshot[];
  files: StoredFile[];
}

export interface PersistError {
  kind: 'conflict' | 'quota' | 'locked' | 'error';
  message: string;
}

let revisionCounter = 1;

export function nextRevision(): number {
  return revisionCounter++;
}

export async function restoreWorkspace(requestedId?: string): Promise<{
  project: StoredProject | null;
  snapshots: StoredSnapshot[];
  files: StoredFile[];
}> {
  const name = persistenceScope().databaseName;
  const id =
    requestedId ??
    (await listProjects(name)).filter(p => !p.deletedElsewhere && !p.deletedHere).sort((a, b) => b.updatedAt - a.updatedAt)[0]?.id;
  return (id && (await readProject(name, id))) || { project: null, snapshots: [], files: [] };
}

export async function persistProjectState(payload: PersistProjectPayload): Promise<PersistError | null> {
  const scope = persistenceScope();
  if (!scope.databaseName) {
    return { kind: 'locked', message: 'Úložisko je zamknuté.' };
  }
  let conflict = false;
  let deleted = false;
  const ok = await editProject(scope.databaseName, payload.project.id, existing => {
    if (existing?.project.deletedHere) {
      deleted = true;
      return undefined;
    }
    if (
      existing &&
      payload.expectedVersion !== null &&
      existing.project.updatedAt > payload.expectedVersion
    ) {
      conflict = true;
      return undefined;
    }
    // Versions opened from the cloud arrive without a body; never overwrite a stored body with that gap.
    const storedBodies = new Map((existing?.snapshots ?? []).map(s => [s.id, s]));
    return {
      project: {
        ...payload.project,
        ...(scope.kind === 'account' ? { cloudPending: true } : {}),
        ...(existing?.project.cloudMeta ? { cloudMeta: existing.project.cloudMeta } : {}),
        ...(existing?.project.deletedElsewhere ? { deletedElsewhere: true, cloudPending: false } : {}),
      },
      snapshots: payload.snapshots.map(s => {
        const stored = s.html ? undefined : storedBodies.get(s.id);
        return stored ? { ...s, html: stored.html, sourceFiles: stored.sourceFiles } : s;
      }),
      files: payload.files,
    };
  });
  if (deleted) {
    return { kind: 'locked', message: 'Tento projekt je vymazaný.' };
  }
  if (conflict) {
    return { kind: 'conflict', message: 'Existuje novšia verzia uložená v inej karte.' };
  }
  return ok ? null : { kind: 'quota', message: 'Lokálne úložisko nie je dostupné alebo je plné.' };
}

/**
 * Marks a project as fully saved in the cloud.
 * With `savedAt`, a newer local edit made in the meantime stays pending.
 */
export async function markCloudSynced(
  projectId: string,
  meta: { title: string; isPublic: boolean; liveSnapshotId: string | null },
  savedAt: number | null,
): Promise<void> {
  await editProject(persistenceScope().databaseName, projectId, current =>
    current && (savedAt === null || current.project.updatedAt === savedAt)
      ? { ...current, project: { ...current.project, cloudPending: false, cloudMeta: meta } }
      : undefined,
  );
}

export async function readLocalWorkspace(projectId: string): Promise<ProjectRecord | null> {
  return readProject(persistenceScope().databaseName, projectId);
}

/** Projects with changes the cloud has not confirmed, newest first. */
export async function listPendingLocalProjects(): Promise<StoredProject[]> {
  return (await listProjects(persistenceScope().databaseName))
    .filter(p => p.cloudPending)
    .sort((a, b) => b.updatedAt - a.updatedAt);
}

/** Remembers that another device deleted the project: this copy stays here and is never uploaded again. */
export async function markDeletedElsewhere(projectId: string): Promise<void> {
  await editProject(persistenceScope().databaseName, projectId, current =>
    current ? { ...current, project: { ...current.project, deletedElsewhere: true, cloudPending: false } } : undefined,
  );
}

export async function listDeletedElsewhere(): Promise<StoredProject[]> {
  return (await listProjects(persistenceScope().databaseName)).filter(p => p.deletedElsewhere);
}

/** Replaces a deleted project by a mark that stays until the cloud confirms the deletion. */
export async function markDeletedHere(projectId: string): Promise<boolean> {
  const deletedAt = Date.now();
  discardOwnJournal(projectId);
  clearProjectActivity(projectId);
  return editProject(persistenceScope().databaseName, projectId, () => ({
    project: {
      id: projectId,
      title: '',
      createdAt: deletedAt,
      updatedAt: deletedAt,
      liveSnapshotId: null,
      publishedUrl: null,
      isPublic: false,
      deletedHere: true,
    },
    snapshots: [],
    files: [],
  }));
}

/** Projects deleted on this device that the cloud may still have. */
export async function listDeletedHere(): Promise<string[]> {
  return (await listProjects(persistenceScope().databaseName)).filter(p => p.deletedHere).map(p => p.id);
}

/** Cloud projects without those this device has already deleted. */
export async function loadAccountProjects(
  userId: string,
  options: { pageSize: number; cursor?: FirestoreCursor | null },
): Promise<CloudProjectsPage> {
  const deleted = await listDeletedHere();
  const page = await loadCloudProjects(userId, { ...options, pageSize: options.pageSize + deleted.length });
  return { ...page, projects: page.projects.filter(p => !deleted.includes(p.id)) };
}

/** Removes a deleted project from this device so that it cannot come back. */
export async function removeLocalProject(projectId: string): Promise<void> {
  await editProject(persistenceScope().databaseName, projectId, () => null);
  discardOwnJournal(projectId);
  clearProjectActivity(projectId);
}

/** Removes everything of the current account that this browser keeps; its cloud stays as it is. */
export async function wipeLocalCopies(): Promise<void> {
  await clearCurrentAccountData();
  clearAllRecoveryForCurrentScope();
  clearAllActivityForCurrentScope();
}

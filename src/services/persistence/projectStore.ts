import {
  persistenceScope,
  selectPersistenceScope,
  type StoredFile,
  type StoredProject,
  type StoredSnapshot,
} from './db';
import { editProject, listProjects, readProject, type ProjectRecord } from './localDatabase';
import { discardOwnJournal } from './recovery';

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
    (await listProjects(name)).filter(p => !p.deletedElsewhere).sort((a, b) => b.updatedAt - a.updatedAt)[0]?.id;
  return (id && (await readProject(name, id))) || { project: null, snapshots: [], files: [] };
}

export async function persistProjectState(payload: PersistProjectPayload): Promise<PersistError | null> {
  const scope = persistenceScope();
  if (!scope.databaseName) {
    return { kind: 'locked', message: 'Úložisko je zamknuté.' };
  }
  let conflict = false;
  const ok = await editProject(scope.databaseName, payload.project.id, existing => {
    if (
      existing &&
      payload.expectedVersion !== null &&
      existing.project.updatedAt > payload.expectedVersion
    ) {
      conflict = true;
      return undefined;
    }
    // Versions opened from the cloud arrive without a body; never overwrite a stored body with that gap.
    const storedBodies = new Map((existing?.snapshots ?? []).map(s => [s.id, s.html]));
    return {
      project: {
        ...payload.project,
        ...(scope.kind === 'account' ? { cloudPending: true } : {}),
        ...(existing?.project.cloudMeta ? { cloudMeta: existing.project.cloudMeta } : {}),
        ...(existing?.project.deletedElsewhere ? { deletedElsewhere: true, cloudPending: false } : {}),
      },
      snapshots: payload.snapshots.map(s => (s.html ? s : { ...s, html: storedBodies.get(s.id) ?? '' })),
      files: payload.files,
    };
  });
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

/** Removes a deleted project from this device so that it cannot come back. */
export async function removeLocalProject(projectId: string): Promise<void> {
  await editProject(persistenceScope().databaseName, projectId, () => null);
  discardOwnJournal(projectId);
}

import {
  persistenceScope,
  readScopedDb,
  selectPersistenceScope,
  writeScopedDb,
  type StoredFile,
  type StoredProject,
  type StoredSnapshot,
} from './db';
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
  const scope = persistenceScope();
  if (!scope.databaseName) {
    return { project: null, snapshots: [], files: [] };
  }
  const db = readScopedDb(scope.databaseName);
  const projects = Object.values(db.projects).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  const project = requestedId ? (db.projects[requestedId] ?? null) : (projects[0] ?? null);
  if (!project) {
    return { project: null, snapshots: [], files: [] };
  }
  return {
    project,
    snapshots: db.snapshots[project.id] ?? [],
    files: db.files[project.id] ?? [],
  };
}

export async function persistProjectState(payload: PersistProjectPayload): Promise<PersistError | null> {
  const scope = persistenceScope();
  if (!scope.databaseName) {
    return { kind: 'locked', message: 'Úložisko je zamknuté.' };
  }

  const db = readScopedDb(scope.databaseName);
  const existing = db.projects[payload.project.id];
  if (
    existing &&
    payload.expectedVersion !== null &&
    existing.updatedAt > payload.expectedVersion
  ) {
    return { kind: 'conflict', message: 'Existuje novšia verzia uložená v inej karte.' };
  }

  db.projects[payload.project.id] = {
    ...payload.project,
    ...(scope.kind === 'account' ? { cloudPending: true } : {}),
    ...(existing?.cloudMeta ? { cloudMeta: existing.cloudMeta } : {}),
  };
  // Versions opened from the cloud arrive without a body; never overwrite a stored body with that gap.
  const storedBodies = new Map((db.snapshots[payload.project.id] ?? []).map(s => [s.id, s.html]));
  db.snapshots[payload.project.id] = payload.snapshots.map(s =>
    s.html ? s : { ...s, html: storedBodies.get(s.id) ?? '' },
  );
  db.files[payload.project.id] = payload.files;

  const ok = writeScopedDb(db, scope.databaseName);
  if (!ok) {
    return { kind: 'quota', message: 'Lokálne úložisko nie je dostupné alebo je plné.' };
  }
  return null;
}

/**
 * Marks a project as fully saved in the cloud.
 * With `savedAt`, a newer local edit made in the meantime stays pending.
 */
export function markCloudSynced(
  projectId: string,
  meta: { title: string; isPublic: boolean; liveSnapshotId: string | null },
  savedAt: number | null,
): void {
  const scope = persistenceScope();
  if (!scope.databaseName) return;
  const db = readScopedDb(scope.databaseName);
  const project = db.projects[projectId];
  if (!project || (savedAt !== null && project.updatedAt !== savedAt)) return;
  db.projects[projectId] = { ...project, cloudPending: false, cloudMeta: meta };
  writeScopedDb(db, scope.databaseName);
}

export function readLocalWorkspace(
  projectId: string,
): { project: StoredProject; snapshots: StoredSnapshot[]; files: StoredFile[] } | null {
  const db = readScopedDb(persistenceScope().databaseName);
  const project = db.projects[projectId];
  if (!project) return null;
  return { project, snapshots: db.snapshots[projectId] ?? [], files: db.files[projectId] ?? [] };
}

/** Projects with changes the cloud has not confirmed, newest first. */
export function listPendingLocalProjects(): StoredProject[] {
  return Object.values(readScopedDb(persistenceScope().databaseName).projects)
    .filter(p => p.cloudPending)
    .sort((a, b) => b.updatedAt - a.updatedAt);
}

/** Removes a deleted project from this device so that it cannot come back. */
export function removeLocalProject(projectId: string): void {
  const scope = persistenceScope();
  if (!scope.databaseName) return;
  const db = readScopedDb(scope.databaseName);
  delete db.projects[projectId];
  delete db.snapshots[projectId];
  delete db.files[projectId];
  writeScopedDb(db, scope.databaseName);
  discardOwnJournal(projectId);
}

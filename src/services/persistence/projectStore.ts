import {
  persistenceScope,
  readScopedDb,
  selectPersistenceScope,
  writeScopedDb,
  type StoredFile,
  type StoredProject,
  type StoredSnapshot,
} from './db';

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

  db.projects[payload.project.id] = payload.project;
  db.snapshots[payload.project.id] = payload.snapshots;
  db.files[payload.project.id] = payload.files;

  const ok = writeScopedDb(db, scope.databaseName);
  if (!ok) {
    return { kind: 'quota', message: 'Lokálne úložisko nie je dostupné alebo je plné.' };
  }
  return null;
}

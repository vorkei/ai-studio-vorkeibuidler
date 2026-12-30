export type PersistenceScopeInput =
  | { kind: 'locked' }
  | { kind: 'pilot' }
  | { kind: 'account'; userId: string };

export interface PersistenceScope {
  kind: PersistenceScopeInput['kind'];
  userId?: string;
  databaseName: string | null;
  epoch: number;
}

export interface StoredProject {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  liveSnapshotId: string | null;
  publishedUrl: string | null;
  isPublic: boolean;
  /** True while this device holds changes the cloud has not confirmed. */
  cloudPending?: boolean;
  /** Shared fields as they were at the last confirmed cloud save. */
  cloudMeta?: { title: string; isPublic: boolean; liveSnapshotId: string | null };
  remoteRevision?: number;
  remoteSnapshotIds?: Record<string, string>;
  conversation?: Array<{
    id?: string;
    role: 'user' | 'assistant';
    content: string;
    intent?: 'plan' | 'code' | 'auto';
  }>;
}

export interface StoredSnapshot {
  id: string;
  projectId: string;
  v: number;
  prompt: string;
  kind: string;
  time: string;
  html: string;
  pinned?: boolean;
  msg?: string;
  sourceFiles?: string;
  parentId?: string | null;
}

export interface StoredFile {
  projectId: string;
  path: string;
  content: string;
  updatedAt: number;
  revision: number;
}

interface ScopedDatabaseRecord {
  projects: Record<string, StoredProject>;
  snapshots: Record<string, StoredSnapshot[]>;
  files: Record<string, StoredFile[]>;
  meta: Record<string, unknown>;
}

const DB_PREFIX = 'vorkei_scoped_db::';

let currentScope: PersistenceScope = {
  kind: 'locked',
  databaseName: null,
  epoch: 1,
};

function dbNameFor(input: PersistenceScopeInput): string | null {
  if (input.kind === 'locked') return null;
  if (input.kind === 'pilot') return 'vorkei-pilot';
  return `vorkei-account-${input.userId}`;
}

export function persistenceScope(): PersistenceScope {
  return currentScope;
}

export function selectPersistenceScope(input: PersistenceScopeInput): boolean {
  const nextDbName = dbNameFor(input);
  const changed = currentScope.databaseName !== nextDbName || currentScope.kind !== input.kind;
  if (!changed) return false;
  currentScope = {
    kind: input.kind,
    userId: input.kind === 'account' ? input.userId : undefined,
    databaseName: nextDbName,
    epoch: currentScope.epoch + 1,
  };
  return true;
}

function emptyDb(): ScopedDatabaseRecord {
  return { projects: {}, snapshots: {}, files: {}, meta: {} };
}

export function readScopedDb(databaseName: string | null = currentScope.databaseName): ScopedDatabaseRecord {
  if (!databaseName || typeof window === 'undefined') return emptyDb();
  try {
    const raw = window.localStorage.getItem(DB_PREFIX + databaseName);
    if (!raw) return emptyDb();
    const parsed = JSON.parse(raw) as Partial<ScopedDatabaseRecord>;
    return {
      projects: parsed.projects && typeof parsed.projects === 'object' ? parsed.projects : {},
      snapshots: parsed.snapshots && typeof parsed.snapshots === 'object' ? parsed.snapshots : {},
      files: parsed.files && typeof parsed.files === 'object' ? parsed.files : {},
      meta: parsed.meta && typeof parsed.meta === 'object' ? parsed.meta : {},
    };
  } catch {
    return emptyDb();
  }
}

export function writeScopedDb(data: ScopedDatabaseRecord, databaseName: string | null = currentScope.databaseName): boolean {
  if (!databaseName || typeof window === 'undefined') return false;
  try {
    window.localStorage.setItem(DB_PREFIX + databaseName, JSON.stringify(data));
    return true;
  } catch {
    return false;
  }
}

export async function loadProjects(): Promise<StoredProject[]> {
  if (!currentScope.databaseName) return [];
  const db = readScopedDb(currentScope.databaseName);
  return Object.values(db.projects).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
}

export async function loadSnapshot(snapshotId: string): Promise<StoredSnapshot | null> {
  if (!currentScope.databaseName) return null;
  const db = readScopedDb(currentScope.databaseName);
  for (const list of Object.values(db.snapshots)) {
    const found = list.find(item => item.id === snapshotId);
    if (found) return found;
  }
  return null;
}

export function clearCurrentAccountData(): void {
  if (!currentScope.databaseName || typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(DB_PREFIX + currentScope.databaseName);
  } catch {
    /* ignore */
  }
}

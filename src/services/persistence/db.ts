import { editProject, listProjects, readProject } from './localDatabase';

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

export interface StoredTurn {
  id?: string;
  role: 'user' | 'assistant' | 'system';
  content: string;
  seq?: number;
  intent?: 'plan' | 'code' | 'auto';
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
  /** Deleted on another device while this one still held unsent changes; never uploaded again. */
  deletedElsewhere?: boolean;
  /** Deleted here while the cloud was out of reach: only this mark is left until the cloud deletes it. */
  deletedHere?: boolean;
  conversation?: StoredTurn[];
}

/** One version of a project. */
export interface VersionRecord {
  id: string;
  v: number;
  prompt: string;
  kind: string;
  time: string;
  html: string;
  pinned?: boolean;
  sourceFiles?: string;
  parentId?: string | null;
}

export interface StoredSnapshot extends VersionRecord {
  projectId: string;
}

export interface StoredFile {
  projectId: string;
  path: string;
  content: string;
  updatedAt: number;
  revision: number;
}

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

export async function loadProjects(): Promise<StoredProject[]> {
  const projects = await listProjects(currentScope.databaseName);
  return projects
    .filter(p => !p.deletedHere && !p.deletedElsewhere)
    .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
}

export async function loadSnapshot(projectId: string, snapshotId: string): Promise<StoredSnapshot | null> {
  const record = await readProject(currentScope.databaseName, projectId);
  return record?.snapshots.find(item => item.id === snapshotId) ?? null;
}

export async function clearCurrentAccountData(): Promise<void> {
  const { databaseName } = currentScope;
  // Marks of deleted projects stay, otherwise the cloud would bring those projects back.
  for (const { id, deletedHere } of await listProjects(databaseName)) {
    if (!deletedHere) await editProject(databaseName, id, () => null);
  }
}

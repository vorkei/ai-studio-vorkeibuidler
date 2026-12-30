import { errorKind } from '../../../shared/errorKind';
import type { StoredFile, StoredProject, StoredSnapshot } from './db';

/** Everything this device keeps about one project. */
export interface ProjectRecord {
  project: StoredProject;
  snapshots: StoredSnapshot[];
  files: StoredFile[];
}

/** Returns the new record, `null` to delete it, or `undefined` to leave it as it is. */
export type EditProject = (current: ProjectRecord | null) => ProjectRecord | null | undefined;

interface ProjectDatabase {
  list(): Promise<StoredProject[]>;
  read(id: string): Promise<ProjectRecord | null>;
  /** Reads, decides and writes in one step, so two open tabs cannot overwrite each other. */
  edit(id: string, edit: EditProject): Promise<void>;
  close(): void;
}

/* ---------- localStorage: the old place, and the fallback where IndexedDB is not available ---------- */

const LEGACY_PREFIX = 'vorkei_scoped_db::';

interface LegacyRecord {
  projects: Record<string, StoredProject>;
  snapshots: Record<string, StoredSnapshot[]>;
  files: Record<string, StoredFile[]>;
}

function readLegacy(name: string): LegacyRecord {
  try {
    const parsed = JSON.parse(window.localStorage.getItem(LEGACY_PREFIX + name) ?? '{}') as Partial<LegacyRecord>;
    return { projects: parsed.projects ?? {}, snapshots: parsed.snapshots ?? {}, files: parsed.files ?? {} };
  } catch {
    return { projects: {}, snapshots: {}, files: {} };
  }
}

function legacyProject(all: LegacyRecord, id: string): ProjectRecord | null {
  const project = all.projects[id];
  return project ? { project, snapshots: all.snapshots[id] ?? [], files: all.files[id] ?? [] } : null;
}

function openLegacy(name: string): ProjectDatabase {
  return {
    list: async () => Object.values(readLegacy(name).projects),
    read: async id => legacyProject(readLegacy(name), id),
    edit: async (id, edit) => {
      const all = readLegacy(name);
      const next = edit(legacyProject(all, id));
      if (next === undefined) return;
      if (next) {
        all.projects[id] = next.project;
        all.snapshots[id] = next.snapshots;
        all.files[id] = next.files;
      } else {
        delete all.projects[id];
        delete all.snapshots[id];
        delete all.files[id];
      }
      window.localStorage.setItem(LEGACY_PREFIX + name, JSON.stringify(all));
    },
    close: () => {},
  };
}

/* ---------- IndexedDB: one database per account ---------- */

// The list of projects is read often and stays small; versions with their HTML live next to it.
const PROJECTS = 'projects';
const CONTENT = 'content';
type Content = Omit<ProjectRecord, 'project'>;

function settled<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function finished(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => reject(transaction.error ?? new Error('Zápis do úložiska sa prerušil.'));
  });
}

function connect(name: string): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = window.indexedDB.open(name, 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore(PROJECTS);
      request.result.createObjectStore(CONTENT);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function openIndexedDb(name: string): Promise<ProjectDatabase> {
  let connection = await connect(name);
  const watch = () => {
    const current = connection;
    // The browser may close the connection on its own, for example after the site data is cleared.
    current.onclose = () => {
      reconnect = true;
    };
    current.onversionchange = () => {
      current.close();
      reconnect = true;
    };
  };
  let reconnect = false;
  watch();
  const begin = async (mode: IDBTransactionMode) => {
    if (reconnect) {
      connection = await connect(name);
      reconnect = false;
      watch();
    }
    const transaction = connection.transaction([PROJECTS, CONTENT], mode);
    return {
      projects: transaction.objectStore(PROJECTS),
      content: transaction.objectStore(CONTENT),
      done: finished(transaction),
      transaction,
    };
  };
  const readFrom = async (projects: IDBObjectStore, content: IDBObjectStore, id: string) => {
    const [project, rest] = await Promise.all([
      settled(projects.get(id) as IDBRequest<StoredProject | undefined>),
      settled(content.get(id) as IDBRequest<Content | undefined>),
    ]);
    return project ? { project, snapshots: rest?.snapshots ?? [], files: rest?.files ?? [] } : null;
  };

  return {
    list: async () => settled((await begin('readonly')).projects.getAll() as IDBRequest<StoredProject[]>),
    read: async id => {
      const { projects, content } = await begin('readonly');
      return readFrom(projects, content, id);
    },
    edit: async (id, edit) => {
      const { projects, content, done, transaction } = await begin('readwrite');
      // `done` also rejects when a step below throws first; the caller gets the original error.
      done.catch(() => {});
      try {
        const current = await readFrom(projects, content, id);
        const next = edit(current);
        if (next === null) {
          projects.delete(id);
          content.delete(id);
        } else if (next) {
          projects.put(next.project, id);
          if (next.snapshots !== current?.snapshots || next.files !== current?.files) {
            content.put({ snapshots: next.snapshots, files: next.files } satisfies Content, id);
          }
        }
      } catch (err) {
        transaction.abort();
        throw err;
      }
      await done;
    },
    close: () => connection.close(),
  };
}

/**
 * Moves projects from localStorage. The old copy is removed only after every project was read back
 * and compared, so the move can be repeated after an interruption at any point. It also runs again
 * when a tab with the previous version of the app writes there.
 */
async function migrateLegacy(name: string, target: ProjectDatabase): Promise<void> {
  const raw = window.localStorage.getItem(LEGACY_PREFIX + name);
  if (raw === null) return;
  const all = readLegacy(name);
  for (const id of Object.keys(all.projects)) {
    const source = legacyProject(all, id)!;
    // With the same time the old copy wins: it stays in use until the whole move succeeds.
    await target.edit(id, current =>
      current && current.project.updatedAt > source.project.updatedAt ? undefined : source,
    );
    const stored = await target.read(id);
    if (!stored) throw new Error('Presun projektov do nového úložiska sa neoveril.');
    const newer = stored.project.updatedAt > source.project.updatedAt;
    if (!newer && JSON.stringify(stored) !== JSON.stringify(source)) {
      throw new Error('Presun projektov do nového úložiska sa neoveril.');
    }
  }
  if (window.localStorage.getItem(LEGACY_PREFIX + name) === raw) {
    window.localStorage.removeItem(LEGACY_PREFIX + name);
  }
}

const databases = new Map<string, Promise<ProjectDatabase>>();

function database(name: string): Promise<ProjectDatabase> {
  let opened = databases.get(name);
  if (!opened) {
    opened = (async () => {
      try {
        const next = await openIndexedDb(name);
        await migrateLegacy(name, next);
        return next;
      } catch (err) {
        // Private mode, disabled storage or a failed move: the old copy is still complete.
        console.warn('IndexedDB nie je dostupná, projekty ostávajú v localStorage:', errorKind(err));
        return openLegacy(name);
      }
    })();
    databases.set(name, opened);
  }
  return opened;
}

const available = (name: string | null): name is string => name !== null && typeof window !== 'undefined';

export async function listProjects(name: string | null): Promise<StoredProject[]> {
  return available(name) ? (await database(name)).list() : [];
}

export async function readProject(name: string | null, id: string): Promise<ProjectRecord | null> {
  return available(name) ? (await database(name)).read(id) : null;
}

/** Returns false when the device could not store the change, usually because it is full. */
export async function editProject(name: string | null, id: string, edit: EditProject): Promise<boolean> {
  if (!available(name)) return false;
  try {
    await (await database(name)).edit(id, edit);
    return true;
  } catch (err) {
    console.warn('Zápis do lokálneho úložiska zlyhal:', errorKind(err));
    return false;
  }
}

/** Other tabs close their connection on their own, see `onversionchange`. */
export async function deleteLocalDatabase(name: string): Promise<void> {
  const opened = databases.get(name);
  databases.delete(name);
  (await opened)?.close();
  if (typeof window.indexedDB === 'undefined') return;
  await settled(window.indexedDB.deleteDatabase(name));
}

/** Tests open the same database again as a freshly loaded page would. */
export function forgetOpenDatabases(): void {
  databases.clear();
}

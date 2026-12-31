import assert from 'node:assert/strict';
import { IDBFactory, IDBObjectStore } from 'fake-indexeddb';
import { loadProjects, selectPersistenceScope, type StoredProject, type StoredSnapshot } from '../../src/services/persistence/db';
import {
  listPendingLocalProjects,
  markCloudSynced,
  persistProjectState,
  readLocalWorkspace,
  markDeletedHere,
  removeLocalProject,
  wipeLocalCopies,
} from '../../src/services/persistence/projectStore';
import { loadProjectActivityMap, saveProjectActivityMap } from '../../src/services/persistence/activityCache';
import { checkpoint, findRecovery } from '../../src/services/persistence/recovery';
import { forgetOpenDatabases } from '../../src/services/persistence/localDatabase';
import { completeSnapshotBodies, mergeWorkspaces, settleWithin } from '../../src/services/persistence/reconcile';
import { createSuite, isDirectRun } from './helpers';

const snap = (id: string, v: number, html = `<p>${id}</p>`): StoredSnapshot => ({
  id, projectId: 'p1', v, prompt: id, kind: 'saas', time: '10:00', html,
});
const turn = (id: string, role: 'user' | 'assistant' = 'user') => ({ id, role, content: id });
const msg = (id: string, role: 'user' | 'assistant' = 'user') => ({ id, role, text: id, done: true });
const project = (over: Partial<StoredProject> = {}): StoredProject => ({
  id: 'p1', title: 'T', createdAt: 1, updatedAt: 1, liveSnapshotId: null, publishedUrl: null, isPublic: false, ...over,
});

interface Browser {
  data: Map<string, string>;
  /** Opens the storage again as a freshly loaded page would. */
  reload: () => void;
}

/** Runs `fn` with a browser storage; without `indexedDB` it behaves like a private window that has none. */
async function withBrowser(options: { indexedDB: boolean }, fn: (browser: Browser) => Promise<void>): Promise<void> {
  const data = new Map<string, string>();
  const localStorage = {
    get length() {
      return data.size;
    },
    key: (i: number) => [...data.keys()][i] ?? null,
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
    removeItem: (k: string) => void data.delete(k),
  };
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'window');
  Object.defineProperty(globalThis, 'window', {
    value: { localStorage, ...(options.indexedDB ? { indexedDB: new IDBFactory() } : {}) },
    configurable: true,
  });
  forgetOpenDatabases();
  const warn = console.warn;
  console.warn = () => {};
  try {
    selectPersistenceScope({ kind: 'account', userId: 'u1' });
    await fn({ data, reload: forgetOpenDatabases });
  } finally {
    console.warn = warn;
    selectPersistenceScope({ kind: 'locked' });
    forgetOpenDatabases();
    if (previous) Object.defineProperty(globalThis, 'window', previous);
    else Reflect.deleteProperty(globalThis, 'window');
  }
}

const OLD_KEY = 'vorkei_scoped_db::vorkei-account-u1';
const oldCopy = (count: number) =>
  JSON.stringify({
    projects: Object.fromEntries(
      Array.from({ length: count }, (_, i) => [`p${i}`, project({ id: `p${i}`, updatedAt: i + 1, cloudPending: true })]),
    ),
    snapshots: Object.fromEntries(
      Array.from({ length: count }, (_, i) => [`p${i}`, [{ ...snap('v1', 1, `ľščťž ${i}`), projectId: `p${i}` }]]),
    ),
    files: {},
  });

export async function runPersistenceTests() {
  const suite = createSuite('persistence');

  suite.test('a copy loads every lazy version body and is refused when a read fails', async () => {
    const lazy = [snap('a', 1, ''), snap('b', 2, ''), snap('c', 3)];
    const done = await completeSnapshotBodies(lazy, async id => ({ html: `<body>${id}</body>`, sourceFiles: `["${id}"]` }));
    assert.ok(done.ok);
    assert.deepEqual(done.snapshots.map(s => s.html), ['<body>a</body>', '<body>b</body>', '<p>c</p>']);
    assert.deepEqual(done.snapshots.map(s => s.sourceFiles), ['["a"]', '["b"]', undefined]);
    const failed = await completeSnapshotBodies(lazy, async () => {
      throw new Error('offline');
    });
    assert.equal(failed.ok, false);
    const lost = await completeSnapshotBodies(lazy, async id => (id === 'a' ? null : { html: 'x' }));
    assert.ok(lost.ok && lost.missing === 1 && lost.snapshots.every(s => s.html));
  });

  suite.test('offline work wins over an unchanged cloud copy and asks for an upload', () => {
    const merged = mergeWorkspaces(
      {
        project: project({
          liveSnapshotId: 'v2',
          cloudMeta: { title: 'T', isPublic: false, liveSnapshotId: 'v1' },
          conversation: [turn('q1'), turn('a1', 'assistant')],
        }),
        snapshots: [snap('v1', 1), snap('v2', 2)],
      },
      // The cloud may return the two messages of one turn in the wrong order.
      { project: project({ liveSnapshotId: 'v1' }), messages: [msg('a1', 'assistant'), msg('q1')], snapshots: [snap('v1', 1, '')] },
    );
    assert.equal(merged.meta.liveSnapshotId, 'v2');
    assert.deepEqual(merged.snapshots.map(s => [s.id, s.v, s.html]), [['v1', 1, '<p>v1</p>'], ['v2', 2, '<p>v2</p>']]);
    assert.deepEqual(merged.messages.map(m => m.id), ['q1', 'a1']);
    assert.equal(merged.needsPush, true);
    assert.equal(merged.remoteChanged, false);
  });

  suite.test('changes from two devices are joined without losing a version, message or rename', () => {
    const merged = mergeWorkspaces(
      {
        project: project({
          liveSnapshotId: 'mine',
          cloudMeta: { title: 'T', isPublic: false, liveSnapshotId: 'v1' },
          conversation: [turn('q1'), turn('q-mine')],
        }),
        snapshots: [snap('v1', 1), snap('mine', 2)],
      },
      {
        project: project({ title: 'Premenované inde', liveSnapshotId: 'theirs' }),
        messages: [msg('q0'), msg('q1'), msg('q-theirs')],
        snapshots: [snap('v1', 1, ''), snap('theirs', 2, '')],
      },
    );
    assert.deepEqual(merged.snapshots.map(s => [s.id, s.v]), [['v1', 1], ['theirs', 2], ['mine', 3]]);
    assert.deepEqual(merged.messages.map(m => m.id), ['q0', 'q1', 'q-theirs', 'q-mine']);
    assert.equal(merged.meta.title, 'Premenované inde');
    assert.equal(merged.meta.liveSnapshotId, 'mine');
    assert.equal(merged.remoteChanged, true);
  });

  for (const indexedDB of [true, false]) {
    const where = indexedDB ? 'IndexedDB' : 'localStorage when IndexedDB is missing';
    suite.test(`local saves in ${where} stay pending until the cloud confirms exactly that save`, async () => {
      await withBrowser({ indexedDB }, async ({ data, reload }) => {
        const save = (updatedAt: number, snapshots: StoredSnapshot[], expectedVersion: number | null = null) =>
          persistProjectState({ expectedVersion, project: project({ updatedAt }), snapshots, files: [] });
        const meta = { title: 'T', isPublic: false, liveSnapshotId: null };
        assert.equal(await save(10, [snap('v1', 1)]), null);
        assert.equal(await save(20, [snap('v1', 1, ''), snap('v2', 2)]), null);
        assert.equal(data.has(OLD_KEY), !indexedDB);
        reload();
        const stored = await readLocalWorkspace('p1');
        assert.equal(stored?.snapshots[0].html, '<p>v1</p>', 'lazy body must not erase a stored one');
        await markCloudSynced('p1', meta, 10);
        assert.equal((await listPendingLocalProjects()).length, 1, 'an older confirmation must not hide a newer edit');
        await markCloudSynced('p1', meta, 20);
        assert.equal((await listPendingLocalProjects()).length, 0);
        assert.equal((await save(30, [snap('v3', 3)], 10))?.kind, 'conflict', 'another tab saved in the meantime');
        assert.equal((await readLocalWorkspace('p1'))?.project.updatedAt, 20);
        await removeLocalProject('p1');
        assert.equal(await readLocalWorkspace('p1'), null);
      });
    });
  }

  suite.test('what AI did in a project disappears from this browser together with the project', async () => {
    await withBrowser({ indexedDB: true }, async ({ data }) => {
      const steps = [{ id: 's1', kind: 'thought' as const, title: 'Myšlienka', status: 'done' as const, startedAt: 1 }];
      const save = async (id: string) => {
        await persistProjectState({ expectedVersion: null, project: project({ id }), snapshots: [], files: [] });
        assert.ok(saveProjectActivityMap(id, [{ id: 'a1', steps }]));
      };
      await save('gone-local');
      await removeLocalProject('gone-local');
      await save('gone-cloud');
      assert.ok(await markDeletedHere('gone-cloud'));
      assert.deepEqual([...data.keys()], []);

      await save('kept-by-another-account');
      selectPersistenceScope({ kind: 'account', userId: 'u2' });
      await save('p2');
      await wipeLocalCopies();
      assert.deepEqual(await loadProjects(), []);
      assert.deepEqual(loadProjectActivityMap('p2'), {});
      selectPersistenceScope({ kind: 'account', userId: 'u1' });
      assert.equal((await loadProjects()).length, 1);
      assert.equal(loadProjectActivityMap('kept-by-another-account').a1.length, 1);
    });
  });

  suite.test('recovered messages keep their place in the conversation', async () => {
    await withBrowser({ indexedDB: true }, async () => {
      const messages = [{ ...msg('q1'), seq: 11 }, { ...msg('a1', 'assistant'), seq: 12 }];
      checkpoint(
        { projectId: 'p1', projectTitle: 'T', promptDraft: '', isPublic: false, snapshots: [], messages, liveId: null, liveHtml: null },
        true,
      );
      assert.deepEqual(findRecovery('p1')?.changes?.messages?.map(m => m.seq), [11, 12]);
    });
  });

  suite.test('two tabs saving at once cannot both succeed from the same version', async () => {
    await withBrowser({ indexedDB: true }, async () => {
      const save = (updatedAt: number, expectedVersion: number | null) =>
        persistProjectState({ expectedVersion, project: project({ updatedAt }), snapshots: [], files: [] });
      await save(10, null);
      const results = await Promise.all([save(20, 10), save(21, 10)]);
      assert.deepEqual(results.map(r => r?.kind ?? 'ok'), ['ok', 'conflict']);
    });
  });

  suite.test('accounts do not see each other', async () => {
    await withBrowser({ indexedDB: true }, async () => {
      await persistProjectState({ expectedVersion: null, project: project(), snapshots: [snap('v1', 1)], files: [] });
      selectPersistenceScope({ kind: 'account', userId: 'u2' });
      assert.deepEqual(await loadProjects(), []);
      assert.equal(await readLocalWorkspace('p1'), null);
    });
  });

  suite.test('old projects move out of localStorage, and an interrupted move can be repeated', async () => {
    await withBrowser({ indexedDB: true }, async ({ data, reload }) => {
      data.set(OLD_KEY, oldCopy(3));
      // The page closes after the first project was written.
      const put = IDBObjectStore.prototype.put;
      let writes = 0;
      IDBObjectStore.prototype.put = function (...args: Parameters<typeof put>) {
        writes += 1;
        if (writes > 2) throw new DOMException('full', 'QuotaExceededError');
        return put.apply(this, args);
      };
      try {
        assert.equal((await listPendingLocalProjects()).length, 3, 'the old copy stays in use');
        assert.equal(data.get(OLD_KEY), oldCopy(3), 'the old copy is complete');
      } finally {
        IDBObjectStore.prototype.put = put;
      }
      for (let i = 0; i < 2; i++) {
        reload();
        assert.deepEqual((await loadProjects()).map(p => p.id), ['p2', 'p1', 'p0']);
        assert.equal((await readLocalWorkspace('p2'))?.snapshots[0].html, 'ľščťž 2');
        assert.equal(data.has(OLD_KEY), false);
      }
    });
  });

  suite.test('a newer copy in the new storage survives a repeated move', async () => {
    await withBrowser({ indexedDB: true }, async ({ data, reload }) => {
      await persistProjectState({
        expectedVersion: null,
        project: project({ id: 'p0', updatedAt: 99 }),
        snapshots: [snap('new', 2)],
        files: [],
      });
      data.set(OLD_KEY, oldCopy(1));
      reload();
      assert.equal((await readLocalWorkspace('p0'))?.snapshots[0].id, 'new');
      assert.equal(data.has(OLD_KEY), false);
    });
  });

  suite.test('a hanging cloud save stops blocking after the limit', async () => {
    assert.deepEqual(await settleWithin(new Promise(() => {}), 10), { done: false });
    assert.deepEqual(await settleWithin(Promise.resolve(1), 1000), { done: true, value: 1 });
  });

  return suite.run();
}

if (isDirectRun(import.meta.url)) {
  void runPersistenceTests();
}

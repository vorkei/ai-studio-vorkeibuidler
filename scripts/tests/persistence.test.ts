import assert from 'node:assert/strict';
import { selectPersistenceScope, type StoredProject, type StoredSnapshot } from '../../src/services/persistence/db';
import {
  listPendingLocalProjects,
  markCloudSynced,
  persistProjectState,
  readLocalWorkspace,
  removeLocalProject,
} from '../../src/services/persistence/projectStore';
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

async function withLocalStorage(fn: () => Promise<void>): Promise<void> {
  const data = new Map<string, string>();
  const storage = {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
    removeItem: (k: string) => void data.delete(k),
  };
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'window');
  Object.defineProperty(globalThis, 'window', { value: { localStorage: storage }, configurable: true });
  try {
    selectPersistenceScope({ kind: 'account', userId: 'u1' });
    await fn();
  } finally {
    selectPersistenceScope({ kind: 'locked' });
    if (previous) Object.defineProperty(globalThis, 'window', previous);
    else Reflect.deleteProperty(globalThis, 'window');
  }
}

export async function runPersistenceTests() {
  const suite = createSuite('persistence');

  suite.test('a copy loads every lazy version body and is refused when a read fails', async () => {
    const lazy = [snap('a', 1, ''), snap('b', 2, ''), snap('c', 3)];
    const done = await completeSnapshotBodies(lazy, async id => `<body>${id}</body>`);
    assert.ok(done.ok);
    assert.deepEqual(done.snapshots.map(s => s.html), ['<body>a</body>', '<body>b</body>', '<p>c</p>']);
    const failed = await completeSnapshotBodies(lazy, async () => {
      throw new Error('offline');
    });
    assert.equal(failed.ok, false);
    const lost = await completeSnapshotBodies(lazy, async id => (id === 'a' ? null : 'x'));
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

  suite.test('local saves stay pending until the cloud confirms exactly that save', async () => {
    await withLocalStorage(async () => {
      const save = (updatedAt: number, snapshots: StoredSnapshot[]) =>
        persistProjectState({ expectedVersion: null, project: project({ updatedAt }), snapshots, files: [] });
      const meta = { title: 'T', isPublic: false, liveSnapshotId: null };
      assert.equal(await save(10, [snap('v1', 1)]), null);
      assert.equal(await save(20, [snap('v1', 1, ''), snap('v2', 2)]), null);
      assert.equal(readLocalWorkspace('p1')!.snapshots[0].html, '<p>v1</p>', 'lazy body must not erase a stored one');
      markCloudSynced('p1', meta, 10);
      assert.equal(listPendingLocalProjects().length, 1, 'an older confirmation must not hide a newer edit');
      markCloudSynced('p1', meta, 20);
      assert.equal(listPendingLocalProjects().length, 0);
      removeLocalProject('p1');
      assert.equal(readLocalWorkspace('p1'), null);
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

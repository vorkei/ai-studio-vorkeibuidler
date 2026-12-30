import { fork } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { Firestore } from '@google-cloud/firestore';
import { expect, test } from '@playwright/test';
import { createFirestoreStore } from '../server/store.ts';
import { createUsageLimits } from '../server/usageLimits.ts';

/** The server's shared storage against the Firestore emulator. No browser is started. */
process.env.FIRESTORE_EMULATOR_HOST = '127.0.0.1:8085';

const newDb = () =>
  new Firestore({ projectId: 'demo-vorkei-server', databaseId: 'named-db' });

test('a record is written, read, expires and is deleted', async () => {
  const store = createFirestoreStore(newDb());
  const key = `test:${randomUUID()}`;
  expect(await store.get(key)).toBeNull();
  await store.set(key, { expiresAt: Date.now() + 60_000, uid: 'a', recent: [1, 2] });
  expect(await store.get(key)).toMatchObject({ uid: 'a', recent: [1, 2] });
  await store.set(key, { expiresAt: Date.now() - 1, uid: 'a' });
  expect(await store.get(key)).toBeNull();
  await store.set(key, null);
  expect(await store.get(key)).toBeNull();
});

test('only one of many parallel transactions can take a record that works once', async () => {
  const store = createFirestoreStore(newDb());
  const key = `test:${randomUUID()}`;
  await store.set(key, { expiresAt: Date.now() + 60_000 });
  const taken = await Promise.all(
    Array.from({ length: 8 }, () =>
      store.transact([key], ([doc]) => ({ result: doc !== null, writes: { [key]: null } })),
    ),
  );
  expect(taken.filter(Boolean)).toHaveLength(1);
});

test('two server processes together do not exceed the limits', async () => {
  const uid = `user-${randomUUID()}`;
  const run = () =>
    new Promise<string[]>((resolve, reject) => {
      const child = fork(new URL('./usage-worker.ts', import.meta.url), [uid], { execArgv: [] });
      child.once('message', results => resolve(results as string[]));
      child.once('error', reject);
      child.once('exit', code => reject(new Error(`worker skončil s kódom ${code}`)));
    });
  const [first, second] = await Promise.all([run(), run()]);
  const results = [...first, ...second];
  expect(results).toHaveLength(24);
  expect(results.filter(result => result === 'ok')).toHaveLength(7);
  expect(first).toContain('ok');
  expect(second).toContain('ok');

  // A third server sees the same count.
  const limits = createUsageLimits(createFirestoreStore(newDb()), { perMinute: 100, perDay: 7, dailyCostUsd: 100 });
  expect(await limits.admit(uid, 1)).toMatchObject({ ok: false, reason: 'day' });
});

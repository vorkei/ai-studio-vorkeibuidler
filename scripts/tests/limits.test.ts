import assert from 'node:assert/strict';
import type { Firestore } from '@google-cloud/firestore';
import { createFirestoreStore, createMemoryStore, type StoredDoc } from '../../server/store';
import { createUsageLimits, estimateReservation, readUsageConfig, usageCost } from '../../server/usageLimits';
import { createSuite, isDirectRun } from './helpers';

const MINUTE = 60_000;

function setup(over: Partial<{ perMinute: number; perDay: number; dailyCostUsd: number }> = {}) {
  const clock = { now: Date.now() };
  const docs = new Map<string, StoredDoc>();
  const limits = createUsageLimits(
    createMemoryStore(docs),
    { perMinute: 100, perDay: 100, dailyCostUsd: 100, ...over },
    () => clock.now,
  );
  return { limits, clock, docs };
}

export async function runLimitsTests() {
  const suite = createSuite('limits');

  suite.test('an account has a limit per minute and accounts do not share it', async () => {
    const { limits, clock } = setup({ perMinute: 2 });
    assert.equal((await limits.admit('a', 1)).ok, true);
    assert.equal((await limits.admit('a', 1)).ok, true);
    assert.deepEqual(await limits.admit('a', 1), { ok: false, reason: 'minute' });
    assert.equal((await limits.admit('b', 1)).ok, true);
    clock.now += MINUTE + 1;
    assert.equal((await limits.admit('a', 1)).ok, true);
  });

  suite.test('an account has a daily limit that starts again the next day', async () => {
    const { limits, clock } = setup({ perDay: 3 });
    for (let i = 0; i < 3; i++) assert.equal((await limits.admit('a', 1)).ok, true);
    assert.deepEqual(await limits.admit('a', 1), { ok: false, reason: 'day' });
    clock.now += 24 * 60 * MINUTE;
    assert.equal((await limits.admit('a', 1)).ok, true);
  });

  suite.test('the account sees how many requests it has left today', async () => {
    const { limits, clock } = setup({ perDay: 3 });
    const before = await limits.today('a');
    assert.deepEqual([before.limit, before.remaining], [3, 3]);
    assert.equal(new Date(before.resetsAt).toISOString().slice(11), '00:00:00.000Z');
    assert.ok(before.resetsAt > clock.now);
    await limits.admit('a', 1);
    assert.equal((await limits.today('a')).remaining, 2);
    assert.equal((await limits.today('b')).remaining, 3);
    clock.now = before.resetsAt;
    assert.equal((await limits.today('a')).remaining, 3);
  });

  suite.test('all accounts share the daily cost, counted before the call and corrected after it', async () => {
    const { limits } = setup({ dailyCostUsd: 1 });
    const first = await limits.admit('a', 600_000);
    assert.ok(first.ok);
    assert.deepEqual(await limits.admit('b', 600_000), { ok: false, reason: 'cost' });
    await limits.settle(first.reservation, 100_000);
    assert.equal((await limits.admit('b', 600_000)).ok, true);
    assert.deepEqual(await limits.admit('c', 600_000), { ok: false, reason: 'cost' });
  });

  suite.test('a refused request is not counted, and a call that never started is given back', async () => {
    const { limits } = setup({ perDay: 1, dailyCostUsd: 1 });
    assert.deepEqual(await limits.admit('a', 2_000_000), { ok: false, reason: 'cost' });
    const admitted = await limits.admit('a', 1_000_000);
    assert.ok(admitted.ok);
    await limits.release(admitted.reservation);
    assert.equal((await limits.admit('a', 1_000_000)).ok, true);
  });

  suite.test('the stored records contain no account id', async () => {
    const { limits, docs } = setup();
    await limits.admit('uid-tajny-123', 1);
    assert.ok(!JSON.stringify([...docs]).includes('uid-tajny-123'));
  });

  suite.test('the price follows the tokens that Google reports, and the reservation covers the worst case', () => {
    // 1.50 USD input, 7.50 USD output including thinking, 0.075 USD cached, per million tokens.
    assert.equal(
      usageCost({ total_input_tokens: 1_000_000, total_cached_tokens: 0, total_output_tokens: 0 }),
      1_500_000,
    );
    assert.equal(usageCost({ total_input_tokens: 1_000_000, total_cached_tokens: 1_000_000 }), 75_000);
    assert.equal(usageCost({ total_output_tokens: 1000, total_thought_tokens: 1000 }), 15_000);
    assert.equal(usageCost(undefined), null);
    assert.ok(estimateReservation(0, 0) >= 65_536 * 7.5);
    assert.ok(estimateReservation(500_000, 2) > estimateReservation(0, 2));
  });

  suite.test('the limits come from the environment and a wrong value is an error', () => {
    assert.deepEqual(readUsageConfig({}), { perMinute: 20, perDay: 50, dailyCostUsd: 10 });
    assert.deepEqual(readUsageConfig({ DAILY_REQUESTS_PER_ACCOUNT: '5', DAILY_COST_LIMIT_USD: '2.5' }), {
      perMinute: 20,
      perDay: 5,
      dailyCostUsd: 2.5,
    });
    for (const value of ['abc', '-1', 'Infinity']) {
      assert.throws(() => readUsageConfig({ DAILY_REQUESTS_PER_ACCOUNT: value }), /DAILY_REQUESTS_PER_ACCOUNT/);
      assert.throws(() => readUsageConfig({ DAILY_COST_LIMIT_USD: value }), /DAILY_COST_LIMIT_USD/);
    }
  });

  // Many requests at once make Firestore close a waiting transaction; its library gives up on that answer.
  const closing = (times: number, message = '3 INVALID_ARGUMENT: Transaction is invalid or closed.') => {
    const calls = { count: 0 };
    const db = {
      collection: () => ({ doc: (key: string) => ({ key }) }),
      runTransaction: async (run: (tx: unknown) => Promise<unknown>) => {
        calls.count += 1;
        const result = await run({ get: async () => ({ data: () => undefined }), set: () => {}, delete: () => {} });
        if (calls.count <= times) throw Object.assign(new Error(message), { code: 3 });
        return result;
      },
    } as unknown as Firestore;
    return { store: createFirestoreStore(db), calls };
  };

  suite.test('a transaction that Firestore closed runs again', async () => {
    const { store, calls } = closing(2);
    assert.equal(await store.transact(['a'], () => ({ result: 'ok' })), 'ok');
    assert.equal(calls.count, 3);
  });

  suite.test('a transaction does not run again forever, nor after another error', async () => {
    const forever = closing(Infinity);
    await assert.rejects(forever.store.transact(['a'], () => ({ result: 'ok' })), /invalid or closed/);
    assert.ok(forever.calls.count <= 10);
    const wrong = closing(Infinity, '3 INVALID_ARGUMENT: Property is too long.');
    await assert.rejects(wrong.store.transact(['a'], () => ({ result: 'ok' })), /too long/);
    assert.equal(wrong.calls.count, 1);
  });

  suite.test('one server does not compete with itself for the same record', async () => {
    let open = 0;
    let most = 0;
    const db = {
      collection: () => ({ doc: (key: string) => ({ key }) }),
      runTransaction: async (run: (tx: unknown) => Promise<unknown>) => {
        most = Math.max(most, ++open);
        await new Promise(resolve => setTimeout(resolve, 2));
        open -= 1;
        return run({ get: async () => ({ data: () => undefined }), set: () => {}, delete: () => {} });
      },
    } as unknown as Firestore;
    const store = createFirestoreStore(db);
    const run = (keys: string[]) => store.transact(keys, () => ({ result: keys[0] }));
    assert.deepEqual(await Promise.all([run(['a', 'cost']), run(['b', 'cost']), run(['cost'])]), ['a', 'b', 'cost']);
    assert.equal(most, 1);
    // A failed one does not stop the next, and different records do not wait for each other.
    const failed = store.transact(['a'], () => {
      throw new Error('zlé');
    });
    await Promise.all([assert.rejects(failed, /zlé/), run(['a']), run(['b'])]);
    assert.equal(most, 2);
  });

  return suite.run();
}

if (isDirectRun(import.meta.url)) {
  void runLimitsTests();
}

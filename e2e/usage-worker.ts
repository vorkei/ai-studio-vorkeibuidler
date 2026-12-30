import { Firestore } from '@google-cloud/firestore';
import { createFirestoreStore } from '../server/store.ts';
import { createUsageLimits } from '../server/usageLimits.ts';

/** One server process of the test in server-store.spec.ts: 12 requests of one account at once. */
const db = new Firestore({ projectId: 'demo-vorkei-server', databaseId: 'named-db' });
const limits = createUsageLimits(createFirestoreStore(db), { perMinute: 100, perDay: 20, dailyCostUsd: 100 });
// Both processes connect first and start together.
await limits.today(process.argv[2]);
await new Promise(resolve => {
  process.once('message', resolve);
  process.send?.('ready');
});
const results = await Promise.all(
  Array.from({ length: 12 }, () => limits.admit(process.argv[2], 1)),
);
process.send?.(results.map(result => (result.ok ? 'ok' : result.reason)), () => process.exit(0));

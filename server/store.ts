import { Firestore } from '@google-cloud/firestore';
import firebaseConfig from '../firebase-applet-config.json' with { type: 'json' };

/** `expiresAt` (milliseconds) is required: an expired record counts as missing. */
export type StoredDoc = { expiresAt: number } & Record<string, string | number | boolean | null | number[]>;

export interface Decision<T> {
  result: T;
  writes?: Record<string, StoredDoc | null>;
}

export interface ServerStore {
  get(key: string): Promise<StoredDoc | null>;
  /** `null` deletes the record. */
  set(key: string, doc: StoredDoc | null): Promise<void>;
  /**
   * Reads the records and applies the writes as one step, also between several running servers.
   * `decide` can run more than once, so it must not have side effects.
   */
  transact<T>(keys: string[], decide: (docs: Array<StoredDoc | null>) => Decision<T>): Promise<T>;
}

/** For development and tests. Everything is lost on restart and nothing is shared between servers. */
export function createMemoryStore(docs = new Map<string, StoredDoc>()): ServerStore {
  const read = (key: string) => {
    const doc = docs.get(key);
    if (doc && doc.expiresAt > Date.now()) return structuredClone(doc);
    docs.delete(key);
    return null;
  };
  const write = (key: string, doc: StoredDoc | null) => {
    if (doc) docs.set(key, structuredClone(doc));
    else docs.delete(key);
    if (docs.size > 1000) for (const old of docs.keys()) read(old);
  };
  return {
    get: async key => read(key),
    set: async (key, doc) => write(key, doc),
    transact: async (keys, decide) => {
      const { result, writes } = decide(keys.map(read));
      for (const [key, doc] of Object.entries(writes ?? {})) write(key, doc);
      return result;
    },
  };
}

/**
 * Firestore can close a transaction that waited too long for others. Nothing was written, but the library
 * repeats only "transaction has expired" and passes this answer on as an error.
 */
const isClosedTransaction = (error: unknown) =>
  error instanceof Error &&
  'code' in error &&
  error.code === 3 &&
  /transaction (is|has|was)\b.*\b(invalid|closed|expired)/i.test(error.message);

const CLOSED_TRANSACTION_ATTEMPTS = 5;

async function repeatClosedTransaction<T>(run: () => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await run();
    } catch (error) {
      if (attempt >= CLOSED_TRANSACTION_ATTEMPTS || !isClosedTransaction(error)) throw error;
      await new Promise(resolve => setTimeout(resolve, Math.random() * 100 * 2 ** attempt));
    }
  }
}

/**
 * Transactions of this server that share a record run one after another. Every AI request touches the
 * common daily cost, and many transactions on one record only wait for each other's locks.
 */
function createTurns() {
  const last = new Map<string, Promise<void>>();
  return <T>(keys: string[], run: () => Promise<T>): Promise<T> => {
    const job = Promise.all(keys.map(key => last.get(key))).then(run);
    const done: Promise<void> = job.then(() => {}, () => {}).then(() => {
      for (const key of keys) if (last.get(key) === done) last.delete(key);
    });
    for (const key of keys) last.set(key, done);
    return job;
  };
}

export const SERVER_COLLECTION = 'serverState';

/**
 * Shared by all running servers. The browser has no access: firestore.rules have no rule for this
 * collection. `ttl` lets Firestore delete old records on its own once a TTL policy is switched on.
 */
export function createFirestoreStore(
  db = new Firestore({
    projectId: firebaseConfig.projectId,
    databaseId: firebaseConfig.firestoreDatabaseId,
  }),
): ServerStore {
  const ref = (key: string) => db.collection(SERVER_COLLECTION).doc(key);
  const parse = (data: FirebaseFirestore.DocumentData | undefined): StoredDoc | null => {
    if (!data || !(data['expiresAt'] > Date.now())) return null;
    const { ttl: _ttl, ...doc } = data;
    return doc as StoredDoc;
  };
  const inTurn = createTurns();
  const withTtl = (doc: StoredDoc) => ({ ...doc, ttl: new Date(doc.expiresAt) });
  return {
    get: async key => parse((await ref(key).get()).data()),
    set: async (key, doc) => {
      await (doc ? ref(key).set(withTtl(doc)) : ref(key).delete());
    },
    transact: (keys, decide) =>
      inTurn(keys, () => repeatClosedTransaction(() =>
        db.runTransaction(async tx => {
          const snapshots = await Promise.all(keys.map(key => tx.get(ref(key))));
          const { result, writes } = decide(snapshots.map(snapshot => parse(snapshot.data())));
          for (const [key, doc] of Object.entries(writes ?? {})) {
            if (doc) tx.set(ref(key), withTtl(doc));
            else tx.delete(ref(key));
          }
          return result;
        }, { maxAttempts: 10 }))),
  };
}

export type ServerStoreKind = 'firestore' | 'memory';

/** Production keeps its records in Firestore unless the operator says otherwise. */
export function serverStoreKind(env: NodeJS.ProcessEnv = process.env): ServerStoreKind {
  const chosen = env['SERVER_STORE']?.trim();
  if (chosen === 'firestore' || chosen === 'memory') return chosen;
  return env['NODE_ENV'] === 'production' ? 'firestore' : 'memory';
}

let current: ServerStore | null = null;

export function getServerStore(): ServerStore {
  return (current ??= serverStoreKind() === 'firestore' ? createFirestoreStore() : createMemoryStore());
}

/** Used only by the test suite. */
export function setServerStore(store: ServerStore): void {
  current = store;
}

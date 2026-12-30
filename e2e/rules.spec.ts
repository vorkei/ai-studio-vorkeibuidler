import { readFileSync } from 'node:fs';
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import { test } from '@playwright/test';
import {
  Bytes,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
  type Firestore,
} from 'firebase/firestore';

/**
 * Runs firestore.rules in the emulator: the 16 attacks from security_spec.md
 * and the operations the owner needs. No browser is started.
 */
test.describe.configure({ mode: 'serial' });

let env: RulesTestEnvironment;

test.beforeAll(async () => {
  env = await initializeTestEnvironment({
    // A project of its own, so the data of the browser tests stays untouched.
    projectId: 'demo-vorkei-rules',
    firestore: {
      host: '127.0.0.1',
      port: 8085,
      rules: readFileSync(process.env.RULES_FILE ?? 'firestore.rules', 'utf8'),
    },
  });
});
test.beforeEach(() => env.clearFirestore());
test.afterAll(() => env.cleanup());

const as = (uid: string, verified = true) =>
  env.authenticatedContext(uid, { email: `${uid}@example.com`, email_verified: verified }).firestore() as unknown as Firestore;
const anonymous = () => env.unauthenticatedContext().firestore() as unknown as Firestore;

const now = () => serverTimestamp();
const P = 'users/u1/projects/p1';

const project = (extra: object = {}) => ({
  id: 'p1', ownerId: 'u1', title: 'Projekt', isPublic: false, createdAt: now(), updatedAt: now(), ...extra,
});
const message = (extra: object = {}) => ({
  id: 'm1', projectId: 'p1', ownerId: 'u1', role: 'user', content: 'Ahoj', createdAt: now(), ...extra,
});
const snapshot = (extra: object = {}) => ({
  id: 's1', projectId: 'p1', ownerId: 'u1', v: 1, prompt: 'Zadanie', kind: 'saas', time: '10:00', pinned: false,
  createdAt: now(), ...extra,
});
const body = (extra: object = {}) => ({
  id: 's1', projectId: 'p1', ownerId: 'u1', html: '<!doctype html>', createdAt: now(), ...extra,
});
const profile = (extra: object = {}) => ({
  uid: 'u1', email: 'u1@example.com', displayName: 'U1', createdAt: now(), updatedAt: now(), ...extra,
});
const draft = (extra: object = {}) => ({
  ownerScope: 'u1', projectId: 'p1', projectTitle: 'Projekt', promptDraft: 'Koncept', schemaVersion: 1,
  savedAt: now(), ...extra,
});

/** Stores a complete project of u1 without asking the rules. */
async function seed(projectExtra: object = {}) {
  await env.withSecurityRulesDisabled(async context => {
    const db = context.firestore() as unknown as Firestore;
    await setDoc(doc(db, P), project(projectExtra));
    await setDoc(doc(db, `${P}/messages/m1`), message());
    await setDoc(doc(db, `${P}/snapshots/s1`), snapshot());
    await setDoc(doc(db, `${P}/snapshotBodies/s1`), body());
    await setDoc(doc(db, 'users/u1/private/profile'), profile());
    await setDoc(doc(db, 'users/u1/drafts/current'), draft());
  });
}

const owned = (db: Firestore, path: string) =>
  getDocs(query(collection(db, path), where('ownerId', '==', 'u1')));

test.describe('útoky zo security_spec.md sú odmietnuté', () => {
  test('1. čítanie bez prihlásenia', async () => {
    await seed();
    await assertFails(getDoc(doc(anonymous(), P)));
    await assertFails(owned(anonymous(), 'users/u1/projects'));
  });

  test('2. cudzí profil', async () => {
    await seed();
    await assertFails(getDoc(doc(as('u2'), 'users/u1/private/profile')));
    await assertFails(getDocs(collection(as('u1'), 'users/u1/private')));
  });

  test('3. neoverený e-mail', async () => {
    await assertFails(setDoc(doc(as('u1', false), P), project()));
    await seed();
    await assertFails(getDoc(doc(as('u1', false), P)));
  });

  test('4. podvrhnutý vlastník', async () => {
    await assertFails(setDoc(doc(as('u1'), P), project({ ownerId: 'u2' })));
    await assertFails(setDoc(doc(as('u2'), P), project()));
    await assertFails(setDoc(doc(as('u2'), P), project({ ownerId: 'u2' })));
  });

  test('5. pole navyše', async () => {
    await assertFails(setDoc(doc(as('u1'), P), project({ isAdmin: true })));
  });

  test('6. neplatné ID dokumentu', async () => {
    await assertFails(setDoc(doc(as('u1'), 'users/u1/projects/zlé id'), project({ id: 'zlé id' })));
    const long = 'a'.repeat(129);
    await assertFails(setDoc(doc(as('u1'), `users/u1/projects/${long}`), project({ id: long })));
  });

  test('7. podvrhnutý čas', async () => {
    const past = Timestamp.fromMillis(1_000);
    await assertFails(setDoc(doc(as('u1'), P), project({ createdAt: past })));
    await assertFails(setDoc(doc(as('u1'), P), project({ updatedAt: past })));
    await seed();
    await assertFails(setDoc(doc(as('u1'), `${P}/messages/m2`), message({ id: 'm2', createdAt: past })));
    await assertFails(setDoc(doc(as('u1'), `${P}/snapshots/s2`), snapshot({ id: 's2', createdAt: past })));
    await assertFails(setDoc(doc(as('u1'), `${P}/snapshotBodies/s2`), body({ id: 's2', createdAt: past })));
  });

  test('8. zmena nemenných polí', async () => {
    await seed();
    const db = as('u1');
    await assertFails(updateDoc(doc(db, P), { ownerId: 'u2', updatedAt: now() }));
    await assertFails(updateDoc(doc(db, P), { createdAt: now(), updatedAt: now() }));
    await assertFails(updateDoc(doc(db, `${P}/messages/m1`), { role: 'system' }));
    await assertFails(updateDoc(doc(db, `${P}/snapshots/s1`), { v: 2 }));
    await assertFails(updateDoc(doc(db, 'users/u1/private/profile'), { createdAt: now(), updatedAt: now() }));
  });

  test('9. príliš dlhé hodnoty', async () => {
    await seed();
    const db = as('u1');
    await assertFails(updateDoc(doc(db, P), { title: 'x'.repeat(500), updatedAt: now() }));
    await assertFails(setDoc(doc(db, 'users/u1/drafts/current'), draft({ promptDraft: 'x'.repeat(120_001) })));
    await assertFails(setDoc(doc(db, `${P}/messages/m2`), message({ id: 'm2', content: 'x'.repeat(120_001) })));
    await assertFails(setDoc(doc(db, `${P}/snapshots/s2`), snapshot({ id: 's2', prompt: 'x'.repeat(24_001) })));
  });

  test('10. správa a verzia bez projektu', async () => {
    const db = as('u1');
    await assertFails(setDoc(doc(db, `${P}/messages/m1`), message()));
    await assertFails(setDoc(doc(db, `${P}/snapshots/s1`), snapshot()));
    await assertFails(setDoc(doc(db, `${P}/snapshotBodies/s1`), body()));
  });

  test('11. cudzí koncept', async () => {
    await seed();
    await assertFails(getDoc(doc(as('u2'), 'users/u1/drafts/current')));
    await assertFails(getDocs(collection(as('u2'), 'users/u1/drafts')));
  });

  test('12. priveľké HTML a záporná verzia', async () => {
    await seed();
    const db = as('u1');
    await assertFails(setDoc(doc(db, `${P}/snapshotBodies/s2`), body({ id: 's2', html: 'x'.repeat(921_601) })));
    await assertFails(setDoc(doc(db, `${P}/snapshotBodies/s2`), body({ id: 's2', files: 'x'.repeat(921_601) })));
    await assertFails(setDoc(doc(db, `${P}/snapshotBodies/s2`), body({ id: 's2', gz: 'text' })));
    await assertFails(setDoc(doc(db, `${P}/snapshots/s2`), snapshot({ id: 's2', v: -1 })));
  });

  test('13. HTML priamo vo verzii', async () => {
    await seed();
    await assertFails(setDoc(doc(as('u1'), `${P}/snapshots/s2`), snapshot({ id: 's2', html: '<p>x</p>' })));
  });

  test('14. zoznam konceptov ani pre vlastníka', async () => {
    await seed();
    await assertFails(getDocs(collection(as('u1'), 'users/u1/drafts')));
  });

  test('15. cudzí projekt ani pri isPublic', async () => {
    await seed({ isPublic: true });
    const other = as('u2');
    await assertFails(getDoc(doc(other, P)));
    await assertFails(owned(other, 'users/u1/projects'));
    for (const name of ['messages', 'snapshots', 'snapshotBodies']) {
      await assertFails(owned(other, `${P}/${name}`));
      await assertFails(getDoc(doc(other, `${P}/${name}/${name === 'messages' ? 'm1' : 's1'}`)));
    }
  });

  test('16. prepísanie uloženého tela verzie', async () => {
    await seed();
    await assertFails(updateDoc(doc(as('u1'), `${P}/snapshotBodies/s1`), { html: '<p>iné</p>' }));
  });

  test('cudzí účet nič nezmaže ani nezapíše', async () => {
    await seed();
    const other = as('u2');
    // Not even whether a document exists.
    await assertFails(getDoc(doc(other, 'users/u1/projects/neexistuje')));
    await assertFails(deleteDoc(doc(other, `${P}/snapshotBodies/neexistuje`)));
    for (const path of [
      P,
      `${P}/messages/m1`,
      `${P}/snapshots/s1`,
      `${P}/snapshotBodies/s1`,
      'users/u1/private/profile',
      'users/u1/drafts/current',
    ]) {
      await assertFails(deleteDoc(doc(other, path)));
    }
    await assertFails(updateDoc(doc(other, P), { title: 'Moje', updatedAt: now() }));
    await assertFails(updateDoc(doc(other, `${P}/messages/m1`), { content: 'Moje' }));
    await assertFails(updateDoc(doc(other, `${P}/snapshots/s1`), { pinned: true }));
    await assertFails(setDoc(doc(other, `${P}/messages/m2`), message({ id: 'm2' })));
    await assertFails(setDoc(doc(other, `${P}/snapshots/s2`), snapshot({ id: 's2' })));
    await assertFails(setDoc(doc(other, `${P}/snapshotBodies/s2`), body({ id: 's2' })));
    await assertFails(updateDoc(doc(other, 'users/u1/private/profile'), { displayName: 'X', updatedAt: now() }));
    await assertFails(setDoc(doc(other, 'users/u1/drafts/current'), draft()));
    await assertFails(setDoc(doc(other, 'users/u3/private/profile'), profile({ uid: 'u3' })));
    await assertFails(setDoc(doc(other, 'users/u3/drafts/current'), draft({ ownerScope: 'u3' })));
    await assertFails(setDoc(doc(other, 'inde/dokument'), { a: 1 }));
    await assertFails(getDoc(doc(other, 'inde/dokument')));
  });
});

test.describe('vlastník môže pracovať', () => {
  test('uloží celý projekt naraz a prečíta ho', async () => {
    const db = as('u1');
    const batch = writeBatch(db);
    batch.set(doc(db, P), project());
    batch.set(doc(db, `${P}/messages/m1`), message());
    batch.set(doc(db, `${P}/snapshots/s1`), snapshot());
    batch.set(doc(db, `${P}/snapshotBodies/s1`), body());
    await assertSucceeds(batch.commit());
    await assertSucceeds(getDoc(doc(db, P)));
    await assertSucceeds(owned(db, 'users/u1/projects'));
    await assertSucceeds(
      getDocs(query(collection(db, `${P}/messages`), where('ownerId', '==', 'u1'), orderBy('createdAt'))),
    );
    await assertSucceeds(owned(db, `${P}/snapshots`));
    await assertSucceeds(owned(db, `${P}/snapshotBodies`));
    await assertSucceeds(getDoc(doc(db, `${P}/snapshotBodies/s1`)));
  });

  test('zistí, že projekt neexistuje', async () => {
    const db = as('u1');
    for (const path of [P, `${P}/messages/m1`, `${P}/snapshots/s1`, `${P}/snapshotBodies/s1`, 'users/u1/private/profile', 'users/u1/drafts/current']) {
      await assertSucceeds(getDoc(doc(db, path)));
    }
  });

  test('premenuje projekt, pripne verziu a doplní správu', async () => {
    await seed();
    const db = as('u1');
    await assertSucceeds(updateDoc(doc(db, P), { title: 'Nový názov', liveSnapshotId: 's1', updatedAt: now() }));
    await assertSucceeds(updateDoc(doc(db, `${P}/snapshots/s1`), { pinned: true, prompt: 'Iný názov' }));
    await assertSucceeds(updateDoc(doc(db, `${P}/messages/m1`), { content: 'Dlhšia odpoveď' }));
  });

  test('uloží a zmení profil aj koncept', async () => {
    const db = as('u1');
    await assertSucceeds(setDoc(doc(db, 'users/u1/private/profile'), profile()));
    await assertSucceeds(updateDoc(doc(db, 'users/u1/private/profile'), { displayName: 'Nové', updatedAt: now() }));
    await assertSucceeds(setDoc(doc(db, 'users/u1/drafts/current'), draft()));
    await assertSucceeds(updateDoc(doc(db, 'users/u1/drafts/current'), { promptDraft: 'Iné', savedAt: now() }));
  });

  test('uloží najdlhšie zadanie, odpoveď aj poznámku so samou diakritikou', async () => {
    await seed();
    const db = as('u1');
    const sk = (length: number) => 'ľščťžýáíéúäôňďŕ'.repeat(Math.ceil(length / 15)).slice(0, length);
    await assertSucceeds(setDoc(doc(db, `${P}/messages/m2`), message({ id: 'm2', content: sk(7_999), seq: 5 })));
    await assertSucceeds(setDoc(doc(db, `${P}/messages/m3`), message({ id: 'm3', role: 'assistant', content: sk(40_000) })));
    // Three bytes per character are the worst case, whichever way the rules count the length.
    await assertSucceeds(setDoc(doc(db, `${P}/messages/m4`), message({ id: 'm4', content: '€'.repeat(40_000) })));
    await assertSucceeds(setDoc(doc(db, `${P}/snapshots/s2`), snapshot({ id: 's2', prompt: '€'.repeat(8_000) })));
    await assertSucceeds(updateDoc(doc(db, `${P}/snapshots/s1`), { prompt: sk(8_000) }));
    await assertSucceeds(setDoc(doc(db, 'users/u1/drafts/current'), draft({ promptDraft: sk(40_000) })));
  });

  test('uloží verziu s viacerými súbormi aj zbalenú', async () => {
    await seed();
    const db = as('u1');
    await assertSucceeds(setDoc(doc(db, `${P}/snapshotBodies/s2`), body({ id: 's2', files: '[]' })));
    const gz = Bytes.fromUint8Array(new Uint8Array(1_000));
    await assertSucceeds(setDoc(doc(db, `${P}/snapshotBodies/s3`), body({ id: 's3', html: '', gz })));
    await assertFails(setDoc(doc(db, `${P}/messages/m2`), message({ id: 'm2', seq: 'prvá' })));
  });

  test('zmazaný projekt už nikto nenahrá späť', async () => {
    await seed();
    const db = as('u1');
    const mark = { id: 'p1', ownerId: 'u1', deviceId: 'zariadenie-1', deletedAt: now() };
    const path = 'users/u1/deletedProjects/p1';
    await assertFails(setDoc(doc(as('u2'), path), { ...mark, ownerId: 'u2' }));
    await assertFails(setDoc(doc(as('u1', false), path), mark));
    await assertFails(setDoc(doc(db, path), { ...mark, extra: true }));
    await assertFails(setDoc(doc(db, path), { ...mark, deletedAt: Timestamp.fromMillis(1_000) }));
    await assertSucceeds(setDoc(doc(db, path), mark));
    // An interrupted deletion runs again.
    await assertSucceeds(setDoc(doc(db, path), mark));
    await assertFails(getDoc(doc(as('u2'), path)));
    await assertSucceeds(getDoc(doc(db, path)));

    await assertFails(updateDoc(doc(db, P), { title: 'Späť', updatedAt: now() }));
    await assertFails(setDoc(doc(db, `${P}/messages/m2`), message({ id: 'm2' })));
    await assertSucceeds(deleteDoc(doc(db, P)));
    await assertFails(setDoc(doc(db, P), project()));
    await assertSucceeds(setDoc(doc(db, 'users/u1/projects/p2'), project({ id: 'p2' })));
  });

  test('zmaže všetko svoje', async () => {
    await seed();
    const db = as('u1');
    for (const path of [`${P}/snapshotBodies/s1`, `${P}/snapshots/s1`, `${P}/messages/m1`, P, 'users/u1/drafts/current', 'users/u1/private/profile']) {
      await assertSucceeds(deleteDoc(doc(db, path)));
    }
  });
});

test('záznamy servera sú pre prehliadač zatvorené', async () => {
  await env.withSecurityRulesDisabled(async context => {
    await context.firestore().doc('serverState/usage:x').set({ requests: 1, uid: 'u1' });
  });
  for (const db of [as('u1'), anonymous()]) {
    await assertFails(getDoc(doc(db, 'serverState/usage:x')));
    await assertFails(getDocs(collection(db, 'serverState')));
    await assertFails(setDoc(doc(db, 'serverState/usage:x'), { requests: 0 }));
    await assertFails(deleteDoc(doc(db, 'serverState/usage:x')));
  }
});

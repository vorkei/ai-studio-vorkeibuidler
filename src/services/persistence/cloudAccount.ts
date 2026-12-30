import {
  collection,
  deleteDoc,
  doc,
  documentId,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  startAfter,
  where,
  type DocumentData,
  type DocumentReference,
  type QueryDocumentSnapshot,
} from 'firebase/firestore';
import { db } from '../../lib/firestore';
import { deleteCloudProject, mapProjectDoc, refusedButGone, toMillis } from './cloudStore';
import type { StoredProject } from './db';

const PAGE = 100;

async function listOwned(uid: string, name: 'projects' | 'deletedProjects'): Promise<Array<QueryDocumentSnapshot<DocumentData>>> {
  const found: Array<QueryDocumentSnapshot<DocumentData>> = [];
  for (;;) {
    const last = found.at(-1);
    const page = await getDocs(
      query(
        collection(db, 'users', uid, name),
        where('ownerId', '==', uid),
        orderBy(documentId()),
        ...(last ? [startAfter(last)] : []),
        limit(PAGE),
      ),
    );
    found.push(...page.docs);
    if (page.docs.length < PAGE) return found;
  }
}

/** Times become readable; everything else stays as it is stored. */
const readable = (data: DocumentData | undefined) =>
  data &&
  Object.fromEntries(
    Object.entries(data).map(([key, value]) => [key, key.endsWith('At') ? new Date(toMillis(value)).toISOString() : value]),
  );

export const listAllCloudProjects = async (uid: string): Promise<StoredProject[]> =>
  (await listOwned(uid, 'projects')).map(mapProjectDoc);

/** What the cloud keeps about the account besides its projects. */
export async function loadAccountRecords(uid: string) {
  const [profile, draft, deleted] = await Promise.all([
    getDoc(doc(db, 'users', uid, 'private', 'profile')),
    getDoc(doc(db, 'users', uid, 'drafts', 'current')),
    listOwned(uid, 'deletedProjects'),
  ]);
  return {
    profile: readable(profile.data()) ?? null,
    draft: readable(draft.data()) ?? null,
    deletedProjects: deleted.map(item => readable(item.data())),
  };
}

async function remove(ref: DocumentReference): Promise<void> {
  try {
    await deleteDoc(ref);
  } catch (error) {
    if (!(await refusedButGone(error, ref))) throw error;
  }
}

/**
 * Deletes everything the cloud keeps about the account. It can stop anywhere and be run again: the marks
 * of deleted projects go last, and a project with a mark is cleaned once more.
 */
export async function deleteAllCloudData(uid: string): Promise<void> {
  const ids = [...(await listOwned(uid, 'projects')), ...(await listOwned(uid, 'deletedProjects'))].map(item => item.id);
  for (const id of new Set(ids)) await deleteCloudProject(uid, id);
  await remove(doc(db, 'users', uid, 'drafts', 'current'));
  await remove(doc(db, 'users', uid, 'private', 'profile'));
  for (const mark of await listOwned(uid, 'deletedProjects')) await remove(mark.ref);
}

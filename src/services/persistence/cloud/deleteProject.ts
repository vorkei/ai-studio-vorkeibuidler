import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { db } from '../../../lib/firestore';
import { handleFirestoreError, OperationType } from '../../../lib/firestoreError';
import { FIRESTORE_LIMITS } from './types';
import { isSafeDocId, isPermissionDeniedError, refusedButGone } from './common';
import { clearProjectSyncCache } from './syncCache';

/** How many times a refused batch is put together again before the deletion gives up. */
const DELETE_REFUSALS_MAX = 5;

/**
 * The rules refuse to delete what no longer exists, and one such document stops its whole batch. That happens
 * when an earlier interrupted deletion, another tab or another device was faster, so a refused batch is
 * put together again from what is really left.
 */
async function deleteSubcollectionInBatches(
  uid: string,
  projectId: string,
  subcollectionName: 'messages' | 'snapshots' | 'snapshotBodies',
): Promise<void> {
  const colRef = collection(db, 'users', uid, 'projects', projectId, subcollectionName);
  let refusals = 0;
  while (true) {
    const snap = await getDocs(
      query(colRef, where('ownerId', '==', uid), limit(FIRESTORE_LIMITS.DELETE_CHUNK_DOCS)),
    );
    if (snap.empty) break;
    const batch = writeBatch(db);
    snap.docs.forEach(item => batch.delete(item.ref));
    try {
      await batch.commit();
    } catch (error) {
      refusals += 1;
      if (!isPermissionDeniedError(error) || refusals >= DELETE_REFUSALS_MAX) throw error;
      continue;
    }
    if (snap.docs.length < FIRESTORE_LIMITS.DELETE_CHUNK_DOCS) break;
  }
}

export async function isDeletedCloudProject(uid: string, projectId: string): Promise<boolean> {
  return (await getDoc(doc(db, 'users', uid, 'deletedProjects', projectId))).exists();
}

const DEVICE_ID_KEY = 'vorkei_device_id';

/** A random id of this browser; it says nothing about the person. */
function deviceId(): string {
  try {
    const stored = window.localStorage.getItem(DEVICE_ID_KEY);
    if (stored && isSafeDocId(stored)) return stored;
    const created = crypto.randomUUID();
    window.localStorage.setItem(DEVICE_ID_KEY, created);
    return created;
  } catch {
    return 'unknown';
  }
}

/**
 * Deletes a project with everything in it. A mark is written first: from then on no device can upload
 * the project again, and the deletion can be repeated when it stops in the middle.
 */
export async function deleteCloudProject(uid: string, projectId: string): Promise<void> {
  if (!isSafeDocId(uid) || !isSafeDocId(projectId)) return;
  const path = `users/${uid}/projects/${projectId}`;
  try {
    await setDoc(doc(db, 'users', uid, 'deletedProjects', projectId), {
      id: projectId,
      ownerId: uid,
      deviceId: deviceId(),
      deletedAt: serverTimestamp(),
    });
    await Promise.all([
      deleteSubcollectionInBatches(uid, projectId, 'messages'),
      deleteSubcollectionInBatches(uid, projectId, 'snapshots'),
      deleteSubcollectionInBatches(uid, projectId, 'snapshotBodies'),
    ]);
    const project = doc(db, 'users', uid, 'projects', projectId);
    try {
      await deleteDoc(project);
    } catch (error) {
      if (!(await refusedButGone(error, project))) throw error;
    }
    clearProjectSyncCache(uid, projectId);
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

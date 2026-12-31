import { doc, updateDoc, writeBatch } from 'firebase/firestore';
import { db } from '../../../lib/firestore';
import { handleFirestoreError, isQuotaExceededError, OperationType } from '../../../lib/firestoreError';
import { isSafeDocId, refusedButGone } from './common';
import { syncedDocKeys, snapshotBodyCache, syncedKey } from './syncCache';

/** Changes one small field of a version (never rewrites its HTML). */
async function updateVersion(
  uid: string,
  projectId: string,
  snapshotId: string,
  change: { pinned: boolean } | { prompt: string },
): Promise<void> {
  if (!isSafeDocId(uid) || !isSafeDocId(projectId) || !isSafeDocId(snapshotId)) return;
  const path = `users/${uid}/projects/${projectId}/snapshots/${snapshotId}`;
  try {
    await updateDoc(doc(db, 'users', uid, 'projects', projectId, 'snapshots', snapshotId), change);
  } catch (error) {
    if (isQuotaExceededError(error)) return;
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export function updateCloudSnapshotPin(
  uid: string,
  projectId: string,
  snapshotId: string,
  pinned: boolean,
): Promise<void> {
  return updateVersion(uid, projectId, snapshotId, { pinned });
}

export function updateCloudSnapshotPrompt(
  uid: string,
  projectId: string,
  snapshotId: string,
  prompt: string,
): Promise<void> {
  return updateVersion(uid, projectId, snapshotId, { prompt: prompt.trim() || 'Bez popisu' });
}

/** Atomically deletes a snapshot metadata doc and its split immutable body doc (zero extra reads). */
export async function deleteCloudSnapshot(
  uid: string,
  projectId: string,
  snapshotId: string,
): Promise<void> {
  if (!isSafeDocId(uid) || !isSafeDocId(projectId) || !isSafeDocId(snapshotId)) return;
  const path = `users/${uid}/projects/${projectId}/snapshots/${snapshotId}`;
  try {
    const batch = writeBatch(db);
    const version = doc(db, 'users', uid, 'projects', projectId, 'snapshots', snapshotId);
    batch.delete(version);
    batch.delete(doc(db, 'users', uid, 'projects', projectId, 'snapshotBodies', snapshotId));
    try {
      await batch.commit();
    } catch (error) {
      if (!(await refusedButGone(error, version))) throw error;
    }
    syncedDocKeys.delete(syncedKey(uid, projectId, 'snap', snapshotId));
    const bodyKey = syncedKey(uid, projectId, 'body', snapshotId);
    syncedDocKeys.delete(bodyKey);
    snapshotBodyCache.delete(bodyKey);
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

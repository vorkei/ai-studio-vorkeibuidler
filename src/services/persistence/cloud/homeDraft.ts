import { deleteDoc, doc, getDoc, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import { db } from '../../../lib/firestore';
import { handleFirestoreError, isQuotaExceededError, OperationType } from '../../../lib/firestoreError';
import { validateAndAuthorizeDraft } from '../../contracts/validatedClient';
import { MAX_DRAFT_LENGTH } from '../../../../shared/contracts';
import { FIRESTORE_LIMITS, type CloudHomeDraft } from './types';
import { toMillis, clampString, isSafeDocId, isNotFoundError, refusedButGone } from './common';
import { draftStateCache } from './syncCache';

/** Saves or deletes the Home draft in Firestore, skipping redundant reads and no-op writes. */
export async function saveCloudHomeDraft(
  uid: string,
  draft: { projectId: string; projectTitle: string; promptDraft: string },
): Promise<void> {
  if (!isSafeDocId(uid) || !isSafeDocId(draft.projectId)) return;
  const path = `users/${uid}/drafts/current`;
  const ref = doc(db, 'users', uid, 'drafts', 'current');
  const cached = draftStateCache.get(uid);
  const trimmed = draft.promptDraft.trim();

  try {
    if (!trimmed) {
      if (cached && !cached.exists) return;
      try {
        await deleteDoc(ref);
      } catch (error) {
        if (!(await refusedButGone(error, ref))) throw error;
      }
      draftStateCache.set(uid, { exists: false, signature: '' });
      return;
    }

    const projectTitle = clampString(draft.projectTitle || 'Nový projekt', FIRESTORE_LIMITS.TITLE_MAX);
    // A longer idea stays in this browser; the form offers to attach it as a file.
    const { promptDraft } = draft;
    if (promptDraft.length > MAX_DRAFT_LENGTH) return;
    const signature = `${draft.projectId}|${projectTitle}|${promptDraft}`;

    if (cached?.exists && cached.signature === signature) return;

    const payload = {
      projectId: draft.projectId,
      projectTitle,
      promptDraft,
      schemaVersion: 1,
      savedAt: serverTimestamp(),
    };

    if (cached?.exists) {
      try {
        await updateDoc(ref, payload);
      } catch (err) {
        if (!isNotFoundError(err)) throw err;
        await setDoc(ref, { ownerScope: uid, ...payload });
      }
    } else if (cached && !cached.exists) {
      await setDoc(ref, { ownerScope: uid, ...payload });
    } else {
      const existing = await getDoc(ref);
      if (!existing.exists()) {
        await setDoc(ref, { ownerScope: uid, ...payload });
      } else {
        await updateDoc(ref, payload);
      }
    }
    draftStateCache.set(uid, { exists: true, signature });
  } catch (error) {
    if (isQuotaExceededError(error)) return;
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

/** Loads & contract-validates the cloud Home draft strictly matching active uid. */
export async function loadCloudHomeDraft(uid: string): Promise<CloudHomeDraft | null> {
  if (!isSafeDocId(uid)) return null;
  const path = `users/${uid}/drafts/current`;
  try {
    const snap = await getDoc(doc(db, 'users', uid, 'drafts', 'current'));
    if (!snap.exists()) {
      draftStateCache.set(uid, { exists: false, signature: '' });
      return null;
    }
    const raw = snap.data();
    const savedAtMs = toMillis(raw.savedAt);
    const check = validateAndAuthorizeDraft(
      {
        ownerScope: String(raw.ownerScope ?? ''),
        projectId: String(raw.projectId ?? ''),
        projectTitle: String(raw.projectTitle ?? 'Nový projekt'),
        promptDraft: String(raw.promptDraft ?? ''),
        savedAt: new Date(savedAtMs).toISOString(),
        schemaVersion: Number(raw.schemaVersion ?? 1),
      },
      uid,
    );
    if (!check.ok) {
      draftStateCache.set(uid, { exists: true, signature: '' });
      return null;
    }
    draftStateCache.set(uid, {
      exists: true,
      signature: `${check.data.projectId}|${check.data.projectTitle}|${check.data.promptDraft}`,
    });
    return {
      ownerScope: check.data.ownerScope,
      projectId: check.data.projectId,
      projectTitle: check.data.projectTitle,
      promptDraft: check.data.promptDraft,
      savedAt: savedAtMs,
      schemaVersion: check.data.schemaVersion,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

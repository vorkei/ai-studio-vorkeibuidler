import { doc, getDoc, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import { db } from '../../../lib/firestore';
import { handleFirestoreError, isQuotaExceededError, OperationType } from '../../../lib/firestoreError';
import type { AuthUser } from '../../auth';
import { clampString, isSafeDocId, isPermissionDeniedError } from './common';
import { readStoredProfileFingerprint, writeStoredProfileFingerprint } from './syncCache';

/** Upserts isolated private PII profile, skipping reads/writes when unchanged this session. */
export async function upsertUserProfile(user: AuthUser): Promise<void> {
  if (!isSafeDocId(user.id)) return;
  const displayName = clampString(user.name.trim() || 'Používateľ', 120);
  const email = clampString(user.email.trim(), 254);
  if (!email || email.length < 3) return;
  const photoURL =
    user.photoURL && user.photoURL.startsWith('https://')
      ? clampString(user.photoURL, 512)
      : undefined;

  const fingerprint = `${user.id}|${email}|${displayName}|${photoURL ?? ''}`;
  if (readStoredProfileFingerprint(user.id) === fingerprint) return;

  const path = `users/${user.id}/private/profile`;
  const ref = doc(db, 'users', user.id, 'private', 'profile');
  try {
    const existing = await getDoc(ref);
    if (!existing.exists()) {
      const created = setDoc(ref, {
        uid: user.id,
        email,
        displayName,
        ...(photoURL ? { photoURL } : {}),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      await created.catch(async error => {
        // See refusedButGone; here the finished write shows by the profile being there.
        if (!isPermissionDeniedError(error) || !(await getDoc(ref)).exists()) throw error;
      });
    } else {
      const current = existing.data();
      const unchanged =
        current.email === email &&
        current.displayName === displayName &&
        (current.photoURL ?? undefined) === photoURL;
      if (!unchanged) {
        await updateDoc(ref, {
          email,
          displayName,
          ...(photoURL ? { photoURL } : {}),
          updatedAt: serverTimestamp(),
        });
      }
    }
    writeStoredProfileFingerprint(user.id, fingerprint);
  } catch (error) {
    if (isQuotaExceededError(error)) {
      console.warn('Firestore quota exceeded while updating profile.');
      return;
    }
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

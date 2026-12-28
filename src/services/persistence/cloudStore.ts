import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import { db, handleFirestoreError, isQuotaExceededError, OperationType } from '../../lib/firebase';
import type { AuthUser } from '../auth';
import { validateAndAuthorizeDraft } from '../contracts/validatedClient';
import type { StoredProject, StoredSnapshot } from './db';

export const FIRESTORE_LIMITS = {
  TITLE_MAX: 160,
  PROMPT_MAX: 4000,
  DRAFT_MAX: 10000,
  HTML_MAX: 500000,
  PROJECTS_PAGE: 30,
  MESSAGES_PAGE: 100,
  SNAPSHOTS_PAGE: 50,
} as const;

export interface CloudMessageRecord {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  done: boolean;
}

export interface CloudHomeDraft {
  ownerScope: string;
  projectId: string;
  projectTitle: string;
  promptDraft: string;
  savedAt: number;
  schemaVersion: number;
}

function toMillis(value: unknown): number {
  if (value instanceof Timestamp) return value.toMillis();
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string') {
    const parsed = Date.parse(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return Date.now();
}

function clampString(value: string, max: number): string {
  return value.length > max ? value.slice(0, max) : value;
}

function isSafeDocId(id: string): boolean {
  return /^[a-zA-Z0-9_-]{1,128}$/.test(id);
}

const syncedDocKeys = new Set<string>();
function syncedKey(uid: string, projectId: string, kind: 'msg' | 'snap', id: string): string {
  return `${uid}:${projectId}:${kind}:${id}`;
}

export function clearCloudSyncCacheForUser(uid?: string): void {
  if (!uid) {
    syncedDocKeys.clear();
    return;
  }
  const prefix = `${uid}:`;
  for (const key of syncedDocKeys) {
    if (key.startsWith(prefix)) syncedDocKeys.delete(key);
  }
}

/** Upserts isolated private PII profile for the signed-in Google user. */
export async function upsertUserProfile(user: AuthUser): Promise<void> {
  if (!isSafeDocId(user.id)) return;
  const path = `users/${user.id}/private/profile`;
  const ref = doc(db, 'users', user.id, 'private', 'profile');
  try {
    const existing = await getDoc(ref);
    const displayName = clampString(user.name.trim() || 'Používateľ', 120);
    const email = clampString(user.email.trim(), 254);
    if (!email || email.length < 3) return;

    if (!existing.exists()) {
      await setDoc(ref, {
        uid: user.id,
        email,
        displayName,
        ...(user.photoURL ? { photoURL: clampString(user.photoURL, 512) } : {}),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, {
        email,
        displayName,
        ...(user.photoURL ? { photoURL: clampString(user.photoURL, 512) } : {}),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    if (isQuotaExceededError(error)) {
      console.warn('Firestore quota exceeded while updating profile.');
      return;
    }
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

/** Lists bounded recent projects owned strictly by uid. */
export async function loadCloudProjects(uid: string): Promise<StoredProject[]> {
  if (!isSafeDocId(uid)) return [];
  const path = `users/${uid}/projects`;
  try {
    const q = query(
      collection(db, 'users', uid, 'projects'),
      orderBy('updatedAt', 'desc'),
      limit(FIRESTORE_LIMITS.PROJECTS_PAGE),
    );
    const snap = await getDocs(q);
    return snap.docs.map(item => {
      const data = item.data();
      return {
        id: String(data.id ?? item.id),
        title: String(data.title ?? 'Nový projekt'),
        createdAt: toMillis(data.createdAt),
        updatedAt: toMillis(data.updatedAt),
        liveSnapshotId:
          typeof data.liveSnapshotId === 'string' ? data.liveSnapshotId : null,
        publishedUrl: null,
        isPublic: Boolean(data.isPublic),
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

/** Loads a single project together with bounded messages & snapshots subcollections. */
export async function loadCloudProjectBundle(
  uid: string,
  projectId: string,
): Promise<{
  project: StoredProject | null;
  messages: CloudMessageRecord[];
  snapshots: StoredSnapshot[];
}> {
  if (!isSafeDocId(uid) || !isSafeDocId(projectId)) {
    return { project: null, messages: [], snapshots: [] };
  }
  const projectPath = `users/${uid}/projects/${projectId}`;
  try {
    const projectSnap = await getDoc(doc(db, 'users', uid, 'projects', projectId));
    if (!projectSnap.exists()) {
      return { project: null, messages: [], snapshots: [] };
    }
    const pData = projectSnap.data();
    const project: StoredProject = {
      id: String(pData.id ?? projectId),
      title: String(pData.title ?? 'Nový projekt'),
      createdAt: toMillis(pData.createdAt),
      updatedAt: toMillis(pData.updatedAt),
      liveSnapshotId:
        typeof pData.liveSnapshotId === 'string' ? pData.liveSnapshotId : null,
      publishedUrl: null,
      isPublic: Boolean(pData.isPublic),
    };

    const messagesQ = query(
      collection(db, 'users', uid, 'projects', projectId, 'messages'),
      orderBy('createdAt', 'asc'),
      limit(FIRESTORE_LIMITS.MESSAGES_PAGE),
    );
    const snapshotsQ = query(
      collection(db, 'users', uid, 'projects', projectId, 'snapshots'),
      orderBy('v', 'asc'),
      limit(FIRESTORE_LIMITS.SNAPSHOTS_PAGE),
    );

    const [messagesSnap, snapshotsSnap] = await Promise.all([
      getDocs(messagesQ),
      getDocs(snapshotsQ),
    ]);

    const messages: CloudMessageRecord[] = messagesSnap.docs.map(item => {
      const m = item.data();
      const id = String(m.id ?? item.id);
      syncedDocKeys.add(syncedKey(uid, projectId, 'msg', id));
      return {
        id,
        role: m.role === 'assistant' ? 'assistant' : 'user',
        text: String(m.content ?? ''),
        done: true,
      };
    });

    const snapshots: StoredSnapshot[] = snapshotsSnap.docs.map(item => {
      const s = item.data();
      const id = String(s.id ?? item.id);
      syncedDocKeys.add(syncedKey(uid, projectId, 'snap', id));
      return {
        id,
        projectId,
        v: Number(s.v ?? 1),
        prompt: String(s.prompt ?? ''),
        kind: String(s.kind ?? 'saas'),
        time: String(s.time ?? ''),
        html: String(s.html ?? ''),
        pinned: Boolean(s.pinned),
        parentId: typeof s.parentId === 'string' ? s.parentId : null,
      };
    });

    return { project, messages, snapshots };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, projectPath);
  }
}

/** Saves project metadata plus any new/updated messages and snapshots in a batch. */
export async function saveCloudProjectBundle(
  uid: string,
  payload: {
    projectId: string;
    title: string;
    isPublic: boolean;
    liveSnapshotId: string | null;
    messages: CloudMessageRecord[];
    snapshots: StoredSnapshot[];
  },
): Promise<{ ok: true } | { ok: false; quotaExceeded?: boolean; message: string }> {
  if (!isSafeDocId(uid) || !isSafeDocId(payload.projectId)) {
    return { ok: false, message: 'Neplatný identifikátor projektu alebo účtu.' };
  }

  const projectRef = doc(db, 'users', uid, 'projects', payload.projectId);
  const projectPath = `users/${uid}/projects/${payload.projectId}`;

  try {
    const existingProject = await getDoc(projectRef);
    const title = clampString(payload.title.trim() || 'Nový projekt', FIRESTORE_LIMITS.TITLE_MAX);
    const batch = writeBatch(db);

    if (!existingProject.exists()) {
      batch.set(projectRef, {
        id: payload.projectId,
        ownerId: uid,
        title,
        isPublic: Boolean(payload.isPublic),
        ...(payload.liveSnapshotId && isSafeDocId(payload.liveSnapshotId)
          ? { liveSnapshotId: payload.liveSnapshotId }
          : {}),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      batch.update(projectRef, {
        title,
        isPublic: Boolean(payload.isPublic),
        ...(payload.liveSnapshotId && isSafeDocId(payload.liveSnapshotId)
          ? { liveSnapshotId: payload.liveSnapshotId }
          : {}),
        updatedAt: serverTimestamp(),
      });
    }

    // Only write newly created messages/snapshots (respects immutable createdAt & saves quota).
    const newlyWritten: string[] = [];
    const recentMessages = payload.messages.slice(-20);
    for (const msg of recentMessages) {
      if (!isSafeDocId(msg.id)) continue;
      const key = syncedKey(uid, payload.projectId, 'msg', msg.id);
      if (syncedDocKeys.has(key)) continue;
      const content = clampString(msg.text.trim(), FIRESTORE_LIMITS.PROMPT_MAX);
      if (!content) continue;
      const msgRef = doc(db, 'users', uid, 'projects', payload.projectId, 'messages', msg.id);
      batch.set(msgRef, {
        id: msg.id,
        projectId: payload.projectId,
        ownerId: uid,
        role: msg.role,
        content,
        createdAt: serverTimestamp(),
      });
      newlyWritten.push(key);
    }

    const recentSnapshots = payload.snapshots.slice(-10);
    for (const snap of recentSnapshots) {
      if (!isSafeDocId(snap.id)) continue;
      const key = syncedKey(uid, payload.projectId, 'snap', snap.id);
      if (syncedDocKeys.has(key)) continue;
      const html = clampString(snap.html ?? '', FIRESTORE_LIMITS.HTML_MAX);
      const prompt = clampString(snap.prompt.trim() || 'Návrh projektu', FIRESTORE_LIMITS.PROMPT_MAX);
      const kind = clampString(snap.kind.trim() || 'saas', 64);
      const time = clampString(snap.time.trim() || '00:00', 32);
      const snapRef = doc(db, 'users', uid, 'projects', payload.projectId, 'snapshots', snap.id);
      batch.set(snapRef, {
        id: snap.id,
        projectId: payload.projectId,
        ownerId: uid,
        v: Math.max(1, Math.min(10000, Math.round(snap.v))),
        prompt,
        kind,
        time,
        html,
        pinned: Boolean(snap.pinned),
        ...(snap.parentId && isSafeDocId(snap.parentId) ? { parentId: snap.parentId } : {}),
        createdAt: serverTimestamp(),
      });
      newlyWritten.push(key);
    }

    await batch.commit();
    newlyWritten.forEach(k => syncedDocKeys.add(k));
    return { ok: true };
  } catch (error) {
    if (isQuotaExceededError(error)) {
      return {
        ok: false,
        quotaExceeded: true,
        message: 'Denná kvóta databázy bola prekročená. Skúste to znova po resete (polnoc Pacific).',
      };
    }
    handleFirestoreError(error, OperationType.WRITE, projectPath);
  }
}

/** Updates only the pinned flag of an existing cloud snapshot. */
export async function updateCloudSnapshotPin(
  uid: string,
  projectId: string,
  snapshotId: string,
  pinned: boolean,
): Promise<void> {
  if (!isSafeDocId(uid) || !isSafeDocId(projectId) || !isSafeDocId(snapshotId)) return;
  const path = `users/${uid}/projects/${projectId}/snapshots/${snapshotId}`;
  try {
    await updateDoc(doc(db, 'users', uid, 'projects', projectId, 'snapshots', snapshotId), {
      pinned: Boolean(pinned),
    });
  } catch (error) {
    if (isQuotaExceededError(error)) return;
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

/** Saves the Home draft to Firestore (callers must debounce >= 1s). */
export async function saveCloudHomeDraft(
  uid: string,
  draft: { projectId: string; projectTitle: string; promptDraft: string },
): Promise<void> {
  if (!isSafeDocId(uid) || !isSafeDocId(draft.projectId)) return;
  const path = `users/${uid}/drafts/current`;
  const ref = doc(db, 'users', uid, 'drafts', 'current');
  try {
    if (!draft.promptDraft.trim()) {
      await deleteDoc(ref);
      return;
    }
    const existing = await getDoc(ref);
    const payload = {
      projectId: draft.projectId,
      projectTitle: clampString(draft.projectTitle || 'Nový projekt', FIRESTORE_LIMITS.TITLE_MAX),
      promptDraft: clampString(draft.promptDraft, FIRESTORE_LIMITS.DRAFT_MAX),
      schemaVersion: 1,
      savedAt: serverTimestamp(),
    };
    if (!existing.exists()) {
      await setDoc(ref, { ownerScope: uid, ...payload });
    } else {
      await updateDoc(ref, payload);
    }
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
    if (!snap.exists()) return null;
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
    if (!check.ok) return null;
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

/** Deletes a project and its bounded subcollections from Firestore. */
export async function deleteCloudProject(uid: string, projectId: string): Promise<void> {
  if (!isSafeDocId(uid) || !isSafeDocId(projectId)) return;
  const path = `users/${uid}/projects/${projectId}`;
  try {
    const [messagesSnap, snapshotsSnap] = await Promise.all([
      getDocs(query(collection(db, 'users', uid, 'projects', projectId, 'messages'), limit(100))),
      getDocs(query(collection(db, 'users', uid, 'projects', projectId, 'snapshots'), limit(50))),
    ]);
    const batch = writeBatch(db);
    messagesSnap.docs.forEach(item => batch.delete(item.ref));
    snapshotsSnap.docs.forEach(item => batch.delete(item.ref));
    batch.delete(doc(db, 'users', uid, 'projects', projectId));
    await batch.commit();
    const prefix = `${uid}:${projectId}:`;
    for (const key of syncedDocKeys) {
      if (key.startsWith(prefix)) syncedDocKeys.delete(key);
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

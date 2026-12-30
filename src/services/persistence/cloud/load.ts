import {
  Bytes,
  collection,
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
  type QueryDocumentSnapshot,
} from 'firebase/firestore';
import { db } from '../../../lib/firestore';
import { handleFirestoreError, OperationType } from '../../../lib/firestoreError';
import type { StoredProject, StoredSnapshot } from '../db';
import { sortMessages } from '../messageOrder';
import { decodeVersionBody, type VersionBody } from '../versionBody';
import {
  FIRESTORE_LIMITS,
  type FirestoreCursor,
  type CloudMessageRecord,
  type CloudProjectsPage,
  type CloudMessagesPage,
  type CloudSnapshotsPage,
} from './types';
import { toMillis, isSafeDocId } from './common';
import {
  CACHE_LIMITS,
  fullyKnownProjects,
  recentProjectsCache,
  rememberSyncedKey,
  rememberSyncedProject,
  projectMetaSignature,
  readCachedSnapshotBody,
  writeCachedSnapshotBody,
  syncedKey,
  projectCacheKey,
} from './syncCache';

function mapSnapshotDoc(
  uid: string,
  projectId: string,
  item: QueryDocumentSnapshot<DocumentData>,
): StoredSnapshot {
  const s = item.data();
  const id = String(s.id ?? item.id);
  rememberSyncedKey(syncedKey(uid, projectId, 'snap', id));
  // Legacy docs may still carry inline html; newer docs store it separately in snapshotBodies.
  const hasInlineHtml = typeof s.html === 'string';
  if (hasInlineHtml) {
    rememberSyncedKey(syncedKey(uid, projectId, 'body', id));
  }
  return {
    id,
    projectId,
    v: Number(s.v ?? 1),
    prompt: String(s.prompt ?? ''),
    kind: String(s.kind ?? 'saas'),
    time: String(s.time ?? ''),
    html: hasInlineHtml ? String(s.html) : '',
    pinned: Boolean(s.pinned),
    parentId: typeof s.parentId === 'string' ? s.parentId : null,
  };
}

function mapMessageDoc(
  uid: string,
  projectId: string,
  item: QueryDocumentSnapshot<DocumentData>,
): CloudMessageRecord {
  const m = item.data();
  const id = String(m.id ?? item.id);
  rememberSyncedKey(syncedKey(uid, projectId, 'msg', id));
  return {
    id,
    role: m.role === 'assistant' || m.role === 'system' ? m.role : 'user',
    text: String(m.content ?? ''),
    done: true,
    seq: typeof m.seq === 'number' ? m.seq : toMillis(m.createdAt),
  };
}

export function mapProjectDoc(item: QueryDocumentSnapshot<DocumentData> | { id: string; data: () => DocumentData }): StoredProject {
  const data = item.data();
  return {
    id: String(data.id ?? item.id),
    title: String(data.title ?? 'Nový projekt'),
    createdAt: toMillis(data.createdAt),
    updatedAt: toMillis(data.updatedAt),
    liveSnapshotId: typeof data.liveSnapshotId === 'string' ? data.liveSnapshotId : null,
    publishedUrl: null,
    isPublic: Boolean(data.isPublic),
  };
}

/**
 * Lists projects owned strictly by uid with deterministic cursor pagination.
 * Pass `pageSize: 3` on LandingPage or `pageSize: 1` on startup to avoid over-reading.
 */
export async function loadCloudProjects(
  uid: string,
  options?: { pageSize?: number; cursor?: FirestoreCursor | null },
): Promise<CloudProjectsPage> {
  if (!isSafeDocId(uid)) return { projects: [], lastDoc: null, hasMore: false };
  const pageSize = Math.max(1, Math.min(50, options?.pageSize ?? FIRESTORE_LIMITS.PROJECTS_PAGE));
  if (!options?.cursor) {
    const cached = recentProjectsCache.get(uid);
    if (
      cached &&
      Date.now() - cached.fetchedAt < CACHE_LIMITS.RECENT_PROJECTS_TTL_MS &&
      (cached.pageSize >= pageSize || !cached.page.hasMore)
    ) {
      const slicedProjects = cached.page.projects.slice(0, pageSize);
      return {
        projects: slicedProjects,
        lastDoc: cached.pageSize === pageSize ? cached.page.lastDoc : null,
        hasMore: cached.page.projects.length > pageSize || cached.page.hasMore,
      };
    }
  }
  const path = `users/${uid}/projects`;
  try {
    const constraints = [
      where('ownerId', '==', uid),
      orderBy('updatedAt', 'desc'),
      orderBy(documentId(), 'desc'),
      ...(options?.cursor ? [startAfter(options.cursor)] : []),
      limit(pageSize + 1),
    ];
    const snap = await getDocs(query(collection(db, 'users', uid, 'projects'), ...constraints));
    const hasMore = snap.docs.length > pageSize;
    const slice = hasMore ? snap.docs.slice(0, pageSize) : snap.docs;
    const projects = slice.map(item => {
      const project = mapProjectDoc(item);
      rememberSyncedProject(
        uid,
        project.id,
        projectMetaSignature(project.title, project.isPublic, project.liveSnapshotId),
      );
      return project;
    });
    const page: CloudProjectsPage = {
      projects,
      lastDoc: slice.length > 0 ? slice[slice.length - 1] : null,
      hasMore,
    };
    if (!options?.cursor) {
      recentProjectsCache.set(uid, { fetchedAt: Date.now(), pageSize, page });
    }
    return page;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

/** Loads the immutable content of a single snapshot from `snapshotBodies/{snapshotId}` with LRU cache. */
export async function loadCloudSnapshotBody(
  uid: string,
  projectId: string,
  snapshotId: string,
): Promise<VersionBody | null> {
  if (!isSafeDocId(uid) || !isSafeDocId(projectId) || !isSafeDocId(snapshotId)) return null;
  const bodyKey = syncedKey(uid, projectId, 'body', snapshotId);
  const cached = readCachedSnapshotBody(bodyKey);
  if (cached !== null) return cached;
  const path = `users/${uid}/projects/${projectId}/snapshotBodies/${snapshotId}`;
  try {
    const snap = await getDoc(doc(db, 'users', uid, 'projects', projectId, 'snapshotBodies', snapshotId));
    if (!snap.exists()) return null;
    const { html, files, gz } = snap.data();
    if (typeof html !== 'string') return null;
    const body = await decodeVersionBody({
      html,
      ...(typeof files === 'string' ? { files } : {}),
      ...(gz instanceof Bytes ? { gz: gz.toUint8Array() } : {}),
    });
    rememberSyncedKey(bodyKey);
    writeCachedSnapshotBody(bodyKey, body);
    return body;
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

/** Loads an older page of messages (returned oldest-first for direct prepend). */
export async function loadOlderCloudMessages(
  uid: string,
  projectId: string,
  cursor: FirestoreCursor,
  pageSize: number = FIRESTORE_LIMITS.MESSAGES_PAGE,
): Promise<CloudMessagesPage> {
  if (!isSafeDocId(uid) || !isSafeDocId(projectId)) {
    return { messages: [], lastDoc: null, hasMore: false };
  }
  const bounded = Math.max(1, Math.min(100, pageSize));
  const path = `users/${uid}/projects/${projectId}/messages`;
  try {
    const snap = await getDocs(
      query(
        collection(db, 'users', uid, 'projects', projectId, 'messages'),
        where('ownerId', '==', uid),
        orderBy('createdAt', 'desc'),
        orderBy(documentId(), 'desc'),
        startAfter(cursor),
        limit(bounded + 1),
      ),
    );
    const hasMore = snap.docs.length > bounded;
    const slice = hasMore ? snap.docs.slice(0, bounded) : snap.docs;
    return {
      messages: sortMessages(slice.map(item => mapMessageDoc(uid, projectId, item))),
      lastDoc: slice.length > 0 ? slice[slice.length - 1] : null,
      hasMore,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

/** Loads an older page of snapshot metadata (returned ascending by version for direct prepend). */
export async function loadOlderCloudSnapshots(
  uid: string,
  projectId: string,
  cursor: FirestoreCursor,
  pageSize: number = FIRESTORE_LIMITS.SNAPSHOTS_PAGE,
): Promise<CloudSnapshotsPage> {
  if (!isSafeDocId(uid) || !isSafeDocId(projectId)) {
    return { snapshots: [], lastDoc: null, hasMore: false };
  }
  const bounded = Math.max(1, Math.min(50, pageSize));
  const path = `users/${uid}/projects/${projectId}/snapshots`;
  try {
    const snap = await getDocs(
      query(
        collection(db, 'users', uid, 'projects', projectId, 'snapshots'),
        where('ownerId', '==', uid),
        orderBy('v', 'desc'),
        orderBy(documentId(), 'desc'),
        startAfter(cursor),
        limit(bounded + 1),
      ),
    );
    const hasMore = snap.docs.length > bounded;
    const slice = hasMore ? snap.docs.slice(0, bounded) : snap.docs;
    return {
      snapshots: slice.map(item => mapSnapshotDoc(uid, projectId, item)).reverse(),
      lastDoc: slice.length > 0 ? slice[slice.length - 1] : null,
      hasMore,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

/**
 * Loads a project with the latest bounded page of messages & snapshot metadata.
 * Only fetches the HTML body for the active live snapshot (lazy-load older versions on demand).
 */
export async function loadCloudProjectBundle(
  uid: string,
  projectId: string,
): Promise<{
  project: StoredProject | null;
  messages: CloudMessageRecord[];
  messagesCursor: FirestoreCursor | null;
  hasMoreMessages: boolean;
  snapshots: StoredSnapshot[];
  snapshotsCursor: FirestoreCursor | null;
  hasMoreSnapshots: boolean;
}> {
  if (!isSafeDocId(uid) || !isSafeDocId(projectId)) {
    return {
      project: null,
      messages: [],
      messagesCursor: null,
      hasMoreMessages: false,
      snapshots: [],
      snapshotsCursor: null,
      hasMoreSnapshots: false,
    };
  }
  const projectPath = `users/${uid}/projects/${projectId}`;
  try {
    const projectSnap = await getDoc(doc(db, 'users', uid, 'projects', projectId));
    if (!projectSnap.exists()) {
      return {
        project: null,
        messages: [],
        messagesCursor: null,
        hasMoreMessages: false,
        snapshots: [],
        snapshotsCursor: null,
        hasMoreSnapshots: false,
      };
    }

    const project = mapProjectDoc({ id: projectSnap.id, data: () => projectSnap.data() });
    rememberSyncedProject(
      uid,
      project.id,
      projectMetaSignature(project.title, project.isPublic, project.liveSnapshotId),
    );

    const messagesQ = query(
      collection(db, 'users', uid, 'projects', projectId, 'messages'),
      where('ownerId', '==', uid),
      orderBy('createdAt', 'desc'),
      orderBy(documentId(), 'desc'),
      limit(FIRESTORE_LIMITS.MESSAGES_PAGE + 1),
    );
    const snapshotsQ = query(
      collection(db, 'users', uid, 'projects', projectId, 'snapshots'),
      where('ownerId', '==', uid),
      orderBy('v', 'desc'),
      orderBy(documentId(), 'desc'),
      limit(FIRESTORE_LIMITS.SNAPSHOTS_PAGE + 1),
    );

    const [messagesSnap, snapshotsSnap] = await Promise.all([
      getDocs(messagesQ),
      getDocs(snapshotsQ),
    ]);

    const hasMoreMessages = messagesSnap.docs.length > FIRESTORE_LIMITS.MESSAGES_PAGE;
    const msgSlice = hasMoreMessages
      ? messagesSnap.docs.slice(0, FIRESTORE_LIMITS.MESSAGES_PAGE)
      : messagesSnap.docs;
    // The list of decisions has to be known even when it is older than the first page.
    const older = hasMoreMessages
      ? (
          await getDocs(
            query(
              collection(db, 'users', uid, 'projects', projectId, 'messages'),
              where('ownerId', '==', uid),
              where('role', '==', 'system'),
            ),
          )
        ).docs.filter(item => !msgSlice.some(known => known.id === item.id))
      : [];
    const messages = sortMessages(
      [...msgSlice, ...older].map(item => mapMessageDoc(uid, projectId, item)),
    );

    const hasMoreSnapshots = snapshotsSnap.docs.length > FIRESTORE_LIMITS.SNAPSHOTS_PAGE;
    const snapSlice = hasMoreSnapshots
      ? snapshotsSnap.docs.slice(0, FIRESTORE_LIMITS.SNAPSHOTS_PAGE)
      : snapshotsSnap.docs;
    const snapshots = snapSlice.map(item => mapSnapshotDoc(uid, projectId, item)).reverse();

    if (!hasMoreMessages && !hasMoreSnapshots) {
      fullyKnownProjects.add(projectCacheKey(uid, projectId));
    }

    // Fetch HTML body ONLY for the active live snapshot (unless already inline on a legacy doc).
    const activeTargetId =
      project.liveSnapshotId ?? (snapshots.length > 0 ? snapshots[snapshots.length - 1].id : null);
    if (activeTargetId) {
      const targetSnap = snapshots.find(s => s.id === activeTargetId);
      if (targetSnap && !targetSnap.html) {
        Object.assign(targetSnap, await loadCloudSnapshotBody(uid, projectId, activeTargetId));
      }
    }

    return {
      project,
      messages,
      messagesCursor: msgSlice.length > 0 ? msgSlice[msgSlice.length - 1] : null,
      hasMoreMessages,
      snapshots,
      snapshotsCursor: snapSlice.length > 0 ? snapSlice[snapSlice.length - 1] : null,
      hasMoreSnapshots,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, projectPath);
  }
}

/** Loads a project with its complete message and version history (bodies stay lazy). */
export async function loadCompleteCloudProject(uid: string, projectId: string) {
  const bundle = await loadCloudProjectBundle(uid, projectId);
  let { messagesCursor, snapshotsCursor, hasMoreMessages, hasMoreSnapshots } = bundle;
  while (hasMoreMessages && messagesCursor) {
    const page = await loadOlderCloudMessages(uid, projectId, messagesCursor, 100);
    bundle.messages.unshift(...page.messages);
    messagesCursor = page.lastDoc;
    hasMoreMessages = page.hasMore;
  }
  while (hasMoreSnapshots && snapshotsCursor) {
    const page = await loadOlderCloudSnapshots(uid, projectId, snapshotsCursor, 50);
    bundle.snapshots.unshift(...page.snapshots);
    snapshotsCursor = page.lastDoc;
    hasMoreSnapshots = page.hasMore;
  }
  // One save can put a question and its answer on two pages.
  bundle.messages = sortMessages([...new Map(bundle.messages.map(m => [m.id, m])).values()]);
  if (bundle.project) fullyKnownProjects.add(projectCacheKey(uid, projectId));
  return bundle;
}

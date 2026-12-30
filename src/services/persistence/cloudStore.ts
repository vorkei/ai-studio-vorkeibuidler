import {
  Bytes,
  collection,
  deleteDoc,
  doc,
  documentId,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  startAfter,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
  type DocumentData,
  type DocumentReference,
  type QueryDocumentSnapshot,
} from 'firebase/firestore';
import { db } from '../../lib/firestore';
import { handleFirestoreError, isQuotaExceededError, OperationType } from '../../lib/firestoreError';
import type { AuthUser } from '../auth';
import { validateAndAuthorizeDraft } from '../contracts/validatedClient';
import {
  MAX_DRAFT_LENGTH,
  MAX_MESSAGE_CONTENT_LENGTH,
  MAX_VERSION_NOTE_LENGTH,
} from '../../../shared/contracts';
import type { StoredProject, StoredSnapshot } from './db';
import { sortMessages, withSeq } from './messageOrder';
import { decodeVersionBody, encodeVersionBody, VERSION_BODY_MAX_BYTES, type VersionBody } from './versionBody';

export const FIRESTORE_LIMITS = {
  TITLE_MAX: 160,
  PROJECTS_PAGE: 15,
  MESSAGES_PAGE: 40,
  SNAPSHOTS_PAGE: 20,
  DELETE_CHUNK_DOCS: 150,
  BATCH_MAX_OPS: 400,
  /** Firestore accepts at most 10 MiB in one request. */
  BATCH_MAX_BYTES: 8 * 1024 * 1024,
} as const;

export type FirestoreCursor = QueryDocumentSnapshot<DocumentData>;

export interface CloudMessageRecord {
  id: string;
  role: 'user' | 'assistant' | 'system';
  text: string;
  done: boolean;
  /** Position in the conversation; old messages use the time they were saved. */
  seq?: number;
}

export interface CloudHomeDraft {
  ownerScope: string;
  projectId: string;
  projectTitle: string;
  promptDraft: string;
  savedAt: number;
  schemaVersion: number;
}

export interface CloudProjectsPage {
  projects: StoredProject[];
  lastDoc: FirestoreCursor | null;
  hasMore: boolean;
}

export interface CloudMessagesPage {
  messages: CloudMessageRecord[];
  lastDoc: FirestoreCursor | null;
  hasMore: boolean;
}

export interface CloudSnapshotsPage {
  snapshots: StoredSnapshot[];
  lastDoc: FirestoreCursor | null;
  hasMore: boolean;
}

export function toMillis(value: unknown): number {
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

function isNotFoundError(error: unknown): boolean {
  if (error && typeof error === 'object' && 'code' in error && error.code === 'not-found') {
    return true;
  }
  const message = error instanceof Error ? error.message : String(error);
  return message.includes('No document to update') || message.includes('NOT_FOUND');
}

function isPermissionDeniedError(error: unknown): boolean {
  return !!error && typeof error === 'object' && 'code' in error && error.code === 'permission-denied';
}

/**
 * Firestore sends a write under way once more after every renewal of the ID token (hourly) or of the connection.
 * When the server took the first copy, the rules refuse the second one and a finished write looks refused.
 * So a refusal alone says nothing: what is really in the cloud decides.
 */
export async function refusedButGone(error: unknown, ref: DocumentReference): Promise<boolean> {
  return isPermissionDeniedError(error) && !(await getDoc(ref)).exists();
}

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

// --- Bounded in-memory write/read deduplication caches (scoped per uid) ---
const CACHE_LIMITS = {
  SYNCED_DOC_KEYS_MAX: 2000,
  SYNCED_PROJECTS_MAX: 200,
  SNAPSHOT_BODY_CACHE_MAX: 10,
  RECENT_PROJECTS_TTL_MS: 5000,
} as const;

const syncedDocKeys = new Set<string>();
const syncedProjectIds = new Set<string>();
const syncedProjectMeta = new Map<string, string>();
/** Projects whose complete list of message and version ids is already in `syncedDocKeys`. */
const fullyKnownProjects = new Set<string>();
const snapshotBodyCache = new Map<string, VersionBody>();
const recentProjectsCache = new Map<
  string,
  { fetchedAt: number; pageSize: number; page: CloudProjectsPage }
>();
const syncedProfileFingerprints = new Map<string, string>();
const draftStateCache = new Map<string, { exists: boolean; signature: string }>();

const PROFILE_CACHE_PREFIX = 'vorkei_profile_fp::';

function rememberSyncedKey(key: string): void {
  if (syncedDocKeys.has(key)) return;
  if (syncedDocKeys.size >= CACHE_LIMITS.SYNCED_DOC_KEYS_MAX) {
    const oldest = syncedDocKeys.values().next().value;
    if (oldest) syncedDocKeys.delete(oldest);
  }
  syncedDocKeys.add(key);
}

function rememberSyncedProject(
  uid: string,
  projectId: string,
  metaSignature?: string,
): void {
  const key = projectCacheKey(uid, projectId);
  if (!syncedProjectIds.has(key) && syncedProjectIds.size >= CACHE_LIMITS.SYNCED_PROJECTS_MAX) {
    const oldest = syncedProjectIds.values().next().value;
    if (oldest) {
      syncedProjectIds.delete(oldest);
      syncedProjectMeta.delete(oldest);
    }
  }
  syncedProjectIds.add(key);
  if (metaSignature !== undefined) {
    syncedProjectMeta.set(key, metaSignature);
  }
}

function projectMetaSignature(
  title: string,
  isPublic: boolean,
  liveSnapshotId: string | null,
): string {
  return `${title}|${isPublic ? '1' : '0'}|${liveSnapshotId ?? ''}`;
}

function readCachedSnapshotBody(key: string): VersionBody | null {
  const hit = snapshotBodyCache.get(key);
  if (hit === undefined) return null;
  // Refresh LRU order.
  snapshotBodyCache.delete(key);
  snapshotBodyCache.set(key, hit);
  return hit;
}

function writeCachedSnapshotBody(key: string, body: VersionBody): void {
  if (snapshotBodyCache.has(key)) {
    snapshotBodyCache.delete(key);
  } else if (snapshotBodyCache.size >= CACHE_LIMITS.SNAPSHOT_BODY_CACHE_MAX) {
    const oldest = snapshotBodyCache.keys().next().value;
    if (oldest) snapshotBodyCache.delete(oldest);
  }
  snapshotBodyCache.set(key, body);
}

function invalidateRecentProjects(uid: string): void {
  recentProjectsCache.delete(uid);
}

function syncedKey(
  uid: string,
  projectId: string,
  kind: 'msg' | 'snap' | 'body',
  id: string,
): string {
  return `${uid}:${projectId}:${kind}:${id}`;
}

function projectCacheKey(uid: string, projectId: string): string {
  return `${uid}:${projectId}`;
}

function readStoredProfileFingerprint(uid: string): string | null {
  const mem = syncedProfileFingerprints.get(uid);
  if (mem) return mem;
  if (typeof window === 'undefined') return null;
  try {
    const val = window.sessionStorage.getItem(PROFILE_CACHE_PREFIX + uid);
    if (val) syncedProfileFingerprints.set(uid, val);
    return val;
  } catch {
    return null;
  }
}

function writeStoredProfileFingerprint(uid: string, fingerprint: string): void {
  syncedProfileFingerprints.set(uid, fingerprint);
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage.setItem(PROFILE_CACHE_PREFIX + uid, fingerprint);
  } catch {
    /* ignore storage restrictions */
  }
}

function clearProjectSyncCache(uid: string, projectId: string): void {
  const pKey = projectCacheKey(uid, projectId);
  syncedProjectIds.delete(pKey);
  syncedProjectMeta.delete(pKey);
  fullyKnownProjects.delete(pKey);
  invalidateRecentProjects(uid);
  const prefix = `${uid}:${projectId}:`;
  for (const key of syncedDocKeys) {
    if (key.startsWith(prefix)) syncedDocKeys.delete(key);
  }
  for (const key of snapshotBodyCache.keys()) {
    if (key.startsWith(prefix)) snapshotBodyCache.delete(key);
  }
}

export function clearCloudSyncCacheForUser(uid?: string): void {
  if (!uid) {
    syncedDocKeys.clear();
    syncedProjectIds.clear();
    syncedProjectMeta.clear();
    fullyKnownProjects.clear();
    snapshotBodyCache.clear();
    recentProjectsCache.clear();
    syncedProfileFingerprints.clear();
    draftStateCache.clear();
    return;
  }
  const prefix = `${uid}:`;
  for (const key of syncedDocKeys) {
    if (key.startsWith(prefix)) syncedDocKeys.delete(key);
  }
  for (const key of syncedProjectIds) {
    if (key.startsWith(prefix)) syncedProjectIds.delete(key);
  }
  for (const key of syncedProjectMeta.keys()) {
    if (key.startsWith(prefix)) syncedProjectMeta.delete(key);
  }
  for (const key of snapshotBodyCache.keys()) {
    if (key.startsWith(prefix)) snapshotBodyCache.delete(key);
  }
  recentProjectsCache.delete(uid);
  syncedProfileFingerprints.delete(uid);
  draftStateCache.delete(uid);
  if (typeof window !== 'undefined') {
    try {
      window.sessionStorage.removeItem(PROFILE_CACHE_PREFIX + uid);
    } catch {
      /* ignore */
    }
  }
}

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

/** The shared fields exactly as `saveCloudProjectBundle` stores them. */
export function toCloudMeta(title: string, isPublic: boolean, liveSnapshotId: string | null) {
  return {
    title: clampString(title.trim() || 'Nový projekt', FIRESTORE_LIMITS.TITLE_MAX),
    isPublic: Boolean(isPublic),
    liveSnapshotId: liveSnapshotId && isSafeDocId(liveSnapshotId) ? liveSnapshotId : null,
  };
}

interface PendingBatchOp {
  apply: (batch: ReturnType<typeof writeBatch>) => void;
  cacheKey?: string;
  bytes?: number;
}

async function commitChunkedOps(ops: PendingBatchOp[]): Promise<void> {
  const chunks: PendingBatchOp[][] = [];
  let bytes = 0;
  for (const op of ops) {
    const current = chunks[chunks.length - 1];
    bytes += op.bytes ?? 0;
    if (!current || current.length >= FIRESTORE_LIMITS.BATCH_MAX_OPS || bytes > FIRESTORE_LIMITS.BATCH_MAX_BYTES) {
      chunks.push([op]);
      bytes = op.bytes ?? 0;
    } else {
      current.push(op);
    }
  }
  for (const chunk of chunks) {
    const batch = writeBatch(db);
    for (const op of chunk) {
      op.apply(batch);
    }
    await batch.commit();
    for (const op of chunk) {
      if (op.cacheKey) rememberSyncedKey(op.cacheKey);
    }
  }
}

/**
 * Saves project metadata plus any unsynced messages and split snapshot metadata/body docs
 * in atomic chunked writeBatches. Avoids re-reading existing project docs after first sync.
 */
export async function saveCloudProjectBundle(
  uid: string,
  payload: {
    projectId: string;
    title: string;
    isPublic: boolean;
    liveSnapshotId: string | null;
    messages: CloudMessageRecord[];
    snapshots: StoredSnapshot[];
    clearHomeDraft?: boolean;
  },
  repeated = false,
): Promise<{ ok: true } | { ok: false; quotaExceeded?: boolean; deleted?: boolean; message: string }> {
  if (!isSafeDocId(uid) || !isSafeDocId(payload.projectId)) {
    return { ok: false, message: 'Neplatný identifikátor projektu alebo účtu.' };
  }

  const projectRef = doc(db, 'users', uid, 'projects', payload.projectId);
  const projectPath = `users/${uid}/projects/${payload.projectId}`;
  const pCacheKey = projectCacheKey(uid, payload.projectId);
  const deletedElsewhere = {
    ok: false,
    deleted: true,
    message: 'Tento projekt bol vymazaný na inom zariadení.',
  } as const;

  try {
    let projectExists = syncedProjectIds.has(pCacheKey);
    if (!projectExists) {
      const existingProject = await getDoc(projectRef);
      if (existingProject.exists()) {
        projectExists = true;
        const d = existingProject.data();
        const existingSig = projectMetaSignature(
          String(d.title ?? 'Nový projekt'),
          Boolean(d.isPublic),
          typeof d.liveSnapshotId === 'string' ? d.liveSnapshotId : null,
        );
        rememberSyncedProject(uid, payload.projectId, existingSig);
      } else if (await isDeletedCloudProject(uid, payload.projectId)) {
        return deletedElsewhere;
      }
    }

    if (!projectExists) {
      fullyKnownProjects.add(pCacheKey);
    } else if (
      !fullyKnownProjects.has(pCacheKey) &&
      (payload.messages.some(m => !syncedDocKeys.has(syncedKey(uid, payload.projectId, 'msg', m.id))) ||
        payload.snapshots.some(s => !syncedDocKeys.has(syncedKey(uid, payload.projectId, 'snap', s.id))))
    ) {
      // Rewriting an existing immutable doc is refused by the rules and would fail the whole batch,
      // so learn which ids the cloud already has first.
      await loadCompleteCloudProject(uid, payload.projectId);
    }

    // What Firestore cannot hold stays on this device and is reported, never shortened.
    const tooBig: string[] = [];
    const bodies = new Map<string, NonNullable<Awaited<ReturnType<typeof encodeVersionBody>>>>();
    const skipped = new Set<string>();
    for (const snap of payload.snapshots) {
      if (!isSafeDocId(snap.id)) continue;
      const bodyKey = syncedKey(uid, payload.projectId, 'body', snap.id);
      // Metadata came from the cloud but the body was never opened here: check before writing it again.
      if (snap.html && !syncedDocKeys.has(bodyKey) && syncedDocKeys.has(syncedKey(uid, payload.projectId, 'snap', snap.id))) {
        await loadCloudSnapshotBody(uid, payload.projectId, snap.id);
      }
      if (!snap.html || syncedDocKeys.has(bodyKey)) continue;
      const encoded = snap.prompt.trim().length <= MAX_VERSION_NOTE_LENGTH ? await encodeVersionBody(snap) : null;
      if (encoded) {
        bodies.set(snap.id, encoded);
      } else {
        tooBig.push(`verzia v${snap.v}`);
        skipped.add(snap.id);
      }
    }

    const { title, liveSnapshotId } = toCloudMeta(payload.title, payload.isPublic, payload.liveSnapshotId);
    const liveSnapId = liveSnapshotId && !skipped.has(liveSnapshotId) ? liveSnapshotId : null;
    const nextMetaSig = projectMetaSignature(title, Boolean(payload.isPublic), liveSnapId);
    const metadataChanged = !projectExists || syncedProjectMeta.get(pCacheKey) !== nextMetaSig;
    const ops: PendingBatchOp[] = [];

    if (!projectExists) {
      ops.push({
        apply: batch =>
          batch.set(projectRef, {
            id: payload.projectId,
            ownerId: uid,
            title,
            isPublic: Boolean(payload.isPublic),
            ...(liveSnapId ? { liveSnapshotId: liveSnapId } : {}),
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          }),
      });
    }

    for (const msg of withSeq(payload.messages)) {
      if (!isSafeDocId(msg.id)) continue;
      const key = syncedKey(uid, payload.projectId, 'msg', msg.id);
      if (syncedDocKeys.has(key)) continue;
      const content = msg.text.trim();
      if (!content) continue;
      if (content.length > MAX_MESSAGE_CONTENT_LENGTH) {
        tooBig.push('jedna správa');
        continue;
      }
      const msgRef = doc(db, 'users', uid, 'projects', payload.projectId, 'messages', msg.id);
      ops.push({
        cacheKey: key,
        apply: batch =>
          batch.set(msgRef, {
            id: msg.id,
            projectId: payload.projectId,
            ownerId: uid,
            role: msg.role,
            content,
            seq: msg.seq,
            createdAt: serverTimestamp(),
          }),
      });
    }

    // Filter unsynced snapshots and write compact metadata + separate immutable HTML body.
    const writtenBodies: Array<{ key: string; body: VersionBody }> = [];
    for (const snap of payload.snapshots) {
      if (!isSafeDocId(snap.id) || skipped.has(snap.id)) continue;
      const metaKey = syncedKey(uid, payload.projectId, 'snap', snap.id);
      const bodyKey = syncedKey(uid, payload.projectId, 'body', snap.id);

      const metaInCloud = syncedDocKeys.has(metaKey);
      if (!metaInCloud) {
        const prompt = snap.prompt.trim() || 'Návrh projektu';
        const kind = clampString(snap.kind.trim() || 'saas', 64);
        const time = clampString(snap.time.trim() || '00:00', 32);
        const snapRef = doc(db, 'users', uid, 'projects', payload.projectId, 'snapshots', snap.id);
        ops.push({
          cacheKey: metaKey,
          apply: batch =>
            batch.set(snapRef, {
              id: snap.id,
              projectId: payload.projectId,
              ownerId: uid,
              v: Math.max(1, Math.min(10000, Math.round(snap.v))),
              prompt,
              kind,
              time,
              pinned: Boolean(snap.pinned),
              ...(snap.parentId && isSafeDocId(snap.parentId) ? { parentId: snap.parentId } : {}),
              createdAt: serverTimestamp(),
            }),
        });
      }

      const encoded = bodies.get(snap.id);
      if (encoded) {
        const bodyRef = doc(db, 'users', uid, 'projects', payload.projectId, 'snapshotBodies', snap.id);
        writtenBodies.push({ key: bodyKey, body: { html: snap.html, sourceFiles: snap.sourceFiles } });
        ops.push({
          cacheKey: bodyKey,
          bytes: VERSION_BODY_MAX_BYTES,
          apply: batch =>
            batch.set(bodyRef, {
              id: snap.id,
              projectId: payload.projectId,
              ownerId: uid,
              ...('gz' in encoded ? { html: '', gz: Bytes.fromUint8Array(encoded.gz) } : encoded),
              createdAt: serverTimestamp(),
            }),
        });
      }
    }

    // Only update project metadata when it actually changed or new child writes occurred (avoids no-op writes).
    if (projectExists && (metadataChanged || ops.length > 0)) {
      ops.unshift({
        apply: batch =>
          batch.update(projectRef, {
            title,
            isPublic: Boolean(payload.isPublic),
            ...(liveSnapId ? { liveSnapshotId: liveSnapId } : {}),
            updatedAt: serverTimestamp(),
          }),
      });
    }

    // Optionally remove the consumed Home draft inside the same atomic batch.
    if (payload.clearHomeDraft && draftStateCache.get(uid)?.exists !== false) {
      const draftRef = doc(db, 'users', uid, 'drafts', 'current');
      ops.push({
        apply: batch => batch.delete(draftRef),
      });
    }

    const result = (): { ok: true } | { ok: false; message: string } =>
      tooBig.length === 0
        ? { ok: true }
        : {
            ok: false,
            message: `Do cloudu sa nezmestí ${tooBig.join(', ')}. Ostáva len v tomto zariadení, zálohuj si projekt cez Export.`,
          };
    if (ops.length === 0) {
      return result();
    }

    await commitChunkedOps(ops);
    rememberSyncedProject(uid, payload.projectId, nextMetaSig);
    invalidateRecentProjects(uid);
    for (const item of writtenBodies) {
      writeCachedSnapshotBody(item.key, item.body);
    }
    if (payload.clearHomeDraft) {
      draftStateCache.set(uid, { exists: false, signature: '' });
    }
    return result();
  } catch (error) {
    if (isQuotaExceededError(error)) {
      return {
        ok: false,
        quotaExceeded: true,
        message: 'Denná kvóta databázy bola prekročená. Skúste to znova po resete (polnoc Pacific).',
      };
    }
    if (isNotFoundError(error) || isPermissionDeniedError(error)) {
      clearProjectSyncCache(uid, payload.projectId);
      if (await isDeletedCloudProject(uid, payload.projectId).catch(() => false)) return deletedElsewhere;
      if (!repeated && isPermissionDeniedError(error)) {
        // See refusedButGone: put the batch together again from what the cloud really has, usually nothing is left.
        if (payload.clearHomeDraft) {
          const draft = await getDoc(doc(db, 'users', uid, 'drafts', 'current')).catch(() => null);
          if (draft) draftStateCache.set(uid, { exists: draft.exists(), signature: '' });
        }
        return saveCloudProjectBundle(uid, payload, true);
      }
    }
    handleFirestoreError(error, OperationType.WRITE, projectPath);
  }
}

/** Updates only the tiny `pinned` flag on snapshot metadata (no HTML payload rewrite). */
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

/** Updates only the compact `prompt` note on snapshot metadata (never touches immutable body). */
export async function updateCloudSnapshotPrompt(
  uid: string,
  projectId: string,
  snapshotId: string,
  prompt: string,
): Promise<void> {
  if (!isSafeDocId(uid) || !isSafeDocId(projectId) || !isSafeDocId(snapshotId)) return;
  const path = `users/${uid}/projects/${projectId}/snapshots/${snapshotId}`;
  try {
    await updateDoc(doc(db, 'users', uid, 'projects', projectId, 'snapshots', snapshotId), {
      prompt: prompt.trim() || 'Bez popisu',
    });
  } catch (error) {
    if (isQuotaExceededError(error)) return;
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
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

async function isDeletedCloudProject(uid: string, projectId: string): Promise<boolean> {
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

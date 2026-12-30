import type { VersionBody } from '../versionBody';
import type { CloudProjectsPage } from './types';

// --- Bounded in-memory write/read deduplication caches (scoped per uid) ---
export const CACHE_LIMITS = {
  SYNCED_DOC_KEYS_MAX: 2000,
  SYNCED_PROJECTS_MAX: 200,
  SNAPSHOT_BODY_CACHE_MAX: 10,
  RECENT_PROJECTS_TTL_MS: 5000,
} as const;

export const syncedDocKeys = new Set<string>();
export const syncedProjectIds = new Set<string>();
export const syncedProjectMeta = new Map<string, string>();
/** Projects whose complete list of message and version ids is already in `syncedDocKeys`. */
export const fullyKnownProjects = new Set<string>();
export const snapshotBodyCache = new Map<string, VersionBody>();
export const recentProjectsCache = new Map<
  string,
  { fetchedAt: number; pageSize: number; page: CloudProjectsPage }
>();
const syncedProfileFingerprints = new Map<string, string>();
export const draftStateCache = new Map<string, { exists: boolean; signature: string }>();

const PROFILE_CACHE_PREFIX = 'vorkei_profile_fp::';

export function rememberSyncedKey(key: string): void {
  if (syncedDocKeys.has(key)) return;
  if (syncedDocKeys.size >= CACHE_LIMITS.SYNCED_DOC_KEYS_MAX) {
    const oldest = syncedDocKeys.values().next().value;
    if (oldest) syncedDocKeys.delete(oldest);
  }
  syncedDocKeys.add(key);
}

export function rememberSyncedProject(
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

export function projectMetaSignature(
  title: string,
  isPublic: boolean,
  liveSnapshotId: string | null,
): string {
  return `${title}|${isPublic ? '1' : '0'}|${liveSnapshotId ?? ''}`;
}

export function readCachedSnapshotBody(key: string): VersionBody | null {
  const hit = snapshotBodyCache.get(key);
  if (hit === undefined) return null;
  // Refresh LRU order.
  snapshotBodyCache.delete(key);
  snapshotBodyCache.set(key, hit);
  return hit;
}

export function writeCachedSnapshotBody(key: string, body: VersionBody): void {
  if (snapshotBodyCache.has(key)) {
    snapshotBodyCache.delete(key);
  } else if (snapshotBodyCache.size >= CACHE_LIMITS.SNAPSHOT_BODY_CACHE_MAX) {
    const oldest = snapshotBodyCache.keys().next().value;
    if (oldest) snapshotBodyCache.delete(oldest);
  }
  snapshotBodyCache.set(key, body);
}

export function invalidateRecentProjects(uid: string): void {
  recentProjectsCache.delete(uid);
}

export function syncedKey(
  uid: string,
  projectId: string,
  kind: 'msg' | 'snap' | 'body',
  id: string,
): string {
  return `${uid}:${projectId}:${kind}:${id}`;
}

export function projectCacheKey(uid: string, projectId: string): string {
  return `${uid}:${projectId}`;
}

export function readStoredProfileFingerprint(uid: string): string | null {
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

export function writeStoredProfileFingerprint(uid: string, fingerprint: string): void {
  syncedProfileFingerprints.set(uid, fingerprint);
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage.setItem(PROFILE_CACHE_PREFIX + uid, fingerprint);
  } catch {
    /* ignore storage restrictions */
  }
}

export function clearProjectSyncCache(uid: string, projectId: string): void {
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

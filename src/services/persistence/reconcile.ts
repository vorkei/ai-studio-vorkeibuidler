import type { StoredProject, StoredSnapshot } from './db';
import type { CloudMessageRecord } from './cloudStore';
import { sortMessages } from './messageOrder';
import type { VersionBody } from './versionBody';

/** Project fields that can change on more than one device. */
export interface CloudMeta {
  title: string;
  isPublic: boolean;
  liveSnapshotId: string | null;
}

export interface LocalWorkspace {
  project: StoredProject;
  snapshots: StoredSnapshot[];
}

export interface CloudWorkspace {
  project: StoredProject;
  messages: CloudMessageRecord[];
  snapshots: StoredSnapshot[];
}

export type MergedMessage = CloudMessageRecord & { intent?: 'plan' | 'code' | 'auto' };

export interface MergedWorkspace {
  meta: CloudMeta;
  messages: MergedMessage[];
  snapshots: StoredSnapshot[];
  /** Local work that the cloud does not have yet. */
  needsPush: boolean;
  /** Another device added something while this one had unsynced work. */
  remoteChanged: boolean;
}

/** Keeps the local value only when this device changed it since the last successful sync. */
function pick<T>(local: T, cloud: T, base: T | undefined): T {
  return base === undefined || local !== base ? local : cloud;
}

/**
 * Joins unsynced local work with the complete cloud history.
 * Messages and versions are immutable and have unique ids, so nothing from either side is dropped.
 */
export function mergeWorkspaces(local: LocalWorkspace, cloud: CloudWorkspace): MergedWorkspace {
  const base = local.project.cloudMeta;
  const localMessages: MergedMessage[] = (local.project.conversation ?? [])
    .filter(turn => !!turn.id && turn.content.trim().length > 0)
    .map(turn => ({
      id: turn.id!,
      role: turn.role,
      text: turn.content,
      done: true,
      ...(turn.seq !== undefined ? { seq: turn.seq } : {}),
      ...(turn.intent ? { intent: turn.intent } : {}),
    }));

  // Messages: older cloud-only pages, shared history in local order, newer cloud-only, then local-only.
  const localIds = new Set(localMessages.map(m => m.id));
  const cloudIds = new Set(cloud.messages.map(m => m.id));
  const firstShared = cloud.messages.findIndex(m => localIds.has(m.id));
  const olderCloud = firstShared === -1 ? [] : cloud.messages.slice(0, firstShared);
  const newerCloud = (firstShared === -1 ? cloud.messages : cloud.messages.slice(firstShared)).filter(
    m => !localIds.has(m.id),
  );
  const cloudSeq = new Map(cloud.messages.map(m => [m.id, m.seq]));
  const shared = localMessages
    .filter(m => cloudIds.has(m.id))
    .map(m => ({ ...m, seq: m.seq ?? cloudSeq.get(m.id) }));
  const localOnly = localMessages.filter(m => !cloudIds.has(m.id));

  // Versions: reuse local bodies, and renumber local-only versions that collide with another device.
  const localSnaps = new Map(local.snapshots.map(s => [s.id, s]));
  const cloudSnapIds = new Set(cloud.snapshots.map(s => s.id));
  const joined = cloud.snapshots.map(snap => {
    const mine = localSnaps.get(snap.id);
    if (!mine) return { ...snap };
    return {
      ...snap,
      html: mine.html || snap.html,
      ...(mine.msg ? { msg: mine.msg } : {}),
      ...(mine.sourceFiles ? { sourceFiles: mine.sourceFiles } : {}),
    };
  });
  const localOnlySnaps = local.snapshots.filter(s => !cloudSnapIds.has(s.id)).sort((a, b) => a.v - b.v);
  const usedVersions = new Set(joined.map(s => s.v));
  let highest = joined.reduce((max, s) => Math.max(max, s.v), 0);
  for (const snap of localOnlySnaps) {
    const v = usedVersions.has(snap.v) ? highest + 1 : snap.v;
    usedVersions.add(v);
    highest = Math.max(highest, v);
    joined.push({ ...snap, v });
  }
  joined.sort((a, b) => a.v - b.v);

  const meta: CloudMeta = {
    title: pick(local.project.title, cloud.project.title, base?.title),
    isPublic: pick(local.project.isPublic, cloud.project.isPublic, base?.isPublic),
    liveSnapshotId: pick(
      local.project.liveSnapshotId,
      cloud.project.liveSnapshotId,
      base?.liveSnapshotId,
    ),
  };
  if (!meta.liveSnapshotId || !joined.some(s => s.id === meta.liveSnapshotId)) {
    meta.liveSnapshotId = joined[joined.length - 1]?.id ?? null;
  }

  const messages = [...olderCloud, ...shared, ...newerCloud, ...localOnly];
  const oldestLocalVersion = Math.min(...local.snapshots.map(s => s.v));
  return {
    meta,
    // Without positions on both sides the joined order above is the best there is.
    messages: messages.every(m => m.seq !== undefined) ? sortMessages(messages) : messages,
    snapshots: joined,
    needsPush:
      localOnly.length > 0 ||
      localOnlySnaps.length > 0 ||
      meta.title !== cloud.project.title ||
      meta.isPublic !== cloud.project.isPublic ||
      meta.liveSnapshotId !== cloud.project.liveSnapshotId,
    remoteChanged:
      newerCloud.length > 0 ||
      cloud.snapshots.some(s => !localSnaps.has(s.id) && s.v >= oldestLocalVersion),
  };
}

export type CompletedSnapshots<T> =
  | { ok: true; snapshots: T[]; missing: number }
  | { ok: false };

/**
 * Loads every version body that is still lazy (`html: ''`) before a project is copied.
 * A failed read refuses the whole copy; a body that exists nowhere is left out and counted.
 */
export async function completeSnapshotBodies<T extends { id: string; html: string; sourceFiles?: string }>(
  snapshots: T[],
  loadBody: (id: string) => Promise<VersionBody | null>,
): Promise<CompletedSnapshots<T>> {
  const bodies = new Map<string, VersionBody | null>();
  const lazy = snapshots.filter(s => !s.html).map(s => s.id);
  try {
    for (let i = 0; i < lazy.length; i += 5) {
      await Promise.all(lazy.slice(i, i + 5).map(async id => void bodies.set(id, await loadBody(id))));
    }
  } catch {
    return { ok: false };
  }
  const complete = snapshots
    .map(s => (s.html ? s : { ...s, ...bodies.get(s.id) }))
    .filter(s => s.html);
  return { ok: true, snapshots: complete, missing: snapshots.length - complete.length };
}

/** Waits for a promise only up to `ms`; the promise itself keeps running. */
export async function settleWithin<T>(
  work: Promise<T>,
  ms: number,
): Promise<{ done: true; value: T } | { done: false }> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      work.then(value => ({ done: true as const, value })),
      new Promise<{ done: false }>(resolve => {
        timer = setTimeout(() => resolve({ done: false }), ms);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

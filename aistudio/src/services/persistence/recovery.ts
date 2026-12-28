import type { AppState } from '../../stores/useAppStore';
import { persistenceScope } from './db';

type Changes = Pick<AppState, 'snapshots' | 'messages' | 'liveId' | 'liveHtml' | 'vfs' |
  'isPublic' | 'publishedUrl' | 'localVersion' | 'remoteRevision' | 'remoteSnapshotIds'>;
export type Recovery = {
  key: string;
  projectId: string;
  time: number;
  promptDraft: string;
  projectTitle: string;
  changes?: Changes;
  partial?: boolean;
  first?: boolean;
  payload?: boolean;
};

// Each document owns its journal. Never erase another live tab's edits on commit.
const owner = Math.random().toString(36).slice(2);
function prefix(id?: string) {
  const account = 'vorkei:recovery:' + JSON.stringify(persistenceScope().databaseName) + ':';
  return id === undefined ? account : account + JSON.stringify(id) + ':';
}
export function forget(key: string, keepCurrentFor?: string) {
  if (keepCurrentFor && key === prefix(keepCurrentFor) + owner) return;
  if (cached?.key === key) cached = undefined;
  try { localStorage.removeItem(key); localStorage.removeItem(key + ':data'); } catch { /* Storage may be disabled. */ }
}
// Small metadata changes synchronously on every keystroke. Large immutable
// snapshot data is separate and retried on an explicit persistence attempt.
let cached: { key: string; changes: Changes; stored: boolean } | undefined;
let warned: string | undefined;
function warnOnce(s: AppState, key: string, message: string) {
  if (warned === key) return;
  warned = key;
  s.toast(message, 'warn');
}
export function checkpoint(s: AppState, pending = false, textEdit = false) {
  const scope = persistenceScope();
  if (!scope.databaseName || scope.epoch !== s.workspaceEpoch) return false;
  const key = prefix(s.projectId) + owner;
  try {
    if ((!pending || (!s.snapshots.length && !s.messages.length)) && !s.promptDraft) {
      forget(key);
      warned = undefined;
      return true;
    }
    const { snapshots, messages, liveId, liveHtml, vfs, isPublic, publishedUrl,
      localVersion, remoteRevision, remoteSnapshotIds, promptDraft, projectTitle } = s;
    const changes = { snapshots, messages, liveId, liveHtml, vfs, isPublic,
      publishedUrl, localVersion, remoteRevision, remoteSnapshotIds };
    const dataKey = key + ':data';
    if (!pending) {
      localStorage.removeItem(dataKey);
      cached = undefined;
    } else if (!textEdit || cached?.key !== key ||
      Object.entries(changes).some(([k,v]) => Reflect.get(cached!.changes,k) !== v)) {
      cached = { key, changes, stored: false };
      try {
        localStorage.setItem(dataKey, JSON.stringify({ changes }));
        cached.stored = true;
      } catch {
        localStorage.removeItem(dataKey);
      }
    }
    const payload = pending && !!cached?.stored;
    const partial = pending && !payload;
    const metadata = JSON.stringify({ projectId:s.projectId, time:Date.now(), promptDraft,
      projectTitle, payload, partial, first:pending && localVersion === null });
    try {
      localStorage.setItem(key, metadata);
    } catch (error) {
      if (!payload) throw error;
      localStorage.removeItem(dataKey);
      cached!.stored = false;
      localStorage.setItem(key, JSON.stringify({ ...JSON.parse(metadata), payload:false, partial:true }));
    }
    if (pending && !cached?.stored) {
      warnOnce(s, key, 'Záloha obsahuje iba názov a rozpísanú správu. Zmeny kódu sa nezmestili.');
      return false;
    }
    warned = undefined;
    return true;
  } catch {
    warnOnce(s, key, 'Zálohu konceptu sa nepodarilo uložiť.');
    return false;
  }
}
export function discardOwnJournal(id: string) {
  forget(prefix(id) + owner);
}

export function findRecovery(id?: string): Recovery | null {
  let latest: Recovery | null = null;
  try {
    for (const key of Object.keys(localStorage)) {
      if (key.endsWith(':data') || !key.startsWith(prefix(id))) continue;
      let item: Recovery;
      try { item = JSON.parse(localStorage.getItem(key) ?? 'null'); }
      catch { continue; }
      if (typeof item?.promptDraft !== 'string' || typeof item.projectTitle !== 'string') continue;
      if (!Number.isFinite(item.time) || typeof item.projectId !== 'string' || !key.startsWith(prefix(item.projectId))) continue;
      if (latest && item.time <= latest.time) continue;
      const { projectId, time, promptDraft, projectTitle } = item;
      let changes: Changes | undefined;
      if (item.payload) {
        try { item.changes = JSON.parse(localStorage.getItem(key + ':data') ?? 'null')?.changes; }
        catch { item.changes = undefined; }
        if (!item.changes) item.partial = true;
      }
      if (item.changes) {
        const { snapshots, messages, liveId, liveHtml, vfs, isPublic, publishedUrl,
          localVersion, remoteRevision, remoteSnapshotIds } = item.changes;
        if (!Array.isArray(snapshots) || !Array.isArray(messages) || !vfs || !remoteSnapshotIds) continue;
        // Another tab can move lastProject while this project's journal is still pending.
        if (!id && !snapshots.length && !messages.length && !promptDraft.trim()) continue;
        changes = { snapshots, messages, liveId, liveHtml, vfs, isPublic, publishedUrl,
          localVersion, remoteRevision, remoteSnapshotIds };
      } else if (!id && !(item.partial && item.first)) continue;
      latest = { projectId, time, promptDraft, projectTitle, changes, key, partial:item.partial, first:item.first };
    }
  } catch { /* An unreadable journal must not prevent opening the saved project. */ }
  return latest;
}

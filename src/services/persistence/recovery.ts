import type { ActivityStep } from '../../../shared/contracts/schemas';
import { sanitizeActivitySteps } from './activityCache';
import { isStorageQuotaError, keysWithPrefix, removeKeysWithPrefix } from './browserStorage';
import { persistenceScope, type VersionRecord } from './db';

const RECOVERY_PREFIX = 'vorkei_recovery_journal::';

interface JournalMessage {
  id: string;
  role: 'user' | 'assistant' | 'system';
  text: string;
  done?: boolean;
  seq?: number;
  intent?: 'plan' | 'code' | 'auto';
  steps?: ActivityStep[];
}

export interface RecoveryChanges {
  snapshots?: VersionRecord[];
  messages?: JournalMessage[];
  liveId?: string | null;
  liveHtml?: string | null;
  isPublic?: boolean;
}

export interface Recovery {
  key: string;
  projectId: string;
  projectTitle: string;
  promptDraft: string;
  savedAt: number;
  ownerDatabaseName?: string;
  partial?: boolean;
  compacted?: boolean;
  first?: boolean;
  changes?: RecoveryChanges;
}

export interface CheckpointSource {
  projectId: string;
  projectTitle: string;
  promptDraft: string;
  isPublic: boolean;
  snapshots: VersionRecord[];
  messages: Array<JournalMessage & { failed?: boolean }>;
  liveId: string | null;
  liveHtml: string | null;
}

function journalKey(databaseName: string, projectId: string): string {
  return `${RECOVERY_PREFIX}${databaseName}::${projectId}`;
}

function journalPrefix(databaseName: string): string {
  return `${RECOVERY_PREFIX}${databaseName}::`;
}

export function isRecoveryOwnedByCurrentScope(record: Recovery | null | undefined): boolean {
  const scope = persistenceScope();
  if (!record || !scope.databaseName) return false;
  const prefix = journalPrefix(scope.databaseName);
  if (!record.key.startsWith(prefix)) return false;
  if (record.ownerDatabaseName && record.ownerDatabaseName !== scope.databaseName) return false;
  return true;
}

let lastCheckpointCompacted = false;

export function didLastCheckpointCompact(): boolean {
  return lastCheckpointCompacted;
}

function buildCompactRecovery(record: Recovery, mode: 'keep-live' | 'metadata-only'): Recovery {
  if (!record.changes) {
    return { ...record, partial: true, compacted: true };
  }
  const liveId = record.changes.liveId ?? null;
  const compactedSnapshots = record.changes.snapshots?.map(snap => {
    if (mode === 'keep-live' && liveId && snap.id === liveId) {
      return { ...snap, sourceFiles: undefined };
    }
    return {
      ...snap,
      html: '',
      sourceFiles: undefined,
    };
  });
  return {
    ...record,
    partial: true,
    compacted: true,
    changes: {
      ...record.changes,
      snapshots: compactedSnapshots,
      liveHtml: mode === 'keep-live' ? record.changes.liveHtml : null,
    },
  };
}

export function checkpoint(state: CheckpointSource, includeChanges = false, partial = false): boolean {
  lastCheckpointCompacted = false;
  const scope = persistenceScope();
  // Strict per-account lock: never read or write when no account/pilot scope is active.
  if (!scope.databaseName || typeof window === 'undefined') return false;

  const key = journalKey(scope.databaseName, state.projectId);
  const hasPrompt = state.promptDraft.trim().length > 0;
  const hasContent = state.snapshots.length > 0 || state.messages.length > 0 || state.projectTitle !== 'Nový projekt';

  // If the pure Home draft was cleared back to empty, remove the journal entry so F5 stays clean.
  if (!hasPrompt && !hasContent) {
    try {
      window.localStorage.removeItem(key);
    } catch {
      /* ignore */
    }
    return true;
  }

  const record: Recovery = {
    key,
    projectId: state.projectId,
    projectTitle: state.projectTitle,
    promptDraft: state.promptDraft,
    savedAt: Date.now(),
    ownerDatabaseName: scope.databaseName,
    partial: partial || undefined,
    first: state.snapshots.length === 0 && state.messages.length === 0 ? true : undefined,
    changes: includeChanges && (state.snapshots.length > 0 || state.messages.length > 0 || state.isPublic)
      ? {
          snapshots: state.snapshots.length > 0 ? state.snapshots : undefined,
          messages: state.messages.length > 0
            ? state.messages.filter(m => m.done !== false && !m.failed).map(({ id, role, text, done, seq, intent, steps }) => {
                const safeSteps = steps && steps.length > 0 ? sanitizeActivitySteps(steps) : [];
                return {
                  id,
                  role,
                  text,
                  done,
                  ...(seq !== undefined ? { seq } : {}),
                  ...(intent ? { intent } : {}),
                  ...(safeSteps.length > 0 ? { steps: safeSteps } : {}),
                };
              })
            : undefined,
          liveId: state.liveId,
          liveHtml: state.liveHtml,
          isPublic: state.isPublic,
        }
      : undefined,
  };

  try {
    window.localStorage.setItem(key, JSON.stringify(record));
    return true;
  } catch (err) {
    if (!isStorageQuotaError(err) || !record.changes) {
      return false;
    }
    // Progressive compaction keeps live preview first, then falls back to metadata + messages + draft.
    for (const mode of ['keep-live', 'metadata-only'] as const) {
      try {
        window.localStorage.setItem(key, JSON.stringify(buildCompactRecovery(record, mode)));
        lastCheckpointCompacted = true;
        return true;
      } catch (retryErr) {
        if (!isStorageQuotaError(retryErr)) {
          return false;
        }
      }
    }
    return false;
  }
}

/** A journal entry of the active account; null when it is missing, incomplete or belongs to someone else. */
function readRecord(key: string): Recovery | null {
  const raw = window.localStorage.getItem(key);
  if (!raw) return null;
  const parsed = JSON.parse(raw) as Recovery;
  if (!parsed || typeof parsed.promptDraft !== 'string' || typeof parsed.projectId !== 'string') return null;
  const candidate: Recovery = { ...parsed, key };
  return isRecoveryOwnedByCurrentScope(candidate) ? candidate : null;
}

export function findRecovery(preferredProjectId?: string): Recovery | null {
  const scope = persistenceScope();
  // Locked scope never exposes any account's recovery record.
  if (!scope.databaseName || typeof window === 'undefined') return null;

  const prefix = journalPrefix(scope.databaseName);
  try {
    if (preferredProjectId) {
      const exactKey = journalKey(scope.databaseName, preferredProjectId);
      const exact = readRecord(exactKey);
      if (exact) return exact;
    }

    let newest: Recovery | null = null;
    for (const k of keysWithPrefix(prefix)) {
      const candidate = readRecord(k);
      if (!candidate) continue;
      if (!newest || (candidate.savedAt ?? 0) > (newest.savedAt ?? 0)) {
        newest = candidate;
      }
    }
    return newest;
  } catch {
    return null;
  }
}

export function forget(key: string): void {
  const scope = persistenceScope();
  if (!scope.databaseName || typeof window === 'undefined') return;
  const prefix = journalPrefix(scope.databaseName);
  // Defensive guard: refuse to delete keys outside the active account scope.
  if (!key.startsWith(prefix)) return;
  try {
    window.localStorage.removeItem(key);
  } catch {
    /* ignore */
  }
}

export function discardOwnJournal(projectId: string): void {
  const scope = persistenceScope();
  if (!scope.databaseName || typeof window === 'undefined') return;
  const key = journalKey(scope.databaseName, projectId);
  try {
    window.localStorage.removeItem(key);
  } catch {
    /* ignore */
  }
}

export function listRecoveryEntriesForCurrentScope(): Recovery[] {
  const scope = persistenceScope();
  if (!scope.databaseName || typeof window === 'undefined') return [];
  const prefix = journalPrefix(scope.databaseName);
  const items: Recovery[] = [];
  try {
    for (const k of keysWithPrefix(prefix)) {
      const raw = window.localStorage.getItem(k);
      if (!raw) continue;
      const parsed = JSON.parse(raw) as Recovery;
      if (parsed && typeof parsed.projectId === 'string') {
        items.push({ ...parsed, key: k });
      }
    }
  } catch {
    /* ignore */
  }
  return items.sort((a, b) => (b.savedAt ?? 0) - (a.savedAt ?? 0));
}

export function clearAllRecoveryForCurrentScope(): void {
  const scope = persistenceScope();
  if (!scope.databaseName || typeof window === 'undefined') return;
  const prefix = journalPrefix(scope.databaseName);
  removeKeysWithPrefix(prefix);
}

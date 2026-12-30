import type { ActivityStep } from '../../../shared/contracts/schemas';
import { sanitizeActivitySteps } from './activityCache';
import { persistenceScope } from './db';

export const LEGACY_PROMPT_DRAFT_KEY = 'vorkei_prompt_draft';
const RECOVERY_PREFIX = 'vorkei_recovery_journal::';

export interface RecoveryChanges {
  snapshots?: Array<{
    id: string;
    v: number;
    prompt: string;
    kind: string;
    time: string;
    html: string;
    pinned?: boolean;
    msg?: string;
    sourceFiles?: string;
    parentId?: string | null;
  }>;
  messages?: Array<{
    id: string;
    role: 'user' | 'assistant' | 'system';
    text: string;
    done?: boolean;
    seq?: number;
    intent?: 'plan' | 'code' | 'auto';
    steps?: ActivityStep[];
  }>;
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
  snapshots: Array<{
    id: string;
    v: number;
    prompt: string;
    kind: string;
    time: string;
    html: string;
    pinned?: boolean;
    msg?: string;
    sourceFiles?: string;
    parentId?: string | null;
  }>;
  messages: Array<{
    id: string;
    role: 'user' | 'assistant' | 'system';
    text: string;
    done?: boolean;
    seq?: number;
    failed?: boolean;
    intent?: 'plan' | 'code' | 'auto';
    steps?: ActivityStep[];
  }>;
  liveId: string | null;
  liveHtml: string | null;
}

function journalKey(databaseName: string, projectId: string): string {
  return `${RECOVERY_PREFIX}${databaseName}::${projectId}`;
}

function journalPrefix(databaseName: string): string {
  return `${RECOVERY_PREFIX}${databaseName}::`;
}

export function clearLegacySessionDraft(): boolean {
  try {
    if (typeof window === 'undefined' || !window.sessionStorage) return false;
    const existed = window.sessionStorage.getItem(LEGACY_PROMPT_DRAFT_KEY) !== null;
    window.sessionStorage.removeItem(LEGACY_PROMPT_DRAFT_KEY);
    return existed;
  } catch {
    return false;
  }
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

function isLocalStorageQuotaError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { name?: string; code?: number; message?: string };
  return (
    e.name === 'QuotaExceededError' ||
    e.name === 'NS_ERROR_DOM_QUOTA_REACHED' ||
    e.code === 22 ||
    e.code === 1014 ||
    (typeof e.message === 'string' && /quota/i.test(e.message))
  );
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
            ? state.messages.filter(m => m.done !== false && !m.failed).map(({ id, role, text, done, intent, steps }) => {
                const safeSteps = steps && steps.length > 0 ? sanitizeActivitySteps(steps) : [];
                return {
                  id,
                  role,
                  text,
                  done,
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
    if (!isLocalStorageQuotaError(err) || !record.changes) {
      return false;
    }
    // Progressive compaction keeps live preview first, then falls back to metadata + messages + draft.
    for (const mode of ['keep-live', 'metadata-only'] as const) {
      try {
        window.localStorage.setItem(key, JSON.stringify(buildCompactRecovery(record, mode)));
        lastCheckpointCompacted = true;
        return true;
      } catch (retryErr) {
        if (!isLocalStorageQuotaError(retryErr)) {
          return false;
        }
      }
    }
    return false;
  }
}

export function findRecovery(preferredProjectId?: string): Recovery | null {
  const scope = persistenceScope();
  // Locked scope never exposes any account's recovery record.
  if (!scope.databaseName || typeof window === 'undefined') return null;

  const prefix = journalPrefix(scope.databaseName);
  try {
    if (preferredProjectId) {
      const exactKey = journalKey(scope.databaseName, preferredProjectId);
      const raw = window.localStorage.getItem(exactKey);
      if (raw) {
        const parsed = JSON.parse(raw) as Recovery;
        if (parsed && typeof parsed.promptDraft === 'string' && typeof parsed.projectId === 'string') {
          const candidate: Recovery = { ...parsed, key: exactKey };
          if (isRecoveryOwnedByCurrentScope(candidate)) {
            return candidate;
          }
        }
      }
    }

    let newest: Recovery | null = null;
    for (let i = 0; i < window.localStorage.length; i++) {
      const k = window.localStorage.key(i);
      if (!k || !k.startsWith(prefix)) continue;
      const raw = window.localStorage.getItem(k);
      if (!raw) continue;
      const parsed = JSON.parse(raw) as Recovery;
      if (!parsed || typeof parsed.promptDraft !== 'string' || typeof parsed.projectId !== 'string') continue;
      const candidate: Recovery = { ...parsed, key: k };
      if (!isRecoveryOwnedByCurrentScope(candidate)) continue;
      if (!newest || (candidate.savedAt ?? 0) > (newest.savedAt ?? 0)) {
        newest = candidate;
      }
    }
    return newest;
  } catch {
    return null;
  }
}

export function forget(key: string, _projectId?: string): void {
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
    for (let i = 0; i < window.localStorage.length; i++) {
      const k = window.localStorage.key(i);
      if (!k || !k.startsWith(prefix)) continue;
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
  const toDelete: string[] = [];
  for (let i = 0; i < window.localStorage.length; i++) {
    const k = window.localStorage.key(i);
    if (k && k.startsWith(prefix)) toDelete.push(k);
  }
  toDelete.forEach(k => {
    try {
      window.localStorage.removeItem(k);
    } catch {
      /* ignore */
    }
  });
}

import {
  MAX_ACTIVITY_DETAIL_LENGTH,
  MAX_ACTIVITY_STEPS_PER_MESSAGE,
  type ActivityStep,
} from '../../../shared/contracts/schemas';
import { persistenceScope } from './db';

const ACTIVITY_PREFIX = 'vorkei_activity_steps::';
const MAX_MESSAGES_PER_PROJECT = 40;

const VALID_KINDS = new Set<ActivityStep['kind']>([
  'thought',
  'context',
  'phase',
  'artifact',
  'status',
]);

const VALID_STATUSES = new Set<ActivityStep['status']>(['running', 'done', 'error']);

function stripControlChars(value: string): string {
  return value.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '');
}

function cacheKey(databaseName: string, projectId: string): string {
  return `${ACTIVITY_PREFIX}${databaseName}::${projectId}`;
}

function cachePrefix(databaseName: string): string {
  return `${ACTIVITY_PREFIX}${databaseName}::`;
}

/** Validates, sanitizes, and caps activity timeline steps for safe local persistence. */
export function sanitizeActivitySteps(raw: unknown): ActivityStep[] {
  if (!Array.isArray(raw)) return [];
  const out: ActivityStep[] = [];
  for (const item of raw) {
    if (out.length >= MAX_ACTIVITY_STEPS_PER_MESSAGE) break;
    if (!item || typeof item !== 'object') continue;
    const rec = item as Partial<ActivityStep>;
    if (typeof rec.id !== 'string' || !rec.id.trim()) continue;
    if (typeof rec.title !== 'string' || !rec.title.trim()) continue;
    if (!rec.kind || !VALID_KINDS.has(rec.kind)) continue;
    if (!rec.status || !VALID_STATUSES.has(rec.status)) continue;
    const startedAt =
      typeof rec.startedAt === 'number' && Number.isFinite(rec.startedAt) && rec.startedAt >= 0
        ? rec.startedAt
        : 0;
    const endedAt =
      typeof rec.endedAt === 'number' && Number.isFinite(rec.endedAt) && rec.endedAt >= 0
        ? rec.endedAt
        : undefined;
    const detail =
      typeof rec.detail === 'string' && rec.detail.length > 0
        ? stripControlChars(rec.detail).slice(0, MAX_ACTIVITY_DETAIL_LENGTH)
        : undefined;

    out.push({
      id: rec.id.trim().slice(0, 80),
      kind: rec.kind,
      title: stripControlChars(rec.title.trim()).slice(0, 120),
      ...(detail ? { detail } : {}),
      status: rec.status,
      startedAt,
      ...(endedAt !== undefined ? { endedAt } : {}),
    });
  }
  return out;
}

/** Appends or merges a thought summary delta into an assistant message's activity steps. */
export function applyThoughtDeltaToSteps(
  steps: ActivityStep[] | undefined,
  stepId: string,
  delta: string,
  done = false,
  nowTs = Date.now(),
): ActivityStep[] {
  const list = steps ? [...steps] : [];
  const idx = list.findIndex(s => s.id === stepId);
  if (idx === -1) {
    if (!delta && done) return list;
    if (list.length >= MAX_ACTIVITY_STEPS_PER_MESSAGE) return list;
    const clean = stripControlChars(delta).slice(0, MAX_ACTIVITY_DETAIL_LENGTH);
    list.push({
      id: stepId.slice(0, 80),
      kind: 'thought',
      title: 'Myšlienka',
      ...(clean ? { detail: clean } : {}),
      status: done ? 'done' : 'running',
      startedAt: nowTs,
      ...(done ? { endedAt: nowTs } : {}),
    });
    return list;
  }

  const current = list[idx];
  const merged = delta
    ? stripControlChars(`${current.detail ?? ''}${delta}`).slice(0, MAX_ACTIVITY_DETAIL_LENGTH)
    : current.detail;
  list[idx] = {
    ...current,
    ...(merged ? { detail: merged } : {}),
    status: done ? 'done' : current.status,
    ...(done ? { endedAt: current.endedAt ?? nowTs } : {}),
  };
  return list;
}

/** Marks all currently running steps as finished with an explicit terminal status. */
export function finalizeRunningSteps(
  steps: ActivityStep[] | undefined,
  finalStatus: 'done' | 'error' = 'done',
  nowTs = Date.now(),
): ActivityStep[] {
  if (!steps || steps.length === 0) return [];
  return steps.map(step =>
    step.status === 'running'
      ? {
          ...step,
          status: finalStatus,
          endedAt: step.endedAt ?? nowTs,
        }
      : step,
  );
}

/** Saves a compact per-account map of messageId -> ActivityStep[] in localStorage. */
export function saveProjectActivityMap(
  projectId: string,
  messages: ReadonlyArray<{ id: string; steps?: ActivityStep[] }>,
): boolean {
  const scope = persistenceScope();
  if (!scope.databaseName || typeof window === 'undefined' || !projectId) return false;

  const map: Record<string, ActivityStep[]> = {};
  const withSteps = messages.filter(m => m.steps && m.steps.length > 0).slice(-MAX_MESSAGES_PER_PROJECT);
  for (const msg of withSteps) {
    const clean = sanitizeActivitySteps(msg.steps);
    if (clean.length > 0) {
      map[msg.id] = clean;
    }
  }

  const key = cacheKey(scope.databaseName, projectId);
  try {
    if (Object.keys(map).length === 0) {
      window.localStorage.removeItem(key);
    } else {
      window.localStorage.setItem(key, JSON.stringify(map));
    }
    return true;
  } catch (err) {
    const isQuota =
      err instanceof Error &&
      (err.name === 'QuotaExceededError' ||
        err.name === 'NS_ERROR_DOM_QUOTA_REACHED' ||
        /quota/i.test(err.message));
    if (!isQuota || withSteps.length === 0) return false;
    // Progressive fallback keeps the most recent messages with shorter details instead of dropping all timelines.
    const tiers: Array<{ maxMessages: number; maxDetail: number }> = [
      { maxMessages: 15, maxDetail: 800 },
      { maxMessages: 5, maxDetail: 320 },
    ];
    for (const tier of tiers) {
      const compactMap: Record<string, ActivityStep[]> = {};
      for (const msg of withSteps.slice(-tier.maxMessages)) {
        const clean = sanitizeActivitySteps(msg.steps).map(step => ({
          ...step,
          ...(step.detail ? { detail: step.detail.slice(0, tier.maxDetail) } : {}),
        }));
        if (clean.length > 0) {
          compactMap[msg.id] = clean;
        }
      }
      try {
        window.localStorage.setItem(key, JSON.stringify(compactMap));
        return true;
      } catch {
        /* try tighter tier */
      }
    }
    return false;
  }
}

/** Reads cached activity timelines strictly for the active account scope. */
export function loadProjectActivityMap(projectId: string): Record<string, ActivityStep[]> {
  const scope = persistenceScope();
  if (!scope.databaseName || typeof window === 'undefined' || !projectId) return {};
  try {
    const raw = window.localStorage.getItem(cacheKey(scope.databaseName, projectId));
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out: Record<string, ActivityStep[]> = {};
    for (const [msgId, val] of Object.entries(parsed as Record<string, unknown>)) {
      const clean = sanitizeActivitySteps(val);
      if (clean.length > 0) out[msgId] = clean;
    }
    return out;
  } catch {
    return {};
  }
}

/** Hydrates missing client-only activity timelines onto restored messages. */
export function attachCachedActivity<T extends { id: string; steps?: ActivityStep[] }>(
  projectId: string,
  messages: T[],
): T[] {
  if (!projectId || messages.length === 0) return messages;
  const cached = loadProjectActivityMap(projectId);
  if (Object.keys(cached).length === 0) return messages;
  return messages.map(msg => {
    if (msg.steps && msg.steps.length > 0) return msg;
    const found = cached[msg.id];
    return found && found.length > 0 ? { ...msg, steps: found } : msg;
  });
}

export function clearProjectActivity(projectId: string): void {
  const scope = persistenceScope();
  if (!scope.databaseName || typeof window === 'undefined' || !projectId) return;
  try {
    window.localStorage.removeItem(cacheKey(scope.databaseName, projectId));
  } catch {
    /* ignore */
  }
}

export function clearAllActivityForCurrentScope(): void {
  const scope = persistenceScope();
  if (!scope.databaseName || typeof window === 'undefined') return;
  const prefix = cachePrefix(scope.databaseName);
  const toDelete: string[] = [];
  for (let i = 0; i < window.localStorage.length; i++) {
    const k = window.localStorage.key(i);
    if (k && k.startsWith(prefix)) toDelete.push(k);
  }
  for (const k of toDelete) {
    try {
      window.localStorage.removeItem(k);
    } catch {
      /* ignore */
    }
  }
}

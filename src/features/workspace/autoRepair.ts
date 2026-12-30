import type { GenerationMode } from '../../../shared/contracts';
import type { PreviewCheckResult, PreviewIssue } from './previewCheck';

export interface AppHealth {
  issues: PreviewIssue[];
  /** 0 is an app without a known fault. */
  score: number;
  /** False when the check could not run; that says nothing about the app and must not cost money. */
  known: boolean;
}

const WEIGHT: Record<PreviewIssue['kind'], number> = {
  frozen: 20,
  empty: 20,
  crash: 10,
  covered: 1,
  overflow: 1,
  unreachable: 1,
};

/** An app that stops answering or removes the check is a faulty app, never a quiet pass. */
export function healthOf(result: PreviewCheckResult): AppHealth {
  if (result.status === 'not-tested') {
    const frozen = result.reason === 'timeout' || result.reason === 'invalid-report';
    return frozen
      ? { issues: [{ kind: 'frozen', label: '', widths: [] }], score: WEIGHT.frozen, known: true }
      : { issues: [], score: 0, known: false };
  }
  const score = result.issues.reduce((sum, issue) => sum + WEIGHT[issue.kind], 0);
  return { issues: result.issues, score, known: true };
}

/** The quick mode only reports what it found, so it stays quick and cheap. */
export const REPAIRS_BY_MODE: Record<GenerationMode, number> = { fast: 0, balanced: 1, deep: 2 };

export interface RepairTools {
  check: (html: string) => Promise<AppHealth>;
  /** One paid call. Null when no whole page came back. */
  repair: (html: string, issues: PreviewIssue[], attempt: number) => Promise<string | null>;
  onRepair?: (attempt: number, health: AppHealth) => void;
}

export interface Improvement {
  html: string;
  health: AppHealth;
  attempts: number;
}

/**
 * Checks a new version and lets AI repair what a machine can see. A repaired page is kept only when
 * it is measurably better, so the person always ends with the best version that was made.
 */
export async function improveVersion(html: string, maxRepairs: number, tools: RepairTools): Promise<Improvement> {
  let best = { html, health: await tools.check(html) };
  let attempts = 0;
  while (attempts < maxRepairs && best.health.known && best.health.score > 0) {
    attempts += 1;
    tools.onRepair?.(attempts, best.health);
    const candidate = await tools.repair(best.html, best.health.issues, attempts);
    if (!candidate) break;
    const health = await tools.check(candidate);
    if (!health.known || health.score >= best.health.score) break;
    best = { html: candidate, health };
  }
  return { ...best, attempts };
}

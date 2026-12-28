import { describe, expect, it } from 'vitest';
import { summarizeAttempts, type AttemptRecord } from '../../../tools/evals/metrics';

const attempt = (value: Partial<AttemptRecord> & Pick<AttemptRecord, 'caseId' | 'kind' | 'attempt' | 'status'>): AttemptRecord => ({ mode: 'recorded', ...value });

describe('eval metrics', () => {
  it('never counts NOT TESTED as PASS and keeps failures in the denominator', () => {
    const metrics = summarizeAttempts([
      attempt({ caseId: 'edit-1', kind: 'edit', attempt: 1, status: 'PASS', regressionStatus: 'PASS', newFeatureStatus: 'PASS', durationMs: 10 }),
      attempt({ caseId: 'edit-2', kind: 'edit', attempt: 1, status: 'FAIL', regressionStatus: 'PASS', newFeatureStatus: 'FAIL', durationMs: 20 }),
      attempt({ caseId: 'repair-1', kind: 'repair', attempt: 1, status: 'NOT TESTED' }),
      attempt({ caseId: 'repair-2', kind: 'repair', attempt: 1, status: 'BLOCKED' }),
    ]);
    expect(metrics.firstPass).toEqual({ pass: 1, total: 4, rate: 1 / 4 });
    expect(metrics.failedCases).toBe(1);
    expect(metrics.notTestedCases).toBe(1);
    expect(metrics.blockedCases).toBe(1);
    expect(metrics.editWithoutRegression).toEqual({ pass: 1, total: 2, rate: 0.5 });
  });

  it('counts a later successful repair separately from first pass', () => {
    const metrics = summarizeAttempts([
      attempt({ caseId: 'repair-1', kind: 'repair', attempt: 1, status: 'FAIL', durationMs: 30 }),
      attempt({ caseId: 'repair-1', kind: 'repair', attempt: 2, status: 'PASS', durationMs: 40 }),
    ]);
    expect(metrics.firstPass.pass).toBe(0);
    expect(metrics.afterRepair).toEqual({ pass: 1, total: 1, rate: 1 });
    expect(metrics.p50Ms).toBe(30);
    expect(metrics.p95Ms).toBe(40);
  });
});

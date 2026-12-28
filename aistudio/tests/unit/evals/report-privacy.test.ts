/* @vitest-environment node */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

/* Runs the real command, so stdout, stderr and both report files are covered. All values are synthetic. */
const root = resolve(__dirname, '../../..');
const canaries = ['SYNTHETIC_SECRET_DO_NOT_USE', 'synthetic@example.test', 'REFERENCE_CANARY_7f3a'];
const leak = canaries.join(' ');
const valid = { caseId: 'edit-1', kind: 'edit', attempt: 1, status: 'PASS', regressionStatus: 'PASS', newFeatureStatus: 'PASS', durationMs: 12 };
let directory: string;
let name: string;
const report = (extension: string) => join(root, 'docs/reports', `${name}.${extension}`);

function record(content: string, output = `docs/reports/${name}`) {
  const input = join(directory, 'input.json');
  writeFileSync(input, content);
  const run = spawnSync(join(root, 'node_modules/.bin/tsx'), ['tools/evals/run-evals.ts', '--mode=recorded', `--input=${input}`, `--output=${output}`], { cwd: root, encoding: 'utf8' });
  const files = ['json', 'html'].filter(extension => existsSync(report(extension))).map(extension => readFileSync(report(extension), 'utf8'));
  return { code: run.status, text: `${run.stdout}${run.stderr}`, files };
}
function expectNoCanary(...texts: string[]) {
  for (const text of texts) for (const canary of canaries) expect(text).not.toContain(canary);
}

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), 'eval-privacy-'));
  name = `evals-privacy-test-${directory.slice(-6)}`;
});
afterEach(() => {
  rmSync(directory, { recursive: true, force: true });
  for (const extension of ['json', 'html']) rmSync(report(extension), { force: true });
});

describe('recorded eval reports', () => {
  it('drops raw output and unknown fields, keeps the public fields and metrics', () => {
    const run = record(JSON.stringify({ attempts: [{ ...valid, output: leak, note: leak, nested: { env: leak } }] }));
    expect(run.code).toBe(0);
    expect(run.files).toHaveLength(2);
    expectNoCanary(run.text, ...run.files);
    const json = JSON.parse(run.files[0]) as { attempts: unknown[]; metrics: { firstPass: unknown } };
    expect(json.attempts).toEqual([{ ...valid, mode: 'recorded' }]);
    expect(json.metrics.firstPass).toEqual({ pass: 1, total: 1, rate: 1 });
  });

  it.each([
    ['caseId', leak], ['caseId', '<img src=x onerror=alert(1)>'], ['kind', leak], ['attempt', leak], ['attempt', 0],
    ['status', leak], ['regressionStatus', leak], ['newFeatureStatus', leak], ['durationMs', leak], ['durationMs', -1],
  ])('refuses an invalid %s (%s) without a report and names only the field', (field, value) => {
    const run = record(JSON.stringify([valid, { ...valid, [field]: value }]));
    expect(run.code).not.toBe(0);
    expect(run.files).toEqual([]);
    expect(run.text).toContain('BLOCKED');
    expect(run.text).toContain(field);
    expectNoCanary(run.text);
  });

  it.each([['broken JSON', `${leak} {`], ['no attempts', JSON.stringify({ text: leak })], ['attempt is text', JSON.stringify([leak])], ['empty', '[]']])('refuses %s without repeating its content', (_label, content) => {
    const run = record(content);
    expect(run.code).not.toBe(0);
    expect(run.files).toEqual([]);
    expect(run.text).toContain('BLOCKED');
    expectNoCanary(run.text);
  });

  it('refuses to write outside docs/reports', () => {
    const run = record(JSON.stringify([valid]), `docs/reports/../${name}`);
    expect(run.code).not.toBe(0);
    expect(existsSync(join(root, 'docs', `${name}.json`))).toBe(false);
  });
});

describe('every eval report', () => {
  it('writes only the public fields of a mock attempt too', async () => {
    const { publicAttempt } = await import('../../../tools/evals/metrics');
    const attempt = publicAttempt({ ...valid, mode: 'mock', output: leak, extra: leak } as never);
    expect(attempt).toEqual({ ...valid, mode: 'mock' });
  });
});

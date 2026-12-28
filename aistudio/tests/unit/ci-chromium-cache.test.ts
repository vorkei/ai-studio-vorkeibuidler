// @vitest-environment node
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

it('keys Chromium on both lockfiles and retains the 20-minute job limit', () => {
  const job = readFileSync('.github/workflows/ci.yml', 'utf8').split('\n  test:')[1].split(/\n {2}\w[^ ]*:/)[0];
  expect(job).toContain('timeout-minutes: 20');
  expect(job).toContain("hashFiles('package-lock.json', 'tools/ci/package-lock.json')");
  expect(job).toContain('path: ~/.cache/ms-playwright');
  expect(job).toContain('npx playwright install-deps chromium');
  expect(job).toContain("if: steps.chromium.outputs.cache-hit != 'true'");
  expect(job.match(/npx playwright install chromium/g)).toHaveLength(2);
});

import { expect, test } from '@playwright/test';
import { CASES } from '../scripts/eval/cases.ts';
import { Lab } from '../scripts/eval/measure.ts';
import { REFERENCE_APPS } from '../scripts/eval/referenceApps.ts';

/* The measurement itself: without this nobody could tell a bad app from a bad check. */
let lab: Lab;
test.beforeAll(async ({ browser }) => {
  lab = await Lab.open(browser);
});
test.afterAll(() => lab.close());

const fine = { complete: true, errors: [], layout: [], action: null, lost: [], axe: [], ok: true };

for (const evalCase of CASES) {
  const app = REFERENCE_APPS[evalCase.id];

  test(`F5 eval ${evalCase.id}: a working app passes, a broken one does not`, async () => {
    const first = app.build(false);
    expect(await lab.measure(evalCase, 'create', first, null)).toEqual(fine);
    const broken = first.replace(app.spoil[0], () => app.spoil[1]);
    expect(broken).not.toBe(first);
    const result = await lab.measure(evalCase, 'create', broken, null);
    expect(result.ok).toBe(false);
    expect(result.action).toBeTruthy();
  });

  test(`F5 eval ${evalCase.id}: the second edit`, async () => {
    const [first, edited] = [app.build(false), app.build(true)];
    expect(await lab.measure(evalCase, 'edit2', edited, first)).toEqual(fine);
    // An answer that ignores the edit must not pass.
    expect((await lab.measure(evalCase, 'edit2', first, first)).ok).toBe(false);
  });
}

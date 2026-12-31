import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { expect, test } from '@playwright/test';
import { writeComparison } from '../scripts/eval/compare.ts';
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

  const refuses = async ([from, to]: [string, string]) => {
    const first = app.build(false);
    const broken = first.replace(from, () => to);
    expect(broken).not.toBe(first);
    const result = await lab.measure(evalCase, 'create', broken, null);
    expect(result.ok, `accepted: ${from} → ${to}`).toBe(false);
    expect(result.action).toBeTruthy();
  };

  test(`F5 eval ${evalCase.id}: a working app passes, a broken one does not`, async () => {
    expect(await lab.measure(evalCase, 'create', app.build(false), null)).toEqual(fine);
    await refuses(app.spoil);
  });

  // Each one plays the app again in real time, so together they would not fit into the limit of one test.
  for (const [index, change] of (app.alsoSpoil ?? []).entries()) {
    test(`F5 eval ${evalCase.id}: broken in another way does not pass (${index + 1})`, () => refuses(change));
  }

  test(`F5 eval ${evalCase.id}: the second edit`, async () => {
    const [first, edited] = [app.build(false), app.build(true)];
    expect(await lab.measure(evalCase, 'edit2', edited, first)).toEqual(fine);
    // An answer that ignores the edit must not pass.
    expect((await lab.measure(evalCase, 'edit2', first, first)).ok).toBe(false);
    if (!app.spoilEdited) return;
    const [from, to] = app.spoilEdited;
    const broken = edited.replace(from, () => to);
    expect(broken).not.toBe(edited);
    expect((await lab.measure(evalCase, 'edit2', broken, first)).action).toBeTruthy();
  });
}

test('F5 eval: the blind comparison hides which version is which until the end', async ({ page }, info) => {
  const answers = { html: '', text: '', error: null, ms: 0, usd: 0, repairs: 0, lostParts: false, tokens: {} };
  for (const name of ['pred', 'po']) {
    fs.mkdirSync(info.outputPath(name, 'answers'), { recursive: true });
    for (const id of ['kanban-1-create', 'pexeso-1-create']) {
      const html = `<!doctype html><title>x</title><h1>verzia ${name}</h1><script>document.title = '</' + 'script>'</script>`;
      fs.writeFileSync(info.outputPath(name, 'answers', `${id}.json`), JSON.stringify({ ...answers, html }));
    }
  }
  const target = info.outputPath('porovnanie.html');
  expect(writeComparison(info.outputPath('pred'), info.outputPath('po'), target)).toBe(2);
  // The way a person opens it.
  await page.goto(pathToFileURL(target).href);
  for (let i = 0; i < 2; i++) {
    await expect(page.locator('#step')).toHaveText(`${i + 1} z 2`);
    expect(await page.locator('body').innerText()).not.toMatch(/pred|po\b/);
    const left = await page.locator('#left').getAttribute('srcdoc');
    await page.locator(left?.includes('verzia po') ? '#a' : '#b').click();
  }
  await expect(page.locator('#result')).toHaveText('po: lepšia 2×, pred: lepšia 0×, rovnaké: 0×');
});

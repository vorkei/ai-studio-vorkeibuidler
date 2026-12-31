import { fileURLToPath } from 'node:url';
import { chromium, expect, test, type Page } from '@playwright/test';
import { open, state, user, type Sent, type StreamEvent } from './support/app.ts';

const page1 = (body: string) =>
  `<!doctype html><html lang="sk"><head><title>Appka</title></head><body>${body}</body></html>`;
const GOOD = page1('<h1>Opravená appka</h1>');
const BROKEN = page1('<h1>Rozbitá appka</h1><script>chybaFunkcia();</script>');
const WORSE = page1('<h1>Horšia appka</h1><div style="width:3000px">x</div><script>inaChyba();</script>');

const LOST = { names: [], storageKeys: ['ulohy'], forms: 0, buttons: 2, shrunkBy: 0 };
const send = (html: string, lost?: typeof LOST): StreamEvent[] => [
  { type: 'phase', phase: 'code' },
  { type: 'text', delta: 'Appka je pripravená.' },
  { type: 'html', html },
  { type: 'done', hasHtml: true, summary: 'ok', ...(lost ? { lost } : {}) },
];

type Repair = Sent & { autoRepair?: boolean; mode: string };

async function create(page: Page, answers: string[], mode = 'balanced') {
  const { sent } = await open(page, user('oprava'), n => send(answers[Math.min(n, answers.length) - 1]));
  await page.evaluate(
    m => (window.__store.getState() as unknown as { setGenerationMode: (mode: string) => void }).setGenerationMode(m),
    mode,
  );
  await page.locator('#homeInput').fill('Appka na úlohy');
  await page.locator('#homeSend').click();
  return sent as Repair[];
}

/** The titles and details of the steps under the last answer. */
const steps = async (page: Page) => {
  const { messages } = await state(page);
  const last = messages.at(-1) as unknown as { steps?: Array<{ title: string; detail?: string }> };
  return (last.steps ?? []).map(step => `${step.title}: ${step.detail ?? ''}`).join('\n');
};

test('F5: a broken new app is repaired without being asked and both versions stay', async ({ page }) => {
  const sent = await create(page, [BROKEN, GOOD]);
  await expect.poll(async () => (await state(page)).liveHtml, { timeout: 40_000 }).toBe(GOOD);
  await expect.poll(() => steps(page)).toContain('Chyby sú opravené.');
  const s = await state(page);
  expect(s.generating).toBe(false);
  expect(s.snapshots.map(item => item.html)).toEqual([BROKEN, GOOD]);
  expect(sent).toHaveLength(2);
  expect(sent[1]).toMatchObject({ autoRepair: true, mode: 'balanced', currentHtml: BROKEN });
  expect(sent[1].prompt).toContain('chybaFunkcia is not defined');
  await expect.poll(async () => (await state(page)).saveStatus, { timeout: 20_000 }).toBe('server');
});

test('F5: a repair that makes things worse is thrown away and the faults are shown', async ({ page }) => {
  const sent = await create(page, [BROKEN, WORSE, GOOD], 'deep');
  await expect.poll(() => steps(page), { timeout: 40_000 }).toContain('Oprava nepomohla, ostáva pôvodná verzia.');
  const s = await state(page);
  expect(s.liveHtml).toBe(BROKEN);
  expect(s.snapshots).toHaveLength(1);
  expect(sent).toHaveLength(2);
  await expect(page.getByText('Kontrola našla 1 problém')).toBeVisible();
});

test('F5: the quick mode only reports faults, and a good app costs nothing more', async ({ page }) => {
  const sent = await create(page, [BROKEN, GOOD], 'fast');
  await expect.poll(() => steps(page), { timeout: 40_000 }).toContain('Kontrola appky: Našla 1 problém.');
  expect(sent).toHaveLength(1);
  await page.evaluate(() => window.__store.getState().generate('Oprav to', undefined, [], 'code'));
  await expect.poll(() => steps(page), { timeout: 40_000 }).toContain('Bez chyby na telefóne');
  expect(sent).toHaveLength(2);
  expect(sent[1].autoRepair).toBeUndefined();
});

test('F5: Stop ends the automatic repair and keeps the first version', async ({ page }) => {
  let repairs = 0;
  await open(page, user('stop'), () => send(BROKEN));
  // Registered later, so it is asked first: the repair never gets an answer.
  await page.context().route('**/api/generate', async route => {
    if (!(route.request().postDataJSON() as Repair).autoRepair) return route.fallback();
    repairs += 1;
  });
  await page.locator('#homeInput').fill('Appka na úlohy');
  await page.locator('#homeSend').click();
  await expect.poll(() => repairs, { timeout: 40_000 }).toBe(1);
  expect((await state(page)).generating).toBe(true);
  await page.evaluate(() =>
    (window.__store.getState() as unknown as { cancelGeneration: () => void }).cancelGeneration(),
  );
  await expect.poll(async () => (await state(page)).generating).toBe(false);
  await expect.poll(() => steps(page)).toContain('Zastavená, verzia ostáva bez zmeny.');
  expect((await state(page)).liveHtml).toBe(BROKEN);
  expect((await state(page)).snapshots).toHaveLength(1);
});

test('F5: a repair that drops a part of the app is not taken', async ({ page }) => {
  await open(page, user('strata'), n => (n === 1 ? send(BROKEN) : send(GOOD, LOST)));
  await page.locator('#homeInput').fill('Appka na úlohy');
  await page.locator('#homeSend').click();
  await expect.poll(() => steps(page), { timeout: 40_000 }).toContain('Oprava nepomohla, ostáva pôvodná verzia.');
  expect((await state(page)).liveHtml).toBe(BROKEN);
});

test('F5: an edit that drops something says so, shows the difference and can be taken back', async ({ page }) => {
  const EDITED = page1('<h1>Upravená appka</h1>');
  await open(page, user('strazca'), n => (n === 1 ? send(GOOD) : send(EDITED, LOST)));
  await page.locator('#homeInput').fill('Appka na úlohy');
  await page.locator('#homeSend').click();
  await expect.poll(() => steps(page), { timeout: 40_000 }).toContain('Bez chyby');
  await expect(page.getByText('Po úprave chýba')).toHaveCount(0);
  await page.evaluate(() => window.__store.getState().generate('Zmeň farbu nadpisu', undefined, [], 'code'));
  await expect(page.getByText('Po úprave chýba: 2 tlačidlá, čítanie uložených dát.')).toBeVisible({ timeout: 20_000 });
  await page.getByRole('button', { name: 'Porovnať', exact: true }).click();
  await expect(page.getByText('Opravená appka').first()).toBeVisible();
  await page.getByRole('button', { name: 'Vrátiť predošlú' }).click();
  await expect.poll(async () => (await state(page)).liveHtml).toBe(GOOD);
  await expect(page.getByText('Po úprave chýba')).toHaveCount(0);
  expect((await state(page)).snapshots).toHaveLength(2);
});

test('F5: the faults of a browser extension are not blamed on the app and cost nothing', async ({ baseURL }) => {
  const extension = fileURLToPath(new URL('./support/extension', import.meta.url));
  // Extensions run only in the whole Chromium.
  const context = await chromium.launchPersistentContext('', {
    channel: 'chromium',
    baseURL,
    args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`],
  });
  try {
    const page = await context.newPage();
    const sent = await create(page, [GOOD, BROKEN, GOOD]);
    await expect(page.locator('html')).toHaveAttribute('data-extension', 'here');
    await expect.poll(() => steps(page), { timeout: 40_000 }).toContain('Bez chyby na telefóne');
    expect(sent).toHaveLength(1);
    await expect(page.frameLocator('iframe[title="Náhľad projektu"]').getByRole('heading', { name: 'Opravená appka' })).toBeVisible();
    await expect(page.getByText('V aplikácii nastala chyba')).toHaveCount(0);
    await expect(page.frameLocator('iframe[title="Náhľad projektu"]').getByRole('dialog')).toHaveCount(0);
    // The faults of the app itself are still found, and only those.
    await page.evaluate(() => window.__store.getState().generate('Zmeň to', undefined, [], 'code'));
    await expect.poll(() => steps(page), { timeout: 40_000 }).toContain('Chyby sú opravené.');
    expect(sent).toHaveLength(3);
    expect(sent[2].prompt).toContain('chybaFunkcia is not defined');
    expect(sent[2].prompt).not.toContain('rozšírenia');
  } finally {
    await context.close();
  }
});

/** The preview check gets no measurements from its first `count` runs, as when the browser stops for a while. */
const stallChecks = (page: Page, count: number) =>
  page.addInitScript(limit => {
    if (window !== window.top) return;
    const stalled = new Set<string>();
    window.addEventListener('message', event => {
      const data = event.data as { previewCheck?: string; findings?: unknown } | null;
      if (!data?.previewCheck || !('findings' in data)) return;
      if (stalled.size < limit) stalled.add(data.previewCheck);
      if (stalled.has(data.previewCheck)) event.stopImmediatePropagation();
    });
  }, count);

test('F5: one check that got stuck does not call a good app faulty and costs nothing', async ({ page }) => {
  await stallChecks(page, 1);
  const sent = await create(page, [GOOD, BROKEN]);
  await expect.poll(() => steps(page), { timeout: 40_000 }).toContain('Bez chyby na telefóne');
  expect(sent).toHaveLength(1);
});

test('F5: an app that gets stuck in both checks is still reported', async ({ page }) => {
  await stallChecks(page, 2);
  const sent = await create(page, [GOOD], 'fast');
  await expect.poll(() => steps(page), { timeout: 45_000 }).toContain('Našla 1 problém.');
  expect(sent).toHaveLength(1);
});

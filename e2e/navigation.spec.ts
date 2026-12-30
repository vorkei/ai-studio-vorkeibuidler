import { expect, test, type Page } from '@playwright/test';
import { answer, generate, open, page1, reload, state, user, wipeDevice } from './support/app.ts';

const PHONE = { width: 390, height: 844 };
const path = (page: Page) => new URL(page.url()).pathname;
const back = (page: Page) => page.evaluate(() => window.history.back());

test('F4.3: every screen has an address and a reload returns to the same place', async ({ page }) => {
  await open(page, user('nav'));
  expect(path(page)).toBe('/');
  await generate(page, 'Prvá');
  await generate(page, 'Druhá');
  await page.evaluate(() => (window.__store.getState() as unknown as { setMode: (m: string) => void }).setMode('work'));
  const { projectId, snapshots } = await state(page);
  await expect.poll(() => path(page)).toBe(`/project/${projectId}`);

  await page.evaluate(id => (window.__store.getState() as unknown as { viewSnapshot: (i: string) => void }).viewSnapshot(id), snapshots[0].id);
  await expect.poll(() => path(page)).toBe(`/project/${projectId}/v/1`);
  await wipeDevice(page);
  await reload(page);
  await expect.poll(() => path(page)).toBe(`/project/${projectId}/v/1`);
  await expect(page.frameLocator('iframe[title="Náhľad projektu"]').getByText('Verzia 1')).toBeVisible();

  await page.goto('/templates');
  await expect(page.getByRole('heading', { name: 'Šablóny projektov' })).toBeVisible();
  await page.goto('/projects');
  await expect(page.getByRole('dialog')).toBeVisible();
  expect(path(page)).toBe('/projects');
  await back(page);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.locator('#homeInput')).toBeVisible();

  await page.goto('/project/cudzi_projekt');
  await expect(page.locator('#homeInput')).toBeVisible();
  await expect(page.getByText('Projekt sa nenašiel')).toBeVisible();
  expect(path(page)).toBe('/');
});

test('F4.3: Back on a phone closes the top window first and then changes the screen', async ({ page }) => {
  await page.setViewportSize(PHONE);
  await open(page, user('back'));
  await page.locator('#homeInput').fill('Zoznam úloh');
  await page.locator('#homeSend').click();
  await expect(page.locator('#promptInput')).toBeVisible();
  await expect.poll(async () => (await state(page)).saveStatus, { timeout: 20_000 }).toBe('server');
  const projectPath = `/project/${(await state(page)).projectId}`;
  await expect.poll(() => path(page)).toBe(projectPath);

  // A window closed by Back.
  await page.getByRole('button', { name: /Prílohy|Pridať/ }).first().click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await back(page);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.locator('#promptInput')).toBeVisible();
  expect(path(page)).toBe(projectPath);

  // A window closed by its own button must not need one more Back.
  await page.getByRole('button', { name: /Prílohy|Pridať/ }).first().click();
  await page.getByRole('button', { name: 'Zavrieť panel' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await back(page);
  await expect(page.locator('#homeInput')).toBeVisible();
  expect(path(page)).toBe('/');

  // The project list, then a project from it, then Back again.
  await page.locator('#mobileDrawerBtn').click();
  await page.getByRole('button', { name: 'Projekty', exact: true }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  expect(path(page)).toBe('/projects');
  await back(page);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.locator('#homeInput')).toBeVisible();
  await page.evaluate(() => window.history.forward());
  await expect(page.getByRole('dialog')).toBeVisible();
});

test('F4.3: a new version in the preview adds no step to the Back button', async ({ page }) => {
  await open(page, user('frames'));
  await page.locator('#homeInput').fill('Zoznam úloh');
  await page.locator('#homeSend').click();
  const preview = page.frameLocator('iframe[title="Náhľad projektu"]');
  await expect(preview.getByText('Verzia 1')).toBeVisible();
  await generate(page, 'Druhá');
  await expect(preview.getByText('Verzia 2')).toBeVisible();
  await generate(page, 'Tretia');
  await expect(preview.getByText('Verzia 3')).toBeVisible();
  await back(page);
  await expect(page.locator('#homeInput')).toBeVisible();
});

test('F4.3: leaving the editor by Back keeps the typed code as a version', async ({ page }) => {
  await open(page, user('draft'));
  await page.locator('#homeInput').fill('Zoznam úloh');
  await page.locator('#homeSend').click();
  await expect.poll(async () => (await state(page)).saveStatus, { timeout: 20_000 }).toBe('server');
  await page.evaluate(() => window.__store.getState().setTab('code'));
  await page.getByLabel(/^Editor súboru/).fill(page1('ručne'));
  await back(page);
  await expect(page.locator('#homeInput')).toBeVisible();
  expect((await state(page)).liveHtml).toBe(page1('ručne'));
});

for (const [name, viewport] of [['phone', PHONE], ['desktop', { width: 1440, height: 900 }]] as const) {
  test(`F4 done: from signing in to a working first version with one request (${name})`, async ({ page }) => {
    await page.setViewportSize(viewport);
    const { sent } = await open(page, user('first'), answer);
    await expect(page.getByRole('radio', { name: 'Vytvoriť' })).toBeChecked();
    await page.locator('#homeInput').fill('Zoznam úloh pre rodinu');
    await page.locator('#homeSend').click();
    if (name === 'phone') await page.getByRole('button', { name: 'Vyskúšať' }).click();
    await expect(page.frameLocator('iframe[title="Náhľad projektu"]').getByText('Verzia 1')).toBeVisible();
    expect(sent.map(s => (s as unknown as { intent: string }).intent)).toEqual(['code']);
  });
}

test('F4.1: „Najprv plán“ is kept, asks for a plan and a template still creates the app', async ({ page }) => {
  const { sent } = await open(page, user('plan'));
  await page.getByRole('radio', { name: 'Najprv plán' }).click();
  await reload(page);
  await expect(page.getByRole('radio', { name: 'Najprv plán' })).toBeChecked();
  await page.locator('#homeInput').fill('Zoznam úloh');
  await page.locator('#homeSend').click();
  await expect.poll(() => sent.length).toBe(1);
  await expect.poll(async () => (await state(page)).generating).toBe(false);
  await page.goto('/');
  await page.locator('#homeChips button').first().click();
  await expect.poll(() => sent.length).toBe(2);
  expect(sent.map(s => (s as unknown as { intent: string }).intent)).toEqual(['plan', 'code']);
});

test('F4.4: the interface promises only what works', async ({ page }) => {
  await page.context().route('**/api/usage', r =>
    r.fulfill({ json: { ok: true, data: { limit: 50, remaining: 43, resetsAt: Date.now() + 3_600_000 } } }),
  );
  await open(page, user('truth'));
  await expect(page.getByText('z 50 požiadaviek na AI')).toBeVisible();
  await expect(page.getByText('43', { exact: true })).toBeVisible();
  for (const text of ['kreditov', 'Súkromný', 'v0 Balík']) await expect(page.getByText(text)).toHaveCount(0);
  await page.goto('/templates');
  await expect(page.locator('iframe[title="Ukážka: Kanban nástenka"]')).toBeVisible();
  await expect(page.getByText(/src\/|\.tsx/)).toHaveCount(0);
});

test('F4.4: „Skočiť na koniec“ is offered only while the end of the last answer is out of sight', async ({ page }) => {
  const long = Array.from({ length: 60 }, (_, i) => `Riadok ${i + 1}.`).join('\n\n');
  await open(page, user('jump'), n => [
    { type: 'phase', phase: 'code' },
    { type: 'text', delta: n === 1 ? long : 'Krátka odpoveď' },
    { type: 'html', html: page1(n) },
    { type: 'done', hasHtml: true, summary: 'ok' },
  ]);
  await page.locator('#homeInput').fill('Zoznam úloh');
  await page.locator('#homeSend').click();
  await expect.poll(async () => (await state(page)).saveStatus, { timeout: 20_000 }).toBe('server');
  // The second question comes from the chat, so the chat has to be on the screen first.
  await expect(page.locator('#promptInput')).toBeVisible();
  await generate(page, 'Druhá');
  const jump = page.getByRole('button', { name: 'Skočiť na koniec' });
  const scroll = (by: number) =>
    page.getByText('Krátka odpoveď').first().evaluate((el, y) => {
      let list = el.parentElement;
      while (list && getComputedStyle(list).overflowY !== 'auto') list = list.parentElement;
      list!.scrollTo({ top: y < 0 ? list!.scrollHeight - list!.clientHeight + y : y, behavior: 'instant' });
    }, by);
  await scroll(-150);
  await page.waitForTimeout(400);
  await expect(page.getByText('Krátka odpoveď').first()).toBeInViewport();
  await expect(jump).toHaveCount(0);
  await scroll(0);
  await expect(jump).toBeVisible();
  await jump.click();
  await expect(jump).toHaveCount(0);
});

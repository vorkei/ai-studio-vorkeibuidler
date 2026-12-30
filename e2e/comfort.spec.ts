import { expect, test, type Locator, type Page } from '@playwright/test';
import { generate, open, state, user, type StreamEvent } from './support/app.ts';

const APP = '<!doctype html><html lang="sk"><head><title>Zoznam</title></head><body><h1>Zoznam</h1><button>Pridať</button></body></html>';
const respond = (n: number): StreamEvent[] => [
  { type: 'phase', phase: 'code' },
  { type: 'text', delta: 'Hotovo.' },
  { type: 'html', html: APP.replace('Pridať', `Pridať ${n}`) },
  { type: 'done', hasHtml: true, summary: 'ok' },
];
const preview = (page: Page) => page.locator('iframe[title="Náhľad projektu"]');

/** Goes by Tab only, the way someone without a mouse does. */
async function tabTo(page: Page, target: Locator, most = 60): Promise<void> {
  for (let i = 0; i < most; i++) {
    if (await target.evaluate(el => el === document.activeElement).catch(() => false)) return;
    await page.keyboard.press('Tab');
  }
  throw new Error(`Tab did not reach ${target}`);
}
const focusInDialog = (page: Page) => page.evaluate(() => Boolean(document.activeElement?.closest('[role="dialog"]')));

test('F6: from an idea to a change, a version and an export by keyboard only', async ({ browser }) => {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await open(page, user('keys'), respond);

  await tabTo(page, page.locator('#homeInput'));
  await page.keyboard.type('Zoznam úloh');
  await tabTo(page, page.getByRole('button', { name: 'Vytvoriť projekt' }));
  await page.keyboard.press('Enter');
  await expect(preview(page)).toBeVisible();
  await expect.poll(async () => (await state(page)).generating).toBe(false);

  await tabTo(page, page.locator('#promptInput'));
  await page.keyboard.type('Pridaj filter');
  await page.keyboard.press('Enter');
  await expect.poll(async () => (await state(page)).snapshots.length).toBe(2);
  await expect.poll(async () => (await state(page)).generating).toBe(false);

  await tabTo(page, page.getByRole('button', { name: 'Kód', exact: true }));
  await page.keyboard.press('Enter');
  await expect(page.getByLabel('Editor súboru index.html')).toBeVisible();

  const history = page.getByRole('button', { name: /históriu verzií/ });
  await tabTo(page, history);
  await page.keyboard.press('Space');
  const rail = page.getByRole('complementary', { name: 'Verzie' });
  await expect(rail).toBeVisible();
  await tabTo(page, rail.getByRole('button', { name: 'Obnoviť' }).first());
  await page.keyboard.press('Enter');
  await expect(rail.getByRole('heading', { name: 'Verzia 1 · aktívna' }).or(rail.getByRole('heading', { name: 'Verzia 3 · aktívna' }))).toBeVisible();

  const exportButton = page.getByTitle(/^Exportovať HTML/);
  await tabTo(page, exportButton);
  await page.keyboard.press('Enter');
  const html = page.getByRole('dialog').getByRole('button', { name: /HTML/ });
  await tabTo(page, html);
  const download = page.waitForEvent('download');
  await page.keyboard.press('Enter');
  expect((await download).suggestedFilename()).toMatch(/\.html$/);
  await page.close();
});

test('F6: a window keeps the focus, Escape closes only the top one and the focus goes back', async ({ browser }) => {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await open(page, user('focus'), respond);
  await generate(page, 'Zoznam úloh');

  const actions = page.getByRole('button', { name: 'Viac akcií pracoviska' });
  await actions.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('menuitem').first()).toBeFocused();
  await page.keyboard.press('End');
  await expect(page.getByRole('menuitem').last()).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('menu')).toHaveCount(0);
  await expect(actions).toBeFocused();

  const exportButton = page.getByTitle(/^Exportovať HTML/);
  await exportButton.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog')).toHaveCount(1);
  for (const key of ['Tab', 'Shift+Tab']) {
    for (let i = 0; i < 12; i++) {
      await page.keyboard.press(key);
      expect(await focusInDialog(page)).toBe(true);
    }
  }

  // The second window lies over the first one.
  await page.keyboard.press('Control+p');
  await expect(page.getByRole('dialog')).toHaveCount(2);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(1);
  await expect(page.getByRole('dialog', { name: 'Exportovať projekt' })).toBeVisible();
  expect(await focusInDialog(page)).toBe(true);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(exportButton).toBeFocused();
  await page.close();
});

test('F6: on a phone one press shows the app and messages never cover the send button', async ({ browser }) => {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true });
  await open(page, user('phone'), respond);
  await generate(page, 'Zoznam úloh');
  await page.getByRole('tab', { name: /Chat/ }).tap();
  await expect(page.locator('#promptInput')).toBeVisible();
  await page.getByRole('tab', { name: /Náhľad/ }).tap();
  await expect(preview(page)).toBeVisible();
  await page.getByRole('tab', { name: /Chat/ }).tap();
  await generate(page, 'Pridaj filter');
  await expect(page.getByRole('tab', { name: /Náhľad nová verzia/ })).toBeVisible();

  // The keyboard of the phone leaves about half of the height.
  await page.setViewportSize({ width: 390, height: 430 });
  await page.evaluate(() => (window.__store.getState() as unknown as { toast: (t: string) => void }).toast('Skúšobné oznámenie'));
  const toast = page.getByText('Skúšobné oznámenie');
  await expect(toast).toBeVisible();
  const send = (await page.locator('[data-send-intent]').first().boundingBox())!;
  const box = (await toast.boundingBox())!;
  expect(box.y + box.height).toBeLessThan(send.y);
  expect(send.y + send.height).toBeLessThanOrEqual(430);
  await page.close();
});

test('F6: the split, the width of the app and the history stay as they were left', async ({ browser }) => {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await open(page, user('split'), respond);
  await generate(page, 'Zoznam úloh');
  const chat = page.getByRole('region', { name: 'Chat' });
  const width = async () => Math.round((await chat.boundingBox())!.width);
  const handle = page.getByRole('separator', { name: 'Šírka chatu' });

  const box = (await handle.boundingBox())!;
  const before = await width();
  await page.mouse.move(box.x + 4, 400);
  await page.mouse.down();
  // Over the app of the user, which would otherwise take the pointer.
  await page.mouse.move(box.x + 104, 420, { steps: 5 });
  await page.mouse.up();
  expect(await width()).toBe(before + 100);
  await handle.focus();
  await page.keyboard.press('Home');
  expect(await width()).toBe(320);
  await page.keyboard.press('ArrowRight');
  expect(await width()).toBe(344);

  const frame = await preview(page).elementHandle();
  const inside = () => page.frameLocator('iframe[title="Náhľad projektu"]').locator('html').evaluate(() => window.innerWidth);
  await page.getByRole('radio', { name: 'Mobil' }).click();
  expect(await inside()).toBe(390);
  await page.getByRole('radio', { name: 'Tablet' }).click();
  expect(await inside()).toBe(820);
  // The app keeps running, only its place changes.
  expect(await frame!.evaluate(el => el.isConnected)).toBe(true);

  await page.getByRole('button', { name: 'Ukázať históriu verzií' }).click();
  const rail = page.getByRole('complementary', { name: 'Verzie' });
  await expect(rail).toBeVisible();
  await page.reload();
  await expect(rail).toBeVisible({ timeout: 20_000 });
  expect(await width()).toBe(344);
  await rail.getByRole('button', { name: 'Zavrieť históriu verzií' }).click();
  await expect(rail).toHaveCount(0);
  await page.close();
});

test('F6: nothing moves for longer than 250 ms and nothing at all for people who asked for calm', async ({ browser }) => {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });
  await open(page, user('calm'), respond);
  await page.getByRole('button', { name: 'Účet a menu' }).click();
  await page.keyboard.press('Escape');
  await page.locator('#mobileDrawerBtn').click();
  const running = () => page.evaluate(() => document.getAnimations().map(a => Number(a.effect?.getComputedTiming().duration)));
  expect((await running()).filter(ms => ms > 1)).toEqual([]);
  await page.keyboard.press('Escape');
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.locator('#mobileDrawerBtn').click();
  const loud = await running();
  expect(loud.length).toBeGreaterThan(0);
  expect(Math.max(...loud)).toBeLessThanOrEqual(250);
  await page.close();
});

import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import JSZip from 'jszip';
import { EMULATOR, generate, open, page1, reload, signIn, state, user } from './support/app.ts';

/** Everything in this browser that belongs to the account; the sign-in library keeps its own data. */
const leftovers = (page: Page) =>
  page.evaluate(async () => {
    const databases = (await indexedDB.databases()).map(d => d.name ?? '').filter(n => n.startsWith('vorkei-account'));
    const keys = [...Object.keys(localStorage), ...Object.keys(sessionStorage)];
    return [...databases, ...keys.filter(key => key.includes('vorkei-account') || key.startsWith('vorkei_profile'))];
  });

const signOut = (page: Page) => page.getByRole('button', { name: 'Odhlásiť sa' }).first().click();
const login = (page: Page) => page.getByRole('button', { name: /Google/ });
const dialog = (page: Page) => page.getByRole('dialog', { name: 'Neodoslaná práca' });

test('F3.3: after signing out nothing of the account stays, and the work is back after signing in', async ({ page }) => {
  const name = user('out');
  await open(page, name);
  const calls: string[] = [];
  await page.route('**/api/github/disconnect', route => {
    calls.push(route.request().headers()['authorization'] ?? '');
    return route.fulfill({ json: { ok: true } });
  });
  await generate(page, 'Zoznam úloh');
  const { projectId } = await state(page);
  expect(await leftovers(page)).not.toEqual([]);

  await signOut(page);
  await expect(login(page)).toBeVisible();
  await expect.poll(() => leftovers(page)).toEqual([]);
  expect((await state(page)).snapshots).toEqual([]);
  expect(calls).toHaveLength(1);
  expect(calls[0]).toMatch(/^Bearer /);

  await signIn(page, name);
  await expect.poll(async () => (await state(page)).projectId).toBe(projectId);
  expect((await state(page)).liveHtml).toBe(page1(1));
});

test('F3.3: unsent work is never deleted without a clear answer', async ({ page }) => {
  await open(page, user('unsent'));
  await generate(page, 'Prvá');
  await page.context().route(EMULATOR, r => r.abort());
  await generate(page, 'Druhá', 'local');
  await page.evaluate(() => window.__store.getState().setPromptDraft('Rozpísaná myšlienka'));

  await signOut(page);
  await expect(dialog(page)).toBeVisible({ timeout: 20_000 });
  await dialog(page).getByRole('button', { name: 'Zrušiť' }).click();
  await expect(dialog(page)).toBeHidden();
  expect((await state(page)).snapshots).toHaveLength(2);

  await signOut(page);
  await expect(dialog(page)).toBeVisible({ timeout: 20_000 });
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    dialog(page).getByRole('button', { name: 'Stiahnuť zálohu' }).click(),
  ]);
  const zip = await JSZip.loadAsync(readFileSync(await download.path()));
  const files = Object.keys(zip.files);
  const newest = files.find(file => file.endsWith('v2/index.html'));
  expect(newest, files.join('\n')).toBeTruthy();
  expect(await zip.file(newest!)!.async('string')).toBe(page1(2));
  const talk = await zip.file(files.find(file => file.endsWith('rozhovor.txt'))!)!.async('string');
  expect(talk).toContain('Druhá');
  expect(talk).toContain('Rozpísaná myšlienka');
  expect(await leftovers(page)).not.toEqual([]);

  await dialog(page).getByRole('button', { name: 'Odhlásiť a vymazať' }).click();
  await expect(login(page)).toBeVisible();
  await expect.poll(() => leftovers(page)).toEqual([]);
});

test('F3.3: an idea on the home page is sent to the account before signing out', async ({ page }) => {
  const name = user('idea');
  await open(page, name);
  await page.locator('#homeInput').fill('Appka na recepty');
  await signOut(page);
  await expect(login(page)).toBeVisible();
  await expect.poll(() => leftovers(page)).toEqual([]);
  await signIn(page, name);
  await expect(page.locator('#homeInput')).toHaveValue('Appka na recepty');
});

test('F3.3: another open tab is signed out too and its unsaved text is not lost', async ({ page, context }) => {
  const name = user('tabs');
  await open(page, name);
  await generate(page, 'Prvá');
  const second = await context.newPage();
  await second.goto(`/project/${(await state(page)).projectId}`);
  await expect(second.locator('#promptInput')).toBeVisible({ timeout: 20_000 });
  await second.evaluate(() => {
    window.__store.getState().goEditor();
    window.__store.getState().setSaveOpenEditor(() => {
      window.__store.getState().setSaveOpenEditor(null);
      window.__store.getState().saveEditedCode('<!doctype html><title>Z druhej karty</title>', 'Ručne');
      return true;
    });
  });

  await signOut(page);
  await expect(login(page)).toBeVisible({ timeout: 20_000 });
  await expect(login(second)).toBeVisible();
  await second.waitForTimeout(1500);
  expect(await leftovers(page)).toEqual([]);

  await signIn(page, name);
  await expect.poll(async () => (await state(page)).liveHtml).toContain('Z druhej karty');
});

test('F3.3: cleaning interrupted in the middle is finished at the next start', async ({ page }) => {
  const name = user('crash');
  await open(page, name);
  await generate(page, 'Prvá');
  const mine = await leftovers(page);
  // Another account signed out here, but the tab was closed before the deletion finished.
  await page.evaluate(async () => {
    const old = 'vorkei-account-stary';
    localStorage.setItem('vorkei_wipe_pending', JSON.stringify([old]));
    localStorage.setItem(`vorkei_recovery_journal::${old}::p1`, '{}');
    localStorage.setItem(`vorkei_scoped_db::${old}`, '{}');
    await new Promise<void>(resolve => {
      const request = indexedDB.open(old, 1);
      request.onsuccess = () => {
        request.result.close();
        resolve();
      };
    });
  });
  expect((await leftovers(page)).length).toBeGreaterThan(mine.length);
  await reload(page);
  await expect.poll(() => leftovers(page)).toEqual(mine);
  expect(await page.evaluate(() => localStorage.getItem('vorkei_wipe_pending'))).toBeNull();
});

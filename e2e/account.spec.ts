import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import JSZip from 'jszip';
import { EMULATOR, accountExists, accountId, cloudPaths, generate, open, page1, reload, state, user } from './support/app.ts';

const openAccount = async (page: Page) => {
  await page.getByRole('button', { name: 'Účet a menu' }).click();
  await page.getByRole('menuitem', { name: 'Účet a údaje' }).click();
  await expect(page.getByRole('heading', { name: 'Účet a údaje' })).toBeVisible();
};
const noGitHub = (page: Page, status = 200) =>
  page.route('**/api/github/disconnect', route => route.fulfill({ status, json: { ok: status === 200 } }));
const newProject = (page: Page) =>
  page.evaluate(() => (window.__store.getState() as unknown as { newProject: () => void }).newProject());

const confirmDeletion = async (page: Page) => {
  await page.getByRole('button', { name: 'Zmazať účet' }).click();
  const dialog = page.getByRole('dialog', { name: 'Natrvalo zmazať účet?' });
  const sure = dialog.getByRole('button', { name: 'Zmazať navždy' });
  await expect(sure).toBeDisabled();
  await dialog.getByRole('textbox').fill('vymazať');
  await sure.click();
};

test('F8.1: the account page has its own address and says what leaves for whom', async ({ page }) => {
  await open(page, user('acc'));
  await openAccount(page);
  await expect(page).toHaveURL(/\/account$/);
  for (const name of ['Google Gemini', 'Google Firebase', 'GitHub', 'Toto zariadenie']) {
    await expect(page.getByRole('heading', { name, exact: true })).toBeVisible();
  }
  await expect(page.getByText('NÁVRH – na kontrolu právnikom')).toBeVisible();
  await page.goBack();
  await expect(page.locator('#homeInput')).toBeVisible();
  await page.goto('/account');
  await expect(page.getByRole('heading', { name: 'Účet a údaje' })).toBeVisible({ timeout: 20_000 });
});

test('F8.1: the export holds every version, conversation and record, also what is only in this device', async ({ page }) => {
  const name = user('exp');
  await open(page, name);
  await generate(page, 'Prvá appka');
  const first = await state(page);
  await newProject(page);
  await generate(page, 'Druhá appka');
  await generate(page, 'Druhá úprava');
  const second = await state(page);
  // The last change never reaches the cloud.
  await page.route('**/Write/channel**', r => r.abort());
  await generate(page, 'Iba v zariadení', 'local');
  await openAccount(page);
  const [download] = await Promise.all([
    page.waitForEvent('download', { timeout: 25_000 }),
    page.getByRole('button', { name: 'Stiahnuť všetky údaje' }).click(),
  ]);
  const zip = await JSZip.loadAsync(readFileSync(await download.path()));
  const files = Object.keys(zip.files);
  const data = JSON.parse(await zip.file('udaje.json')!.async('string'));
  expect(data.account.email).toBe(`${name}@example.com`);
  expect(data.projects.map((p: { id: string }) => p.id).toSorted()).toEqual([first.projectId, second.projectId].toSorted());
  const newer = data.projects.find((p: { id: string }) => p.id === second.projectId);
  expect(newer.versions).toHaveLength(3);
  expect(JSON.stringify(newer.messages)).toContain('Iba v zariadení');
  const pages = await Promise.all(
    files.filter(f => /\/v\d+\/index\.html$/.test(f)).map(f => zip.file(f)!.async('string')),
  );
  expect(pages.toSorted()).toEqual([page1(1), page1(2), page1(3), page1(4)].toSorted());
});

test('F8.1: an export that cannot be complete is not offered as complete', async ({ page }) => {
  await open(page, user('expoff'));
  await generate(page, 'Prvá appka');
  await openAccount(page);
  await page.context().route(EMULATOR, r => r.abort());
  await page.context().setOffline(true);
  const button = page.getByRole('button', { name: 'Stiahnuť všetky údaje' });
  await expect(button).toBeDisabled();
  await expect(page.getByText(/Na export a zmazanie účtu treba pripojenie/)).toBeVisible();
});

test('F8.1: deleting the account leaves nothing in the cloud, in the sign-in service and in the browser', async ({ page }) => {
  const name = user('del');
  await open(page, name);
  await noGitHub(page);
  await generate(page, 'Prvá');
  await newProject(page);
  await generate(page, 'Druhá');
  const { projectId } = await state(page);
  await page.evaluate(id => window.__store.getState().deleteProject(id), projectId);
  const uid = await accountId(page);
  await expect.poll(async () => (await cloudPaths(uid)).some(path => path.includes('/deletedProjects/'))).toBe(true);
  expect(await accountExists(`${name}@example.com`)).toBe(true);

  await openAccount(page);
  await confirmDeletion(page);
  await expect(page.getByRole('button', { name: /Google/ })).toBeVisible({ timeout: 25_000 });
  expect(await cloudPaths(uid)).toEqual([]);
  expect(await accountExists(`${name}@example.com`)).toBe(false);
  const left = await page.evaluate(async () => [
    ...(await indexedDB.databases()).map(d => d.name ?? '').filter(n => n.startsWith('vorkei-account')),
    ...[...Object.keys(localStorage), ...Object.keys(sessionStorage)].filter(k => k.includes('vorkei-account') || k.startsWith('vorkei_profile')),
  ]);
  expect(left).toEqual([]);
});

test('F8.1: a deletion that stopped in the middle can be finished', async ({ page }) => {
  const name = user('half');
  await open(page, name);
  await noGitHub(page);
  await generate(page, 'Prvá');
  await generate(page, 'Druhá');
  const uid = await accountId(page);
  await openAccount(page);
  // The sign-in service refuses after everything in the cloud is gone.
  await page.route(/accounts:delete/, r => r.abort());
  await confirmDeletion(page);
  const failed = page.getByRole('dialog', { name: 'Zmazanie sa nedokončilo' });
  await expect(failed).toBeVisible({ timeout: 25_000 });
  expect(await accountExists(`${name}@example.com`)).toBe(true);
  await page.unroute(/accounts:delete/);
  await failed.getByRole('button', { name: 'Skúsiť znova' }).click();
  await expect(page.getByRole('button', { name: /Google/ })).toBeVisible({ timeout: 25_000 });
  expect(await cloudPaths(uid)).toEqual([]);
  expect(await accountExists(`${name}@example.com`)).toBe(false);
});

test('F8.1: nothing is deleted when GitHub cannot be disconnected', async ({ page }) => {
  await open(page, user('gh'));
  await noGitHub(page, 503);
  await generate(page, 'Prvá');
  const uid = await accountId(page);
  const before = await cloudPaths(uid);
  await openAccount(page);
  await confirmDeletion(page);
  const failed = page.getByRole('dialog', { name: 'Zmazanie sa nedokončilo' });
  await expect(failed).toBeVisible({ timeout: 25_000 });
  expect(await cloudPaths(uid)).toEqual(before);
  await failed.getByRole('button', { name: 'Zavrieť', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Účet a údaje' })).toBeVisible({ timeout: 25_000 });
  await page.goto('/');
  await reload(page);
  expect((await state(page)).snapshots).toHaveLength(1);
});

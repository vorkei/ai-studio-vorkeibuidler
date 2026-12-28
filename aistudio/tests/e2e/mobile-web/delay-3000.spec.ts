import { test, expect, type Page } from '@playwright/test';
import fs from 'node:fs';

/* Scenáre s oneskorením mock AI 3000 ms. Zrušenie na serveri sa overuje z logu backendu
   (MOCK_SERVER_LOG), ktorý CI zapisuje; riadok "[mock-ai] zrušené na serveri" vzniká pri prerušení. */
const SERVER_LOG = process.env.MOCK_SERVER_LOG;
const PROMPT = 'Vytvor jednoduché počítadlo s tlačidlami';
const input = (page: Page) => page.getByLabel('Zadanie pre AI');
const send = (page: Page) => page.getByLabel('Odoslať');
const stop = (page: Page) => page.getByLabel('Zastaviť generovanie');
const newChat = (page: Page) => page.getByLabel('Nový chat');
const cancelledCount = () => {
  if (!SERVER_LOG || !fs.existsSync(SERVER_LOG)) return 0;
  return (fs.readFileSync(SERVER_LOG, 'utf8').match(/zrušené na serveri/g) || []).length;
};

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await expect(input(page)).toBeVisible({ timeout: 20_000 });
});

test('stop počas generovania vráti UI do pokoja a server beh zruší', async ({ page }) => {
  const before = cancelledCount();
  await input(page).fill(PROMPT);
  await send(page).click();
  await expect(stop(page)).toBeVisible({ timeout: 15_000 });
  await stop(page).click();
  await expect(stop(page)).toHaveCount(0, { timeout: 10_000 });
  await expect(input(page)).toBeVisible();
  if (SERVER_LOG) {
    await expect.poll(cancelledCount, { timeout: 20_000 }).toBeGreaterThan(before);
  }
});

test('nový chat počas generovania beh ukončí a aplikácia nespadne', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(String(e)));
  await input(page).fill(PROMPT);
  await send(page).click();
  await expect(stop(page)).toBeVisible({ timeout: 15_000 });
  await newChat(page).click();
  await expect(stop(page)).toHaveCount(0, { timeout: 15_000 });
  await expect(input(page)).toBeVisible();
  expect(errors).toEqual([]);
});

test('prompt po stope spustí novú generáciu', async ({ page }) => {
  await input(page).fill(PROMPT);
  await send(page).click();
  await expect(stop(page)).toBeVisible({ timeout: 15_000 });
  await stop(page).click();
  await expect(stop(page)).toHaveCount(0, { timeout: 10_000 });
  await input(page).fill(PROMPT + ' druhý pokus');
  await send(page).click();
  await expect(stop(page)).toBeVisible({ timeout: 15_000 });
  await expect(stop(page)).toHaveCount(0, { timeout: 80_000 });
  await expect(input(page)).toBeVisible();
});

test('vypnutý backend: aplikácia zostane použiteľná a generovanie nebeží', async ({ page }) => {
  await page.route('**/api/**', route => route.abort('connectionrefused'));
  await input(page).fill(PROMPT);
  await send(page).click();
  await expect(stop(page)).toHaveCount(0, { timeout: 20_000 });
  await input(page).fill('kontrola');
  await expect(input(page)).toHaveValue('kontrola');
});

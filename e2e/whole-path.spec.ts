import { expect, test, type Page } from '@playwright/test';
import { answer } from '../scripts/tests/fakeGemini.ts';
import { clickInPreview, state, user } from './support/app.ts';
import { fakeGoogle, googleButton } from './support/google.ts';
import { serveWholeApp } from './support/wholeApp.ts';

/*
 * The steps that a person does by hand after a deployment, here with the real button, the real server
 * and the real saving. Other tests give the browser a ready answer, so the two halves meet only here.
 */
test.describe.configure({ mode: 'serial' });

let app: Awaited<ReturnType<typeof serveWholeApp>>;
test.beforeAll(async () => {
  app = await serveWholeApp();
});
test.afterAll(() => app.close());

const list = (title: string) => `<!doctype html><html lang="sk"><head><meta charset="utf-8"><title>${title}</title></head><body>
<h1>${title}</h1><input id="uloha" aria-label="Úloha"><button id="pridat">Pridať</button><ul id="zoznam"></ul>
<script>document.getElementById('pridat').onclick = () => {
  const row = document.createElement('li');
  row.textContent = document.getElementById('uloha').value;
  document.getElementById('zoznam').append(row);
};</script></body></html>`;

const preview = (page: Page) => page.frameLocator('iframe[title="Náhľad projektu"]');

async function signInAndAsk(page: Page, name: string, idea: string) {
  await fakeGoogle(page.context(), [{ as: name }]);
  await page.goto(app.url);
  await googleButton(page).click();
  await page.locator('#homeInput').fill(idea);
  await page.locator('#homeSend').click();
}

async function ask(page: Page, text: string) {
  await page.locator('#promptInput').fill(text);
  await page.locator('#promptInput').press('Enter');
}

test('from the Google button to a working app, a change and another device', async ({ page, browser }) => {
  app.begin((request, n) => ({ text: [answer(list(n === 0 ? 'Úlohy' : 'Úlohy rodiny'))(request)], status: 'completed' }));
  const name = user('cesta');
  await signInAndAsk(page, name, 'Zoznam úloh s pridávaním');
  await expect(preview(page).getByRole('heading', { name: 'Úlohy' })).toBeVisible({ timeout: 20_000 });
  await preview(page).getByLabel('Úloha').fill('Kúpiť chlieb');
  await clickInPreview(preview(page).getByRole('button', { name: 'Pridať' }));
  await expect(preview(page).getByRole('listitem')).toHaveText('Kúpiť chlieb');

  await ask(page, 'Zmeň nadpis na Úlohy rodiny');
  await expect(preview(page).getByRole('heading', { name: 'Úlohy rodiny' })).toBeVisible({ timeout: 20_000 });
  await expect(page.locator('#saveStatus')).toContainText('Cloud', { timeout: 20_000 });
  await expect.poll(async () => (await state(page)).saveStatus).toBe('server');
  const { projectId } = await state(page);

  // The change went to the model with the page it changes, and nothing was paid twice.
  expect(app.asked).toHaveLength(2);
  expect(JSON.stringify(app.asked[0].input)).toContain('Zoznam úloh s pridávaním');
  expect(JSON.stringify(app.asked[1].input)).toContain('Zmeň nadpis na Úlohy rodiny');
  expect(JSON.stringify(app.asked[1].input)).toContain('id=\\"zoznam\\"');

  const elsewhere = await browser.newContext();
  await fakeGoogle(elsewhere, [{ as: name }]);
  const other = await elsewhere.newPage();
  await other.goto(`${app.url}/project/${projectId}`);
  await googleButton(other).click();
  await expect(preview(other).getByRole('heading', { name: 'Úlohy rodiny' })).toBeVisible({ timeout: 20_000 });
  expect((await state(other)).snapshots).toHaveLength(2);
  await elsewhere.close();
});

test('a wrong Gemini key is said plainly, and after the repair the same project goes on', async ({ page }) => {
  // This is how Google refuses a wrong key: 400, not 401.
  app.begin((request, n) =>
    n === 0
      ? { httpStatus: 400, message: 'API key not valid. Please pass a valid API key.' }
      : { text: [answer(list('Úlohy'))(request)], status: 'completed' },
  );
  await signInAndAsk(page, user('kluc'), 'Zoznam úloh');
  await expect(page.getByText('Server nemá platný kľúč GEMINI_API_KEY').first()).toBeVisible({ timeout: 20_000 });
  expect(await state(page)).toMatchObject({ generating: false, snapshots: [] });
  await ask(page, 'Skús to znova');
  await expect(preview(page).getByRole('heading', { name: 'Úlohy' })).toBeVisible({ timeout: 20_000 });
});

test('the balance falls with each request and after the last one the person learns when to come back', async ({ page }) => {
  process.env.DAILY_REQUESTS_PER_ACCOUNT = '1';
  try {
    app.begin(request => ({ text: [answer(list('Úlohy'))(request)], status: 'completed' }));
    await signInAndAsk(page, user('limit'), 'Zoznam úloh');
    await expect(preview(page).getByRole('heading', { name: 'Úlohy' })).toBeVisible({ timeout: 20_000 });
    await ask(page, 'Pridaj dátum');
    await expect(page.getByText('Dnešný limit 1 požiadaviek na AI si už vyčerpal').first()).toBeVisible();
    expect(app.asked).toHaveLength(1);
    expect((await state(page)).snapshots).toHaveLength(1);
    await expect(preview(page).getByRole('heading', { name: 'Úlohy' })).toBeVisible();
    await page.goto(app.url);
    await expect(page.getByText('z 1 požiadaviek na AI')).toBeVisible();
    await expect(page.getByText('0', { exact: true })).toBeVisible();
  } finally {
    delete process.env.DAILY_REQUESTS_PER_ACCOUNT;
  }
});

import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { clickInPreview, generate, open, state, user } from './support/app.ts';

const app = (name: string) => `<!doctype html><html lang="sk"><head><title>${name}</title></head><body><header><h1>${name}</h1></header>
<p id="out"></p><button id="add">Pridať</button><button id="reload">Obnoviť</button><button id="fill">Zaplniť</button>
<script>
const show = () => { document.getElementById('out').textContent = 'položky: ' + (localStorage.getItem('items') || '0') + ', téma: ' + localStorage.theme + ', kľúče: ' + Object.keys(localStorage).join('+'); };
document.getElementById('add').onclick = () => { localStorage.setItem('items', String(Number(localStorage.getItem('items') || 0) + 1)); localStorage.theme = 'Tmavá $& </' + 'script>'; show(); };
document.getElementById('reload').onclick = () => location.reload();
document.getElementById('fill').onclick = () => { try { localStorage.setItem('big', 'x'.repeat(3 * 1024 * 1024)); } catch (e) { document.getElementById('out').textContent = e.name; } };
show();
</script></body></html>`;

const frame = (page: Page) => page.frameLocator('iframe[title="Náhľad projektu"]');
const start = async (page: Page) => {
  await page.locator('#homeInput').fill('Zoznam úloh');
  await page.locator('#homeSend').click();
  await expect.poll(async () => (await state(page)).saveStatus, { timeout: 20_000 }).toBe('server');
};

test('F4.2: an app with localStorage works in the preview and stays closed off from VORKEI', async ({ page }) => {
  await open(page, user('storage'), n => [
    { type: 'phase', phase: 'code' },
    { type: 'html', html: app(`Verzia ${n}`) },
    { type: 'done', hasHtml: true, summary: 'ok' },
  ]);
  await start(page);
  const out = frame(page).locator('#out');
  await expect(out).toHaveText('položky: 0, téma: undefined, kľúče: ');
  await clickInPreview(frame(page).getByRole('button', { name: 'Pridať' }));
  await frame(page).getByRole('button', { name: 'Pridať' }).click();
  await expect(out).toContainText('položky: 2, téma: Tmavá $& </script>, kľúče: items+theme');

  // The data survives a reload of the app and a new version, as in a real browser.
  await frame(page).getByRole('button', { name: 'Obnoviť' }).click();
  await expect(out).toContainText('položky: 2');
  await generate(page, 'Úprava');
  await expect(frame(page).getByText('Verzia 2')).toBeVisible();
  await expect(out).toContainText('položky: 2');

  await clickInPreview(frame(page).getByRole('button', { name: 'Zaplniť' }));
  await expect(out).toHaveText('QuotaExceededError');

  // Nothing reaches the storage of VORKEI, the iframe stays sandboxed and the export is clean.
  expect(await page.evaluate(() => localStorage.getItem('items'))).toBeNull();
  await expect(page.locator('iframe[title="Náhľad projektu"]')).toHaveAttribute('sandbox', 'allow-scripts allow-forms');
  await page.getByTitle('Exportovať HTML, ZIP alebo nahrať na GitHub').click();
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: /HTML súbor|Stiahnuť HTML|Samostatný/ }).first().click(),
  ]);
  expect(readFileSync(await download.path(), 'utf8')).toBe(app('Verzia 2'));
  await page.keyboard.press('Escape');

  // Another project starts empty.
  await page.goto('/');
  await start(page);
  await expect(frame(page).locator('#out')).toHaveText('položky: 0, téma: undefined, kľúče: ');
});

test('F4.2: the layout check does not call an app with localStorage broken', async ({ page }) => {
  await open(page, user('check'), n => [
    { type: 'phase', phase: 'code' },
    { type: 'html', html: app(`Verzia ${n}`).replace('<p id="out"></p>', '').replace('<body>', '<body hidden>').replace('show();\n</script>', "localStorage.setItem('a','1');document.body.hidden=false;\n</script>") },
    { type: 'done', hasHtml: true, summary: 'ok' },
  ]);
  await start(page);
  await page.getByRole('button', { name: 'Viac akcií pracoviska' }).click();
  await page.getByText('Skontrolovať rozloženie').click();
  await expect(page.getByText('Rozloženie prešlo kontrolou na mobile, tablete aj desktope.').first()).toBeVisible({
    timeout: 30_000,
  });
});

test('F4.2: forms of the app work in the preview and never leave it', async ({ page }) => {
  const form = `<!doctype html><html lang="sk"><head><title>Formulár</title></head><body>
<form id="own"><input aria-label="Úloha" required><button>Pridať</button></form><ul></ul>
<form id="plain" action="https://example.com/x"><button>Odoslať</button></form>
<dialog open><form method="dialog"><button>Zavrieť okno</button></form></dialog>
<script>document.getElementById('own').addEventListener('submit', e => { e.preventDefault(); const li = document.createElement('li'); li.textContent = e.target.querySelector('input').value; document.querySelector('ul').append(li); });</script></body></html>`;
  await open(page, user('forms'), () => [
    { type: 'phase', phase: 'code' },
    { type: 'html', html: form },
    { type: 'done', hasHtml: true, summary: 'ok' },
  ]);
  const asked: string[] = [];
  page.on('request', request => {
    if (request.url().includes('example.com')) asked.push(request.url());
  });
  await start(page);
  await clickInPreview(frame(page).getByRole('button', { name: 'Zavrieť okno' }));
  await expect(frame(page).getByRole('dialog')).toHaveCount(0);
  await frame(page).getByLabel('Úloha').fill('Kúpiť chlieb');
  await frame(page).getByLabel('Úloha').press('Enter');
  await expect(frame(page).getByRole('listitem')).toHaveText('Kúpiť chlieb');
  await frame(page).getByRole('button', { name: 'Odoslať' }).click();
  await page.waitForTimeout(500);
  await expect(frame(page).getByRole('listitem')).toHaveText('Kúpiť chlieb');
  expect(asked).toEqual([]);
});

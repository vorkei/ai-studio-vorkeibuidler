import { expect, test, type Page } from '@playwright/test';

/* #45: text rozpísaný na karte Súbory sa nesmie stratiť ani dostať do iného súboru, verzie, projektu či účtu. */
declare global {
  interface Window { __forgeStore: typeof import('../../src/stores/useAppStore').useStore }
}
const APP = 'export default function App(){return "APP"}';
const FORM = 'export default function BookingForm(){return "FORM"}';
const DRAFT = APP + '\n// rozpísané';
const FORM_V2 = FORM + '\n// druhá verzia';
const URL = 'http://localhost:5174/';

const field = (page: Page) => page.locator('#edCodeTa');
const file = (page: Page, name: string) => page.locator('.ed-fileitem', { hasText: name });
const tab = (page: Page, id: string) => page.locator(`[data-edtab="${id}"]`);
const cancel = (page: Page) => page.locator('#editorView').getByRole('button', { name: 'Zrušiť', exact: true });
const live = (page: Page, name = 'src/App.tsx') => page.evaluate(wanted => {
  const state = window.__forgeStore.getState();
  return state.vfs[state.liveId!]?.find(f => f.name === wanted)?.content;
}, name);

async function login(page: Page, id: string) {
  await page.unroute('**/api/auth/me');
  await page.route('**/api/auth/me', r => r.fulfill({ json: { user: { id, email: id + '@example.test', plan: 'free' }, quota: { used: 0, limit: 10, remaining: 10, plan: 'free' } } }));
}
async function create(page: Page, title = 'Kaderníctvo') {
  await page.evaluate(async ({ title, files }) => {
    const store = window.__forgeStore;
    store.getState().newProject();
    store.getState().stageTemplate({ title, files, followups: [] } as never);
    store.getState().approveStagedRun();
    await store.getState().persistNow();
    store.getState().goEditor();
  }, { title, files: [
    { path: 'src/App.tsx', content: APP, action: 'create' },
    { path: 'src/components/BookingForm.tsx', content: FORM, action: 'create' },
  ] });
}
/** Two versions, so an older one can be restored; the draft is written on the newest. */
async function draft(page: Page) {
  await page.goto(URL);
  await expect(page.locator('#homeInput')).toBeVisible({ timeout: 30_000 });
  await create(page);
  await page.evaluate(async content => {
    window.__forgeStore.getState().setEdFile('src/components/BookingForm.tsx');
    await window.__forgeStore.getState().saveEdFile(content);
  }, FORM_V2);
  expect(await page.evaluate(() => window.__forgeStore.getState().snapshots.length)).toBe(2);
  await tab(page, 'files').click();
  await file(page, 'src/App.tsx').click();
  await field(page).fill(DRAFT);
}
async function reopenEditor(page: Page) {
  await page.waitForFunction(() => window.__forgeStore?.getState().snapshots.length > 0);
  await page.evaluate(() => window.__forgeStore.getState().goEditor());
  await tab(page, 'files').click();
}
async function reload(page: Page) {
  await page.reload();
  await reopenEditor(page);
}

for (const size of [{ width: 390, height: 844 }, { width: 1280, height: 800 }]) test.describe(`koncept v Súboroch ${size.width} px`, () => {
  test.use({ viewport: size });
  test.beforeEach(({ page }) => login(page, 'ucet-1'));

  test('prežije inú kartu aj opätovný klik na Súbory', async ({ page }, info) => {
    await draft(page);
    await tab(page, 'files').click();
    await expect(field(page)).toHaveValue(DRAFT);
    await tab(page, 'history').click();
    await tab(page, 'files').click();
    await expect(page.locator('#edCodeFile')).toHaveText('src/App.tsx');
    await expect(field(page)).toHaveValue(DRAFT);
    await page.screenshot({ path: info.outputPath('koncept.png') });
    expect(await live(page)).toBe(APP);
  });

  test('prežije prezretie aj pokus o obnovenie staršej verzie', async ({ page }) => {
    await draft(page);
    await tab(page, 'history').click();
    await page.locator('.ed-commit').last().getByRole('button', { name: 'Pozrieť' }).click();
    await tab(page, 'files').click();
    await expect(field(page)).toHaveCount(0);
    await expect(page.locator('#edCodeView')).not.toContainText('rozpísané');
    await page.evaluate(() => window.__forgeStore.getState().backToLive());
    await expect(field(page)).toHaveValue(DRAFT);
    await tab(page, 'history').click();
    await page.locator('.ed-commit').last().getByRole('button', { name: 'Obnoviť' }).click();
    await expect(page.getByText('Najprv ulož alebo zruš rozpísaný kód.')).toBeVisible();
    await tab(page, 'files').click();
    await expect(field(page)).toHaveValue(DRAFT);
    expect(await live(page, 'src/components/BookingForm.tsx')).toBe(FORM_V2);
    await cancel(page).click();
    await tab(page, 'history').click();
    await page.locator('.ed-commit').last().getByRole('button', { name: 'Obnoviť' }).click();
    await expect.poll(() => live(page, 'src/components/BookingForm.tsx')).toBe(FORM);
    await tab(page, 'files').click();
    await expect(page.locator('#edCodeView')).not.toContainText('rozpísané');
  });

  test('prežije odchod domov a obnovenie stránky', async ({ page }) => {
    await draft(page);
    await page.evaluate(() => window.__forgeStore.getState().goHome());
    await expect(page.locator('#homeInput')).toBeVisible();
    await page.evaluate(() => window.__forgeStore.getState().goEditor());
    await tab(page, 'files').click();
    await expect(field(page)).toHaveValue(DRAFT);
    await reload(page);
    await expect(page.locator('#edCodeFile')).toHaveText('src/App.tsx');
    await expect(field(page)).toHaveValue(DRAFT);
    expect(await live(page)).toBe(APP);
  });

  test('v novom projekte sa neukáže a v pôvodnom ostane', async ({ page }) => {
    await draft(page);
    const id = await page.evaluate(() => window.__forgeStore.getState().projectId);
    await create(page, 'Iný projekt');
    await tab(page, 'files').click();
    await file(page, 'src/App.tsx').click();
    await expect(field(page)).toHaveValue(APP);
    await page.evaluate(async id => { await window.__forgeStore.getState().restoreFromDb(id); }, id);
    await reopenEditor(page);
    await expect(field(page)).toHaveValue(DRAFT);
  });

  test('iný účet ho nevidí a pôvodný účet áno', async ({ page }) => {
    await draft(page);
    await login(page, 'ucet-2');
    await page.reload();
    await page.waitForFunction(() => window.__forgeStore?.getState().mode === 'home');
    await create(page);
    await tab(page, 'files').click();
    await file(page, 'src/App.tsx').click();
    await expect(field(page)).toHaveValue(APP);
    await login(page, 'ucet-1');
    await reload(page);
    await expect(field(page)).toHaveValue(DRAFT);
  });

  test('Zrušiť ho naozaj zahodí', async ({ page }) => {
    await draft(page);
    await cancel(page).click();
    await expect(page.locator('#edCodeView')).not.toContainText('rozpísané');
    await reload(page);
    await expect(field(page)).toHaveCount(0);
    await file(page, 'src/App.tsx').click();
    await expect(field(page)).toHaveValue(APP);
  });

  test('uloženie vytvorí verziu a koncept odstráni', async ({ page }) => {
    await draft(page);
    await tab(page, 'preview').click();
    await tab(page, 'files').click();
    await page.click('#edFileSave');
    await expect.poll(() => live(page)).toBe(DRAFT);
    expect(await live(page, 'src/components/BookingForm.tsx')).toBe(FORM_V2);
    await reload(page);
    await expect(field(page)).toHaveCount(0);
    await expect(page.locator('#edCodeView')).toContainText('rozpísané');
  });

  test('export upozorní na neuloženú zmenu a nič nestiahne', async ({ page }) => {
    await draft(page);
    await tab(page, 'preview').click();
    let downloads = 0;
    page.on('download', () => { downloads += 1; });
    await page.evaluate(() => document.getElementById('edZipExportBtn')!.click());
    await expect(page.getByText(/Najprv ulož alebo zruš koncept kódu/)).toBeVisible();
    await page.evaluate(() => document.getElementById('edGitHubExportBtn')!.click());
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await page.waitForTimeout(400);
    expect(downloads).toBe(0);
    await tab(page, 'files').click();
    await expect(field(page)).toHaveValue(DRAFT);
  });

  test('dve karty prehliadača si koncepty neprepíšu ani pri konflikte uloženia', async ({ page }) => {
    await draft(page);
    // window.open copies sessionStorage, exactly like "Duplicate tab"
    const [second] = await Promise.all([page.waitForEvent('popup'), page.evaluate(() => { window.open(location.href); })]);
    await login(second, 'ucet-1');
    await second.reload();
    await second.setViewportSize(size);
    await reopenEditor(second);
    await file(second, 'src/App.tsx').click();
    await expect(field(second)).toHaveValue(APP);
    await field(second).fill(APP + '\n// druhá karta');
    await tab(second, 'preview').click();
    await tab(page, 'preview').click();
    await reload(page);
    await expect(field(page)).toHaveValue(DRAFT);
    await page.click('#edFileSave');
    await expect.poll(() => live(page)).toBe(DRAFT);
    await expect.poll(() => page.evaluate(() => window.__forgeStore.getState().saveStatus)).toBe('local');

    await tab(second, 'files').click();
    await expect(field(second)).toHaveValue(APP + '\n// druhá karta');
    await second.click('#edFileSave');
    await expect.poll(() => second.evaluate(() => window.__forgeStore.getState().saveStatus)).toBe('conflict');
    expect(await live(second)).toBe(APP + '\n// druhá karta');
    await reload(page);
    expect(await live(page)).toBe(DRAFT);
  });

  test('karty Code a Súbory ukazujú ten istý koncept', async ({ page }) => {
    await draft(page);
    await page.evaluate(() => { const s = window.__forgeStore.getState(); s.setMode('work'); s.setMview('canvas'); s.setTab('code'); });
    await expect(page.locator('#codeSaveAll')).toHaveText('Uložiť (1)');
    await page.click('#codeSaveAll');
    await expect.poll(() => live(page)).toBe(DRAFT);
    await reopenEditor(page);
    await expect(field(page)).toHaveCount(0);
  });

  test('text s možným kľúčom sa neuloží na disk, ale v stránke prežije a upozorní', async ({ page }) => {
    await draft(page);
    const risky = APP + "\nconst k = 'ghp_" + 'A1b2'.repeat(6) + "';";
    await field(page).fill(risky);
    await expect(page.getByRole('alert').filter({ hasText: 'Koncept sa nepodarilo zálohovať' })).toBeVisible();
    await page.evaluate(() => window.__forgeStore.getState().goHome());
    await page.evaluate(() => window.__forgeStore.getState().goEditor());
    await tab(page, 'files').click();
    await expect(field(page)).toHaveValue(risky);
    const asked = page.waitForEvent('dialog');
    await page.close({ runBeforeUnload: true });
    expect((await asked).type()).toBe('beforeunload');
    await (await asked).accept();
  });
});

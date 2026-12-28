import { expect, test, type Page } from '@playwright/test';

/* Karta Súbory v editore: textové pole musí po prepnutí ukázať zvolený súbor.
   Predtým v ňom ostal kód predošlého súboru a Uložiť ho zapísalo do nesprávneho. */
declare global {
  interface Window { __forgeStore: typeof import('../../src/stores/useAppStore').useStore }
}
const APP = 'export default function App(){return "APP"}';
const FORM = 'export default function BookingForm(){return "FORM"}';
const LAYOUT = 'export default function Layout(){return "LAYOUT"}';

async function openFiles(page: Page) {
  await page.goto('http://localhost:5174/');
  await expect(page.locator('#homeInput')).toBeVisible({ timeout: 30_000 });
  await page.evaluate(files => {
    const store = window.__forgeStore;
    store.getState().newProject();
    store.getState().stageTemplate({ title: 'Kaderníctvo', files, followups: [] } as never);
    store.getState().approveStagedRun();
    store.getState().goEditor();
  }, [
    { path: 'src/App.tsx', content: APP, action: 'create' },
    { path: 'src/components/BookingForm.tsx', content: FORM, action: 'create' },
    { path: 'src/components/Layout.tsx', content: LAYOUT, action: 'create' },
  ]);
  await page.click('[data-edtab="files"]');
}
const file = (page: Page, name: string) => page.locator('.ed-fileitem', { hasText: name });
const contents = (page: Page) => page.evaluate(() => {
  const state = window.__forgeStore.getState();
  return Object.fromEntries((state.vfs[state.liveId!] ?? []).map(f => [f.name, f.content]));
});

for (const size of [{ width: 390, height: 844 }, { width: 1280, height: 800 }]) {
  test.describe(`editor súborov ${size.width} px`, () => {
    test.use({ viewport: size });

    test('po prepnutí ukáže zvolený súbor a uloženie nezmení ostatné', async ({ page }) => {
      await openFiles(page);
      const field = page.locator('#edCodeTa');
      await file(page, 'src/App.tsx').click();
      await expect(field).toHaveValue(APP);
      await file(page, 'BookingForm.tsx').click();
      await expect(page.locator('#edCodeFile')).toHaveText('src/components/BookingForm.tsx');
      await expect(field).toHaveValue(FORM);
      await file(page, 'Layout.tsx').click();
      await expect(field).toHaveValue(LAYOUT);

      await field.fill(LAYOUT + '\n// upravené');
      await page.click('#edFileSave');
      await expect.poll(() => contents(page)).toEqual({
        'src/App.tsx': APP,
        'src/components/BookingForm.tsx': FORM,
        'src/components/Layout.tsx': LAYOUT + '\n// upravené',
      });
    });

    test('rozpísaná zmena sa prepnutím potichu nestratí', async ({ page }) => {
      await openFiles(page);
      const field = page.locator('#edCodeTa');
      await file(page, 'src/App.tsx').click();
      await field.fill(APP + '\n// rozpísané');
      await file(page, 'BookingForm.tsx').click();
      await expect(page.locator('#edCodeFile')).toHaveText('src/App.tsx');
      await expect(field).toHaveValue(APP + '\n// rozpísané');
      await expect(page.getByText('Najprv ulož alebo zruš zmeny v súbore src/App.tsx.')).toBeVisible();

      await page.locator('#editorView').getByRole('button', { name: 'Zrušiť', exact: true }).click();
      await file(page, 'BookingForm.tsx').click();
      await expect(field).toHaveValue(FORM);
      expect((await contents(page))['src/App.tsx']).toBe(APP);
    });
  });
}

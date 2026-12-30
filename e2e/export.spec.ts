import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import JSZip from 'jszip';
import { generate, open, page1, state, user } from './support/app.ts';

test('exporting a version read from the cloud keeps its other files in the project', async ({ page }) => {
  await open(page, user('export'));
  await generate(page, 'Prvá');
  const files = [
    { name: 'index.html', content: page1('A') },
    { name: 'styl.css', content: 'body{color:red}' },
  ];
  await page.evaluate(([html, list]) => window.__store.getState().saveEditedCode(html, 'Úprava', list), [page1('A'), files] as const);
  await expect.poll(async () => (await state(page)).saveStatus).toBe('server');
  // As if the project had just been opened from the cloud: the body of the version is not here yet.
  await page.evaluate(() => {
    const store = window.__store as unknown as { setState: (f: (s: Record<string, unknown>) => object) => void };
    store.setState(s => ({
      snapshots: (s.snapshots as object[]).map(snap => ({ ...snap, html: '', sourceFiles: undefined })),
      vfs: {},
    }));
  });
  await page.getByTitle('Exportovať HTML, ZIP alebo nahrať na GitHub').click();
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: /ZIP archív projektu/ }).click(),
  ]);
  expect(Object.keys((await JSZip.loadAsync(readFileSync(await download.path()))).files)).toContain('styl.css');
  const live = await page.evaluate(() => {
    const { snapshots } = window.__store.getState() as unknown as { snapshots: Array<{ sourceFiles?: string }> };
    return snapshots.at(-1)?.sourceFiles ?? '';
  });
  expect(live).toContain('styl.css');
});

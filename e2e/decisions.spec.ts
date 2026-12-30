import { expect, test } from '@playwright/test';
import { generate, open, reload, state, user, wipeDevice } from './support/app.ts';

const saved = async (page: Parameters<typeof state>[0]) => {
  await expect.poll(async () => (await state(page)).saveStatus, { timeout: 20_000 }).toBe('server');
};

test('F5: decisions of the project go with every request, can be edited and come back from the cloud', async ({ page }) => {
  const { sent } = await open(page, user('rozhodnutia'));
  await page.locator('#homeInput').fill('Cenník pre salón. Nikdy nepoužívaj červenú farbu.');
  await page.locator('#homeSend').click();
  await saved(page);
  expect(sent[0].decisions).toBe('Nikdy nepoužívaj červenú farbu.');

  await page.getByRole('button', { name: 'Rozhodnutia projektu (1)' }).click();
  await page.getByLabel('Rozhodnutia projektu').fill('Ceny vždy s DPH.\n\nPísmo bez pätiek.');
  await page.getByRole('button', { name: 'Uložiť', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Rozhodnutia projektu (2)' })).toBeVisible();
  await generate(page, 'Pridaj telefón');
  expect(sent[1].decisions).toBe('Ceny vždy s DPH.\nPísmo bez pätiek.');
  // The first request is not repeated: the app itself shows what came of it.
  expect(sent[1].history).toEqual([]);

  // Older than the first page of messages from the cloud, and still there on another device.
  await page.evaluate(() => {
    const store = window.__store as unknown as {
      getState: () => { addMsg: (role: string, text: string) => void; persistNow: () => Promise<boolean> };
    };
    for (let i = 0; i < 45; i++) store.getState().addMsg('user', `Správa ${i}`);
    return store.getState().persistNow();
  });
  await saved(page);
  await wipeDevice(page);
  await reload(page);
  await expect(page.getByRole('button', { name: 'Rozhodnutia projektu (2)' })).toBeVisible({ timeout: 20_000 });

  await page.getByRole('button', { name: 'Rozhodnutia projektu (2)' }).click();
  await page.getByLabel('Rozhodnutia projektu').fill('');
  await page.getByRole('button', { name: 'Uložiť', exact: true }).click();
  await saved(page);
  await generate(page, 'Pridaj adresu');
  expect(sent[2].decisions).toBeUndefined();
});

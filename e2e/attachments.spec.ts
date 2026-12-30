import { expect, test } from '@playwright/test';
import { generate, open, user } from './support/app.ts';

const MB = 1024 * 1024;

test('F3.9: the form refuses what the server would refuse, and says why', async ({ page }) => {
  const { sent } = await open(page, user('files'));
  await generate(page, 'Prvá');
  const picture = (name: string, bytes: number) => ({ name, mimeType: 'image/png', buffer: Buffer.alloc(bytes) });
  const input = page.locator('input[type=file]').first();
  const chip = (name: string) => page.getByText(name, { exact: false }).first();

  await input.setInputFiles([picture('a.png', 5 * MB), picture('b.png', 5 * MB), picture('c.png', 3 * MB)]);
  await expect(page.getByText('12 MB')).toBeVisible();
  await expect(chip('b.png')).toBeVisible();
  await expect(page.getByText('c.png')).toHaveCount(0);

  await input.setInputFiles([{ name: 'subor.bin', mimeType: 'application/octet-stream', buffer: Buffer.from([0, 1]) }]);
  await expect(page.getByText('AI nevie prečítať')).toBeVisible();

  await input.setInputFiles([{ name: 'logo.svg', mimeType: 'image/svg+xml', buffer: Buffer.from('<svg/>') }]);
  await expect(chip('logo.svg')).toBeVisible();

  await page.locator('#promptInput').fill('Použi obrázky');
  await page.locator('#promptInput').press('Enter');
  await expect.poll(() => sent.length).toBe(2);
  const { attachments } = sent[1] as unknown as { attachments: Array<{ name: string; kind: string; textContent?: string }> };
  expect(attachments.map(a => [a.name, a.kind])).toEqual([
    ['a.png', 'image'],
    ['b.png', 'image'],
    ['logo.svg', 'text'],
  ]);
  expect(attachments[2].textContent).toBe('<svg/>');
});

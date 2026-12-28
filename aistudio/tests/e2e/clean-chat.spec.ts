import { expect, test } from '@playwright/test';

for (const width of [390, 1280]) test(`chat je bez GitHub panela, GitHub je v Nastaveniach: ${width}`, async ({ page }, info) => {
  await page.setViewportSize({ width, height: 844 });
  await page.route('**/api/auth/me', r => r.fulfill({ json: { user: { id: 'local-tests', email: 'l@e.test', plan: 'free' }, quota: { used: 0, limit: 10, remaining: 10, plan: 'free' } } }));
  await page.goto('http://localhost:5174/');
  await page.fill('#homeInput', 'SaaS landing');
  await page.click('#homeSend');
  await expect(page.locator('.chat-panel .msg').first()).toBeVisible();
  await expect(page.locator('.chat-panel #connectionPanel')).toHaveCount(0);
  await page.screenshot({ path: info.outputPath('chat.png') });
  await page.locator('#settingsBtn').click();
  const panel = page.getByRole('region', { name: 'Pripojenia — GitHub konektor' });
  const connect = panel.getByRole('button', { name: 'Pripojiť GitHub' });
  const exportButton = panel.getByRole('button', { name: 'Exportovať na GitHub' });
  for (const button of [connect, exportButton]) {
    await expect(button).toBeInViewport({ ratio: 1 });
    expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  }
  await connect.click({ trial: true });
  await expect(exportButton).toBeDisabled();
  await page.screenshot({ path: info.outputPath('nastavenia.png') });
  const box = (await page.locator('#settingsPop').boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(width);
  await page.keyboard.press('Escape');
  await expect(panel).toBeHidden();
});

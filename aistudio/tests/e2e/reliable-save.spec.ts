import { expect, test } from '@playwright/test';

for (const width of [390, 1280]) {
  test('confirmed local save and offline editing ' + width, async ({page,context}, info) => {
    await page.setViewportSize({width,height:844});
    await page.route('**/api/auth/me', route => route.fulfill({ json: {
      user: {id:'local-tests',email:'local@example.test',plan:'free'},
      quota: {used:0,limit:10,remaining:10,plan:'free'},
    }}));
    await page.goto('http://localhost:5174');
    await page.fill('#homeInput','SaaS landing');
    await page.click('#homeSend');
    const status = page.locator('#saveStatus');
    await expect(status).toHaveText('Uložené v tomto zariadení');
    await expect(status).toBeInViewport({ratio:1});
    await page.screenshot({path: info.outputPath('save-'+width+'.png')});
    await context.setOffline(true);
    await expect(status).toContainText('Bez pripojenia');
    await page.locator('#editTitleBtn').click();
    await page.locator('.session-title-input').fill('Offline test');
    await page.locator('.session-title-input').press('Enter');
    await expect(status).toContainText('Uložené v tomto zariadení');
    await context.setOffline(false);
    await page.reload();
    await expect(page.locator('#sessionTitle')).toHaveText('Offline test');
  });
}

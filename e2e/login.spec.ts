import { expect, test } from '@playwright/test';
import { fakeGoogle, googleButton, type GoogleEnd } from './support/google.ts';
import { user } from './support/app.ts';

test('the Google button opens the choice of an account and leads to the workspace', async ({ page, context }) => {
  const name = user('klik');
  const google = await fakeGoogle(context, [{ as: name }]);
  await page.goto('/');
  await googleButton(page).click();
  await expect(page.locator('#homeInput')).toBeVisible({ timeout: 20_000 });
  const asked = new URL(google.windows[0]).searchParams;
  expect(asked.get('providerId')).toBe('google.com');
  expect(JSON.parse(asked.get('customParameters') ?? '{}')).toEqual({ prompt: 'select_account' });
  await page.reload();
  await expect(page.locator('#homeInput')).toBeVisible({ timeout: 20_000 });
  expect(google.windows).toHaveLength(1);
});

const FAILURES: Array<[string, GoogleEnd, RegExp]> = [
  ['a closed window', 'closed', /Prihlásenie bolo zrušené/],
  ['an address that Firebase does not know', { error: 'auth/unauthorized-domain' }, /Na tejto adrese ešte prihlásenie nie je povolené/],
  ['a lost connection', { error: 'auth/network-request-failed' }, /internet/],
  ['anything else', { error: 'auth/internal-error' }, /sa nepodarilo/],
];
for (const [what, end, message] of FAILURES) {
  test(`signing in says why it failed and can be repeated: ${what}`, async ({ page, context }) => {
    await fakeGoogle(context, [end, { as: user('znova') }]);
    await page.goto('/');
    await googleButton(page).click();
    await expect(page.getByRole('alert')).toHaveText(message, { timeout: 15_000 });
    await page.getByRole('button', { name: 'Pokračovať cez Google' }).click();
    await expect(page.locator('#homeInput')).toBeVisible({ timeout: 20_000 });
  });
}

test('signing in says that the browser blocked the window', async ({ page, context }) => {
  await fakeGoogle(context, []);
  await page.addInitScript(() => {
    window.open = () => null;
  });
  await page.goto('/');
  await googleButton(page).click();
  await expect(page.getByRole('alert')).toHaveText(/zablokoval vyskakovacie okno/);
  await expect(googleButton(page)).toBeEnabled();
});

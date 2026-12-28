import { expect, test, type Page, type TestInfo } from '@playwright/test';

/* GitHub in Settings with a mocked server: every state the panel had in the chat. Real OAuth is not covered here. */
const repo = { id: 1, name: 'web', fullName: 'tester/web', private: false, htmlUrl: 'https://github.com/tester/web' };

async function open(page: Page, width: number, options: { connected: boolean; repoStatus?: number; exportFails?: boolean }) {
  const calls: string[] = [];
  let connected = options.connected;
  await page.setViewportSize({ width, height: 844 });
  await page.route('**/api/auth/me', r => r.fulfill({ json: { user: { id: 'local-tests', email: 'l@e.test', plan: 'free' }, quota: { used: 0, limit: 10, remaining: 10, plan: 'free' } } }));
  await page.route('**/api/github-connect/status', r => r.fulfill({ json: { connected: false, configured: false } }));
  await page.route('**/api/github/status', r => r.fulfill({ json: { available: true, configured: true, message: 'ok' } }));
  await page.route('**/api/github/auth', r => r.fulfill({ json: connected ? { authenticated: true, configured: true, username: 'tester', scopes: ['public_repo'], csrfToken: 'csrf-test' } : { authenticated: false, configured: true } }));
  await page.route('**/api/github/auth/start', r => { calls.push('start'); return r.fulfill({ status: 204 }); });
  await page.route('**/api/github/auth/revoke', r => { calls.push('revoke'); connected = false; return r.fulfill({ json: { ok: true } }); });
  await page.route('**/api/github/repos?*', r => { calls.push('repos'); return options.repoStatus ? r.fulfill({ status: options.repoStatus, json: {} }) : r.fulfill({ json: { repos: [repo] } }); });
  await page.route('**/api/github/export', r => { calls.push('export'); return options.exportFails ? r.fulfill({ status: 502, json: { ok: false, error: 'GitHub neodpovedá' } }) : r.fulfill({ json: { ok: true, repoUrl: repo.htmlUrl } }); });
  page.on('dialog', dialog => void dialog.accept());
  await page.goto('http://localhost:5174/');
  await page.fill('#homeInput', 'SaaS landing');
  await page.click('#homeSend');
  await page.waitForFunction(() => { const s = window.__forgeStore.getState(); return s.snapshots.length > 0 && !s.generating; });
  await page.evaluate(() => { // the demo project has no source files, so there would be nothing to export
    const store = window.__forgeStore, id = store.getState().edSnap()!.id;
    store.setState({ vfs: { ...store.getState().vfs, [id]: [{ name: 'package.json', content: '{"name":"web"}' }, { name: 'index.html', content: '<h1>Web</h1>' }] } });
  });
  await page.fill('#promptInput', 'Rozpísaná správa');
  expect(calls).not.toContain('repos');
  await page.locator('#settingsBtn').click();
  const panel = page.getByRole('region', { name: 'Pripojenia — GitHub konektor' });
  await expect(panel).toBeVisible();
  return { calls, panel };
}
/* Read directly: a locator would wait for the mocked sign-in navigation. */
const draftKept = (page: Page) => expect.poll(() => page.evaluate(() => document.querySelector<HTMLTextAreaElement>('#promptInput')?.value)).toBe('Rozpísaná správa');
const shot = (page: Page, info: TestInfo, name: string) => page.screenshot({ path: info.outputPath(`${name}.png`) });

for (const width of [390, 1280]) test.describe(`GitHub v Nastaveniach ${width}`, () => {
  test('pripojený účet: stav, repozitáre, export a odpojenie', async ({ page }, info) => {
    const { calls, panel } = await open(page, width, { connected: true });
    await expect(panel.locator('#connGitHubStatus')).toHaveText('Pripojené · @tester');
    const select = panel.getByLabel('GitHub repozitár');
    await expect(select).toHaveValue('tester/web');
    expect((await select.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await panel.getByRole('button', { name: 'Exportovať na GitHub' }).click();
    const link = panel.getByRole('link', { name: /Posledný export/ });
    await expect(link).toHaveAttribute('href', repo.htmlUrl);
    expect((await link.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await expect(link).toBeInViewport({ ratio: 1 });
    await shot(page, info, 'pripojene');
    await panel.getByRole('button', { name: 'Odpojiť GitHub' }).click();
    await expect(panel.locator('#connGitHubStatus')).toHaveText('Nepripojené');
    await expect(select).toHaveCount(0);
    await expect(panel.getByRole('button', { name: 'Exportovať na GitHub' })).toBeDisabled();
    expect(calls.filter(call => call === 'export')).toHaveLength(1);
    expect(calls.filter(call => call === 'revoke')).toHaveLength(1);
    await draftKept(page);
  });

  test('Pripojiť GitHub spustí prihlásenie na serveri', async ({ page }) => {
    const { calls, panel } = await open(page, width, { connected: false });
    await panel.getByRole('button', { name: 'Pripojiť GitHub' }).click();
    await expect.poll(() => calls).toContain('start');
    await draftKept(page);
  });

  test('chyba zoznamu aj exportu sa ukáže a export sa dá zopakovať', async ({ page }, info) => {
    const { calls, panel } = await open(page, width, { connected: true, repoStatus: 401, exportFails: true });
    await expect(panel.getByText('Prihlásenie na GitHub vypršalo. Pripoj GitHub znova.')).toBeVisible();
    const exportButton = panel.getByRole('button', { name: 'Exportovať na GitHub' });
    await exportButton.click();
    await expect(page.getByText(/GitHub export zlyhal/).first()).toBeVisible();
    await expect(exportButton).toBeEnabled();
    await expect(panel.getByRole('link', { name: /Posledný export/ })).toHaveCount(0);
    expect(calls).toContain('export');
    await shot(page, info, 'chyba');
    await draftKept(page);
  });

  test('Escape vráti fokus z panela na ozubené koliesko', async ({ page }) => {
    const { panel } = await open(page, width, { connected: true });
    const gear = page.locator('#settingsBtn');
    for (const control of [panel.getByLabel('GitHub repozitár'), panel.getByRole('button', { name: 'Odpojiť GitHub' })]) {
      await expect(gear).toHaveAttribute('aria-expanded', 'true');
      await control.focus();
      await page.keyboard.press('Escape');
      await expect(panel).toBeHidden();
      await expect(gear).toBeFocused();
      await expect(gear).toHaveAttribute('aria-expanded', 'false');
      await page.keyboard.press('Enter');
      await expect(panel).toBeVisible();
    }
    await page.locator('#promptInput').focus();
    await page.keyboard.press('Escape');
    await expect(page.locator('#promptInput')).toBeFocused();
    await draftKept(page);
  });
});

test('na telefóne naležato sa dá dorolovať na koniec Nastavení', async ({ page }, info) => {
  const { panel } = await open(page, 390, { connected: true });
  await panel.getByRole('button', { name: 'Exportovať na GitHub' }).click();
  const link = panel.getByRole('link', { name: /Posledný export/ });
  await expect(link).toBeVisible();
  await page.setViewportSize({ width: 844, height: 390 });
  const box = (await page.locator('#settingsPop').boundingBox())!;
  expect(box.y + box.height).toBeLessThanOrEqual(390);
  // mobile WebKit has no mouse wheel, so scroll the box itself and check that it may be scrolled by hand
  expect(await page.locator('#settingsPop').evaluate(box => { box.scrollTop = 9999; return getComputedStyle(box).overflowY; })).toBe('auto');
  await expect(link).toBeInViewport({ ratio: 1 });
  await link.click({ trial: true });
  await shot(page, info, 'nalezato');
});

import { test, expect, type Page } from '@playwright/test';

const APP_URL = process.env.E2E_APP_URL ?? 'http://localhost:5174';

async function openWorkspace(page: Page, width: number, height: number) {
  await page.setViewportSize({ width, height });
  await page.goto(APP_URL);
  await page.fill('#homeInput', 'Web pre štúdio s ponukou služieb');
  await page.click('#homeSend');
  await expect(page.locator('.plan-step.done').first()).toBeVisible({ timeout: 10_000 });
}

/** Zostatok AI úloh sa ukazuje iba prihlásenému používateľovi. */
const signIn = (page: Page) => page.route('**/api/auth/me', route => route.fulfill({ json: {
  user: { id: 'alice', email: 'alice@example.test', plan: 'free' }, quota: { used: 0, limit: 1000, remaining: 1000, plan: 'free' }
} }));

/** Vráti selektory prvkov, ktorých okraj je mimo okna bez akéhokoľvek posúvania. */
const outside = (page: Page, selectors: string[]) => page.evaluate(list => list.flatMap(selector => {
  const el = document.querySelector(selector);
  if (!el) return [`${selector}: chýba`];
  const box = el.getBoundingClientRect();
  return box.width > 0 && box.left >= 0 && box.right <= window.innerWidth
    ? [] : [`${selector}: ${Math.round(box.left)}–${Math.round(box.right)} z ${window.innerWidth}`];
}), selectors);

for (const width of [360, 390]) {
  test(`mobil ${width}px: Odoslať aj stavový riadok sú celé na obrazovke`, async ({ page }) => {
    await signIn(page);
    await openWorkspace(page, width, 844);
    expect(await outside(page, ['#sendBtn', '#workspaceModelChip', '.status-quota', '.status-bell'])).toEqual([]);
    const overlap = await page.evaluate(() =>
      document.querySelector('.status-bar-right')!.getBoundingClientRect().left
        - document.querySelector('.status-bar-left')!.getBoundingClientRect().right);
    expect(overlap).toBeGreaterThanOrEqual(0);
  });
}

for (const width of [1024, 1280, 1440]) {
  test(`horná lišta ${width}px: všetky akcie sú celé na obrazovke`, async ({ page }) => {
    await openWorkspace(page, width, 800);
    expect(await outside(page, ['#editorBtn', '#modelChip', '#exportBtn', '#githubConnectBtn', '#githubExportBtn',
      '#shareInstantBtn', '#publishBtn', '#settingsBtn', '.topbar .avatar-chip'])).toEqual([]);
    for (const name of ['Export ZIP', 'Pripojiť GitHub', 'Export GH'])
      await expect(page.getByRole('banner').getByRole('button', { name, exact: true })).toBeVisible();
  });
}

/** Prvok je naozaj viditeľný, iba ak ho v jeho rohoch a strede nič neodreže ani neprekryje. */
const hitTest = (page: Page, selector: string) => page.evaluate(sel => {
  const el = document.querySelector(sel)!;
  const b = el.getBoundingClientRect();
  const points = [[b.left + 12, b.top + 12], [b.left + b.width / 2, b.top + b.height / 2], [b.right - 12, b.bottom - 12]];
  return points.every(([x, y]) => el.contains(document.elementFromPoint(x, y)));
}, selector);

for (const width of [360, 390, 768, 1024, 1280, 1440]) {
  test(`rozbaľovacie okná ${width}px: lišta ich neodreže`, async ({ page }) => {
    await openWorkspace(page, width, 844);
    await page.click('#settingsBtn');
    await expect.poll(() => hitTest(page, '#settingsPop')).toBe(true);
    expect(await outside(page, ['#settingsPop', '#settingsBtn', '#publishBtn'])).toEqual([]);
    if (width < 1024) return;
    await page.click('#settingsBtn');
    await page.click('#modelChip');
    await expect.poll(() => hitTest(page, '#modelMenu')).toBe(true);
  });
}

for (const width of [1024, 1100, 1279, 1280, 1440, 1536, 1719, 1720]) {
  test(`prihlásený používateľ ${width}px: lišta sa zmestí aj s limitom a dlhým názvom modelu`, async ({ page }) => {
    await signIn(page);
    await page.setViewportSize({ width, height: 800 });
    await page.goto(APP_URL);
    await expect(page.locator('.topbar [aria-label^="Spotreba AI"]')).toHaveCount(1);
    // Názov modelu a meno z GitHubu prichádzajú zvonka; tu stačí ich dĺžka.
    await page.locator('#modelName').evaluate(el => { el.textContent = 'Mistral · mistral-large-latest'; });
    await page.locator('#githubConnectLabel').evaluate(el => { el.textContent = '@velmi-dlhe-pouzivatelske-meno-na-githube'; });
    // Linux a Windows majú širšie systémové písmo než macOS; lišta to musí zvládnuť všade.
    await page.addStyleTag({ content: '.topbar *{letter-spacing:.7px!important}' });
    expect(await outside(page, ['.logo-badge', '#editorBtn', '#modelChip', '#exportBtn', '#githubConnectBtn', '#githubExportBtn',
      '#shareInstantBtn', '#publishBtn', '#settingsBtn', '.topbar .avatar-chip'])).toEqual([]);
    // Prvky sa nesmú ani prekrývať.
    const overlaps = await page.evaluate(() => {
      const boxes = [...document.querySelectorAll('.topbar button, .topbar .avatar-chip, .topbar .session-title')]
        .filter(el => !el.closest('.settings-pop, .dropdown')).map(el => el.getBoundingClientRect())
        .filter(b => b.width > 0).sort((a, b) => a.left - b.left);
      return boxes.slice(1).filter((b, i) => b.left < boxes[i]!.right - 1).length;
    });
    expect(overlaps).toBe(0);
  });
}

import { expect, test, type Page } from '@playwright/test';

const app = (css: string, body = '<header><b>FORMA</b> <button>Menu</button></header><main><h1>Objednávky</h1><button>Nová</button></main>') =>
  `<!doctype html><html lang="sk"><head><meta charset="utf-8"><style>*{box-sizing:border-box}body{margin:0;font:15px Arial}h1{margin:0;font-size:27px}button{padding:12px}header{height:60px;background:#123;color:#fff}@media(max-width:480px){header{height:100px}}${css}</style></head><body>${body}</body></html>`;
const broken = app('header{position:fixed;inset:0 0 auto}main{padding-top:64px}');
const fixed = app('');
const notice = (page: Page) => page.locator('#previewCheckNotice');

async function show(page: Page, html: string, state: Record<string, unknown> = {}) {
  await page.evaluate(({ html, state }) => {
    const store = window.__forgeStore;
    if (!store.getState().liveId) {
      const snap = store.getState().createSnapshot('manual', 'Demo', '<p>x</p>');
      store.setState({ liveId: snap.id, liveHtml: snap.html, view: 'workspace' });
    }
    store.setState({ sandboxHtml: html, ...state });
  }, { html, state });
}

let aiCalls: string[];
test.beforeEach(async ({ page }) => {
  aiCalls = [];
  page.on('request', request => { if (request.method() === 'POST' && /\/api\/(ai|generate|jobs|sandbox)/.test(request.url())) aiCalls.push(request.url()); });
  await page.route('**/api/auth/me', r => r.fulfill({ json: { user: { id: 'local-tests', email: 'l@e.test', plan: 'free' }, quota: { used: 0, limit: 10, remaining: 10, plan: 'free' } } }));
  await page.goto('http://localhost:5174/');
  await page.fill('#homeInput', 'SaaS landing');
  await page.click('#homeSend');
  await page.waitForFunction(() => { const s = window.__forgeStore.getState(); return s.snapshots.length > 0 && !s.generating; });
});

test('chybu povie ľudsky a Opraviť iba pripraví správu', async ({ page }) => {
  await show(page, broken);
  await expect(notice(page)).toContainText('Na telefóne hlavička zakrýva „Objednávky“.');
  await page.evaluate(() => window.__forgeStore.getState().setPromptDraft('Pridaj filter'));
  await notice(page).getByRole('button', { name: 'Opraviť' }).click();
  const input = page.locator('#promptInput');
  await expect(input).toHaveValue(/^Pridaj filter\n\n.*hlavička zakrýva/s);
  await expect(input).not.toHaveValue(/Objednávky/);
  await expect(input).toBeFocused();
  await expect(notice(page)).toBeHidden();
  await page.waitForTimeout(500);
  expect(await page.evaluate(() => window.__forgeStore.getState().generating)).toBe(false);
  expect(aiCalls).toEqual([]);
});

test('keď sa oprava k rozpísanej správe nezmestí, nič sa neodreže a hláška ostane', async ({ page }) => {
  await show(page, broken);
  await expect(notice(page)).toBeVisible();
  const long = 'a'.repeat(3950);
  await page.evaluate(text => window.__forgeStore.getState().setPromptDraft(text), long);
  await notice(page).getByRole('button', { name: 'Opraviť' }).click();
  await expect(page.getByText('Oprava sa do správy nezmestí. Najprv ju skráť alebo odošli.')).toBeVisible();
  await expect(page.locator('#promptInput')).toHaveValue(long);
  await expect(notice(page)).toBeVisible();
});

test('opravená verzia hlášku odstráni, zavretá sa pre tú istú verziu nevráti', async ({ page }) => {
  await show(page, broken);
  await expect(notice(page)).toBeVisible();
  await show(page, fixed);
  await expect(notice(page)).toBeHidden();
  await page.waitForTimeout(2500);
  await expect(notice(page)).toBeHidden();
  await show(page, broken);
  await notice(page).getByRole('button', { name: 'Zavrieť' }).click();
  await page.evaluate(() => { const s = window.__forgeStore.getState(); s.setTab('code'); s.setTab('preview'); s.toggleEditMode(); });
  await page.waitForTimeout(2500);
  await expect(notice(page)).toBeHidden();
});

test('počas generovania, kontroly zmien, histórie a pri páde sa nekontroluje', async ({ page }) => {
  await show(page, broken, { generating: true });
  await page.waitForTimeout(2500);
  await expect(notice(page)).toBeHidden();
  await page.evaluate(() => window.__forgeStore.setState({ generating: false }));
  await expect(notice(page)).toBeVisible();
  await page.evaluate(() => window.__forgeStore.getState().setRuntimeCrash({ message: 'x', timestamp: 1 }));
  await expect(notice(page)).toBeHidden();
  await expect(page.locator('#runtimeCrashBanner')).toBeVisible();
});

test('appka s vlastnými dátami sa skontroluje a skrytá kópia do nich nezapíše', async ({ page }) => {
  await show(page, app('', '<h1 id="t"></h1><script>const n=Number(localStorage.getItem("n")||0)+1;localStorage.setItem("n",n);document.getElementById("t").textContent="Otvorenie "+n;if(innerWidth<600)document.getElementById("t").style.width="900px"</script>'));
  await expect(notice(page)).toContainText('širšia než displej');
  const stored = await page.evaluate(() => Object.keys(localStorage).filter(k => /preview/i.test(k)).map(k => localStorage.getItem(k)).join());
  expect(stored).toContain('"1"');
  expect(stored).not.toContain('"2"');
});

test('hláška nezakrýva ovládanie a zmestí sa', async ({ page }) => {
  for (const width of [390, 1280]) {
    await page.setViewportSize({ width, height: 844 });
    if (width === 390) await page.evaluate(() => (document.querySelector('[data-mtab="chat"]') as HTMLElement | null)?.click());
    await show(page, broken);
    await expect(notice(page)).toBeAttached();
    await page.screenshot({ path: test.info().outputPath(`hlaska-${width}.png`) });
    await expect(notice(page)).toBeVisible();
    for (const button of await notice(page).getByRole('button').all()) await button.click({ trial: true });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
  }
});

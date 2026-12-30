import { expect, test, type Page } from '@playwright/test';
import { generate, open, state, user } from './support/app.ts';
import { serveBuiltApp, type BuiltApp } from './support/built.ts';

test.describe.configure({ mode: 'serial' });
test.use({ serviceWorkers: 'allow' });

let app: BuiltApp;
test.beforeAll(async () => {
  app = await serveBuiltApp();
});
test.afterAll(() => app.close());

/** A cheaper phone on a slow mobile network, the same profile as the first measurement of the app. */
async function slowDown(page: Page) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Network.enable');
  await cdp.send('Network.emulateNetworkConditions', {
    offline: false,
    latency: 150,
    downloadThroughput: (1.6 * 1024 * 1024) / 8,
    uploadThroughput: (750 * 1024) / 8,
  });
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
}

test('F7: signing in is ready within two seconds on a slow phone and nothing jumps', async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
  const page = await context.newPage();
  const loaded: string[] = [];
  let bytes = 0;
  page.on('request', r => loaded.push(r.url()));
  page.on('requestfinished', r => void r.sizes().then(s => (bytes += s.responseBodySize), () => {}));
  await slowDown(page);
  await page.addInitScript(() => {
    const seen = window as unknown as { shift: number };
    seen.shift = 0;
    new PerformanceObserver(list => {
      for (const entry of list.getEntries()) seen.shift += (entry as unknown as { value: number }).value;
    }).observe({ type: 'layout-shift', buffered: true });
  });
  await page.goto(app.url);
  await expect(page.getByRole('button', { name: /Google/ })).toBeVisible({ timeout: 30_000 });
  const login = await page.evaluate(() => Math.round(performance.now()));
  await page.waitForTimeout(2_000);
  const { fcp, shift } = await page.evaluate(() => ({
    fcp: Math.round(performance.getEntriesByName('first-contentful-paint')[0].startTime),
    shift: (window as unknown as { shift: number }).shift,
  }));
  console.log(`F7 FCP ${fcp} ms, prihlásenie ${login} ms, CLS ${shift.toFixed(3)}, ${Math.round(bytes / 1024)} kB`);
  expect(loaded.filter(url => !url.startsWith(app.url) && url.startsWith('http') && !url.includes('127.0.0.1'))).toEqual([]);
  expect(loaded.filter(url => /firestore|Workspace|Editor|Export|jszip|zod|ProjectLibrary/i.test(url))).toEqual([]);
  expect(fcp).toBeLessThanOrEqual(2_000);
  expect(shift).toBeLessThan(0.05);
  await context.close();
});

/** Waits until the whole app is kept in the browser. */
const kept = (page: Page) =>
  page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });

test('F7: after the first visit the app opens without the internet, with the work and its fonts', async ({ browser }) => {
  const context = await browser.newContext({ baseURL: app.url, serviceWorkers: 'allow', viewport: { width: 390, height: 844 } });
  const first = await context.newPage();
  await open(first, user('offline'));
  await generate(first, 'Zoznam úloh');
  const { projectId } = await state(first);
  await kept(first);
  await first.close();

  await context.setOffline(true);
  const page = await context.newPage();
  await page.goto('/');
  await expect(page.locator('#homeInput')).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText('Bez pripojenia.')).toBeVisible();
  expect(await page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true);
  await page.goto(`/project/${projectId}`);
  await page.getByRole('tab', { name: /Náhľad/ }).click();
  await expect(page.frameLocator('iframe[title="Náhľad projektu"]').locator('h1')).toHaveText('Verzia 1', { timeout: 20_000 });
  const fonts = await page.evaluate(async () => {
    await document.fonts.ready;
    return [...document.fonts].filter(f => f.status === 'loaded' && f.family.includes('Plus Jakarta Sans')).length;
  });
  // Basic letters and Slovak ones are in two files.
  expect(fonts).toBe(2);
  await context.close();
});

test('F7: a new version waits for the work and for the person, and leaves other tabs alone', async ({ browser }) => {
  const context = await browser.newContext({ baseURL: app.url, serviceWorkers: 'allow' });
  const page = await context.newPage();
  await open(page, user('update'));
  await generate(page, 'Zoznam úloh');
  await kept(page);
  await page.reload();
  await expect(page.locator('#promptInput')).toBeVisible({ timeout: 20_000 });
  const other = await context.newPage();
  await other.goto('/');
  await expect(other.locator('#homeInput')).toBeVisible({ timeout: 20_000 });
  const mark = (tab: Page) => tab.evaluate(() => Object.assign(window, { sameTab: true }));
  const same = (tab: Page) => tab.evaluate(() => 'sameTab' in window);
  await mark(page);
  await mark(other);

  // AI is still writing when the new version comes out.
  await page.evaluate(() => {
    const real = window.fetch;
    const held = window as unknown as { finish: () => void };
    window.fetch = (input, init) => {
      if (!String(input).includes('/api/generate')) return real(input, init);
      const send = (event: object) => new TextEncoder().encode(`data: ${JSON.stringify(event)}\n\n`);
      const body = new ReadableStream({
        start(controller) {
          controller.enqueue(send({ type: 'phase', phase: 'code' }));
          held.finish = () => {
            controller.enqueue(send({ type: 'html', html: '<!doctype html><html lang="sk"><body><h1>Verzia 2</h1></body></html>' }));
            controller.enqueue(send({ type: 'done', hasHtml: true, summary: 'ok' }));
            controller.close();
          };
        },
      });
      return Promise.resolve(new Response(body, { headers: { 'Content-Type': 'text/event-stream' } }));
    };
  });
  await page.locator('#promptInput').fill('Pridaj filter');
  await page.locator('#promptInput').press('Enter');
  await expect.poll(async () => (await state(page)).generating).toBe(true);

  app.release('VORKEI po novom');
  await page.evaluate(async () => (await navigator.serviceWorker.ready).update());
  const refresh = page.getByRole('button', { name: 'Obnoviť na novú verziu' });
  await expect(page.getByText('Nová verzia je pripravená.')).toBeVisible();
  await expect(refresh).toBeDisabled();

  await page.evaluate(() => (window as unknown as { finish: () => void }).finish());
  await expect.poll(async () => (await state(page)).saveStatus).toBe('server');
  await expect(refresh).toBeEnabled();
  // A message that was not sent yet exists only in this tab.
  await page.locator('#promptInput').fill('Rozpísaná veta');
  await expect(refresh).toBeDisabled();
  await page.locator('#promptInput').fill('');
  await expect(refresh).toBeEnabled();
  expect(await same(page)).toBe(true);
  expect(await page.title()).not.toBe('VORKEI po novom');

  await refresh.click();
  await expect(page).toHaveTitle('VORKEI po novom', { timeout: 20_000 });
  await expect.poll(async () => (await state(page)).snapshots.length, { timeout: 20_000 }).toBe(2);
  expect(await same(other)).toBe(true);
  await expect(other.getByText('Nová verzia je pripravená.')).toBeVisible();
  await other.getByRole('button', { name: 'Obnoviť na novú verziu' }).click();
  await expect(other).toHaveTitle('VORKEI po novom', { timeout: 20_000 });
  await context.close();
});

test('F7: installing is offered once, after the first app, with steps for the device', async ({ browser }) => {
  const context = await browser.newContext({
    baseURL: app.url,
    serviceWorkers: 'block',
    viewport: { width: 390, height: 844 },
    userAgent:
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1',
  });
  const page = await context.newPage();
  await open(page, user('install'));
  const offer = page.getByText('Pridaj si VORKEI na plochu', { exact: false });
  await page.getByRole('button', { name: 'Otvoriť navigáciu' }).click();
  await expect(page.getByRole('button', { name: 'Nainštalovať VORKEI' })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(offer).toHaveCount(0);

  await generate(page, 'Zoznam úloh');
  await expect(offer).toBeVisible();
  await page.getByRole('button', { name: 'Ukázať ako' }).click();
  await expect(page.getByRole('dialog').getByText('Posuň nižšie a vyber Pridať na plochu.')).toBeVisible();
  await page.getByRole('button', { name: 'Rozumiem' }).click();
  await expect(offer).toHaveCount(0);

  await page.goto('/new');
  await expect(page.locator('#homeInput')).toBeFocused({ timeout: 20_000 });
  await expect(page).toHaveURL(`${app.url}/`);
  await expect(offer).toHaveCount(0);
  await page.getByRole('button', { name: 'Otvoriť navigáciu' }).click();
  await expect(page.getByRole('button', { name: 'Nainštalovať VORKEI' })).toBeVisible();
  await context.close();
});

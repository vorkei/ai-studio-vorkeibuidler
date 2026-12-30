import { expect, type Page } from '@playwright/test';
import { REFERENCE_APPS } from '../../scripts/eval/referenceApps.ts';
import { generate, open, state, user, type StreamEvent } from './app.ts';

const APPS = ['kanban', 'domaci-rozpocet', 'nakupny-zoznam', 'katalog-knih'].map(id => REFERENCE_APPS[id].build(false));

const respond = (n: number): StreamEvent[] => [
  { type: 'phase', phase: 'code' },
  { type: 'text', delta: 'Hotovo. Úlohy pridáš cez pole **Nová úloha** a presunieš ich tlačidlami.\n\n- Dáta ostávajú v prehliadači\n- Funguje aj na mobile' },
  { type: 'html', html: APPS[(n - 1) % APPS.length] },
  { type: 'done', hasHtml: true, summary: 'ok' },
];

export type Visit = (name: string) => Promise<void>;

/** Goes through every screen and window of the app with real-looking content and stops at each. */
export async function walkScreens(page: Page, visit: Visit): Promise<void> {
  const compact = page.viewportSize()!.width < 1024;
  const dialog = page.getByRole('dialog');
  const shown = async (name: string) => {
    await page.waitForTimeout(400);
    await visit(name);
  };
  const closeTop = async () => {
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
  };
  const pane = async (name: RegExp) => {
    if (compact) await page.getByRole('tab', { name }).click();
  };

  await page.context().route('**/api/usage', r =>
    r.fulfill({ json: { ok: true, data: { limit: 50, remaining: 43, resetsAt: Date.now() + 3_600_000 } } }),
  );
  await page.context().route('**/api/github/status', r => r.fulfill({ json: { configured: true, connected: false } }));

  await page.goto('/');
  await expect(page.getByRole('button', { name: /Google/ })).toBeVisible({ timeout: 20_000 });
  await shown('01-prihlasenie');

  await open(page, user('screens'), respond);
  await shown('02-domov-prazdny');

  for (const title of ['Kanban pre malý tím', 'Domáci rozpočet', 'Nákupný zoznam']) {
    await page.evaluate(() => (window.__store.getState() as unknown as { newProject: () => void }).newProject());
    await generate(page, title);
    await page.evaluate(async name => {
      const store = window.__store.getState() as unknown as { setTitle: (t: string) => void; persistNow: () => Promise<unknown> };
      store.setTitle(name);
      await store.persistNow();
    }, title);
  }
  await generate(page, 'Pridaj farebné označenie položiek podľa kategórie');
  await page.goto('/');
  await expect(page.locator('#homeInput')).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText('Domáci rozpočet').first()).toBeVisible();
  await page.waitForTimeout(800);
  await shown('03-domov');
  await page.locator('#homeInput').fill('Rezervačný systém pre kaderníctvo s kalendárom a zoznamom klientov');
  await shown('04-domov-zadanie');

  if (compact) {
    await page.locator('#mobileDrawerBtn').click();
    await shown('05-navigacia');
    await page.keyboard.press('Escape');
    const close = page.getByRole('button', { name: 'Zavrieť navigáciu' });
    if (await close.isVisible()) await close.click();
  }

  await page.goto('/projects');
  await expect(dialog.getByText('Domáci rozpočet').first()).toBeVisible({ timeout: 20_000 });
  await shown('06-projekty');
  await closeTop();

  await page.goto('/templates');
  await expect(page.getByRole('heading', { name: 'Šablóny projektov' })).toBeVisible({ timeout: 20_000 });
  await shown('07-sablony');

  await page.goto('/');
  const recent = page.getByRole('button', { name: /^Nákupný zoznam/ });
  await expect(recent).toBeVisible({ timeout: 20_000 });
  await shown('07b-obnova');
  await page.getByRole('button', { name: 'Zahodiť' }).first().click();
  await recent.click();
  await expect(page.locator('#promptInput')).toBeVisible();
  await shown('08-chat');
  await pane(/Náhľad/);
  await expect(page.frameLocator('iframe[title="Náhľad projektu"]').locator('h1')).toBeVisible();
  await shown('09-nahlad');
  await page.getByRole('button', { name: 'Viac akcií pracoviska' }).click();
  await shown('10-akcie');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Export', exact: true }).or(page.getByTitle(/^Exportovať HTML/)).first().click();
  await expect(dialog).toBeVisible();
  await shown('11-export');
  await closeTop();
  await page.keyboard.press('Control+p');
  await expect(dialog).toBeVisible();
  await shown('12-rychly-prechod');
  await closeTop();
  if (compact) {
    await pane(/Kód/);
    await shown('13-kod');
    await pane(/Verzie/);
    await shown('14-verzie');
    await pane(/Chat/);
  } else {
    await page.getByRole('button', { name: 'Kód', exact: true }).click();
    await shown('13-kod');
    await page.getByRole('button', { name: 'Diff', exact: true }).or(page.getByRole('button', { name: 'Zmeny', exact: true })).first().click();
    await shown('14-porovnanie');
    await page.getByRole('button', { name: 'Náhľad', exact: true }).click();
  }
  await page.getByRole('button', { name: 'Prílohy a rýchle akcie' }).click();
  await expect(dialog).toBeVisible();
  await shown('15-prilohy');
  await closeTop();
  await page.getByRole('button', { name: /^Rozhodnutia projektu/ }).click();
  await shown('16-rozhodnutia');
  await page.keyboard.press('Escape');

  // An answer that never ends, so the running creation stays on the screen.
  await page.evaluate(() => {
    const real = window.fetch;
    window.fetch = (input, init) => {
      if (!String(input).includes('/api/generate')) return real(input, init);
      const events = [
        { type: 'phase', phase: 'text' },
        { type: 'phase', phase: 'code' },
        { type: 'text', delta: 'Pridávam filter podľa kategórie.' },
      ];
      const body = new ReadableStream({
        start(controller) {
          for (const event of events) controller.enqueue(new TextEncoder().encode(`data: ${JSON.stringify(event)}\n\n`));
          init?.signal?.addEventListener('abort', () => controller.error(new DOMException('', 'AbortError')));
        },
      });
      return Promise.resolve(new Response(body, { headers: { 'Content-Type': 'text/event-stream' } }));
    };
  });
  await page.locator('#promptInput').fill('Pridaj filter podľa kategórie');
  await page.locator('#promptInput').press('Enter');
  await expect(page.getByRole('button', { name: 'Zastaviť generovanie' })).toBeVisible();
  await page.waitForTimeout(600);
  await shown('17-tvorba');
  await page.getByRole('button', { name: 'Zastaviť generovanie' }).click();
  await expect.poll(async () => (await state(page)).generating).toBe(false);

  await page.getByRole('button', { name: 'Účet a menu' }).click();
  await shown('18-ucet');
  await page.keyboard.press('Escape');

  await page.goto('/account');
  await expect(page.getByRole('heading', { name: 'Účet a údaje' })).toBeVisible({ timeout: 20_000 });
  await shown('20-ucet-a-udaje');
  await page.getByRole('button', { name: 'Zmazať účet' }).click();
  await shown('21-zmazanie-uctu');
  await closeTop();

  await page.context().setOffline(true);
  await page.evaluate(() => window.__store.getState().goHome());
  await shown('19-offline');
  await page.context().setOffline(false);
}


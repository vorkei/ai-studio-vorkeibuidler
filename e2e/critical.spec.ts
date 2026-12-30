import { expect, test, type Page } from '@playwright/test';

/* The page exposes these two hooks only when it is served with VITE_E2E=1. */
type Snap = { id: string; v: number; html: string };
type State = {
  projectId: string;
  projectTitle: string;
  saveStatus: string;
  liveHtml: string | null;
  generating: boolean;
  messages: Array<{ id: string; text: string }>;
  snapshots: Snap[];
  generate: (text: string, a: undefined, b: unknown[], intent: string) => void;
  duplicateProject: () => Promise<boolean>;
  saveEditedCode: (html: string, note: string) => void;
  loadSnapshotBodyIfMissing: (id: string) => Promise<string | null>;
  goHome: () => void;
};
declare global {
  interface Window {
    __signIn: (sub: string) => Promise<unknown>;
    __store: { getState: () => State };
  }
}

const EMULATOR = /127\.0\.0\.1:8085/;
const page1 = (n: number | string) => `<!doctype html><html lang="sk"><body><h1>Verzia ${n}</h1></body></html>`;

async function open(page: Page, user: string): Promise<{ tokens: Array<string | undefined> }> {
  const seen: { tokens: Array<string | undefined> } = { tokens: [] };
  let n = 0;
  await page.context().route(/fonts\.(googleapis|gstatic)/, r => r.abort());
  await page.context().route('**/api/generate', async route => {
    seen.tokens.push(route.request().headers()['authorization']);
    n += 1;
    const events = [
      { type: 'phase', phase: 'code' },
      { type: 'text', delta: `Odpoveď ${n}` },
      { type: 'html', html: page1(n) },
      { type: 'done', hasHtml: true, summary: 'ok' },
    ];
    await route.fulfill({
      contentType: 'text/event-stream',
      body: events.map(e => `data: ${JSON.stringify(e)}\n\n`).join(''),
    });
  });
  await signIn(page, user);
  return seen;
}

async function signIn(page: Page, user: string) {
  await page.goto('/');
  await page.waitForFunction(() => '__signIn' in window && '__store' in window);
  await page.evaluate(u => window.__signIn(u), user);
  await expect(page.locator('#homeInput, #promptInput').first()).toBeVisible({ timeout: 20_000 });
}

const state = (page: Page) =>
  page.evaluate(() => {
    const { projectId, projectTitle, saveStatus, liveHtml, messages, snapshots, generating } =
      window.__store.getState();
    return { projectId, projectTitle, saveStatus, liveHtml, messages, snapshots, generating };
  });

async function generate(page: Page, text: string, expectStatus = 'server') {
  const versions = (await state(page)).snapshots.length;
  await page.evaluate(t => window.__store.getState().generate(t, undefined, [], 'code'), text);
  // The status alone is not enough: until the answer arrives it still belongs to the previous version.
  await expect
    .poll(
      async () => {
        const s = await state(page);
        return { generating: s.generating, versions: s.snapshots.length, saveStatus: s.saveStatus };
      },
      { timeout: 20_000 },
    )
    .toEqual({ generating: false, versions: versions + 1, saveStatus: expectStatus });
}

async function reload(page: Page) {
  await page.reload();
  await expect(page.locator('#homeInput, #promptInput').first()).toBeVisible({ timeout: 30_000 });
}

/** Leaves only the sign-in, so the next load has to read everything from the cloud. */
async function wipeDevice(page: Page) {
  await page.evaluate(async () => {
    localStorage.clear();
    const names = (await indexedDB.databases()).map(d => d.name ?? '').filter(n => n.startsWith('vorkei-'));
    await Promise.all(
      names.map(
        name =>
          new Promise<void>((resolve, reject) => {
            const request = indexedDB.deleteDatabase(name);
            request.onsuccess = () => resolve();
            request.onerror = () => reject(request.error);
          }),
      ),
    );
  });
}

const user = (name: string) => `${name}${Date.now()}${Math.floor(Math.random() * 1e6)}`;

test('K1: a duplicate keeps the content of every version', async ({ page }) => {
  await open(page, user('dup'));
  for (let i = 1; i <= 6; i++) await generate(page, `Zadanie ${i}`);
  await wipeDevice(page);
  await reload(page);
  const original = (await state(page)).projectId;
  expect(await page.evaluate(() => window.__store.getState().duplicateProject())).toBe(true);
  // Read the copy back from the cloud only.
  await wipeDevice(page);
  await reload(page);
  const copy = await state(page);
  expect(copy.projectId).not.toBe(original);
  const bodies: Array<string | null> = [];
  for (const s of copy.snapshots) {
    bodies.push(await page.evaluate(id => window.__store.getState().loadSnapshotBodyIfMissing(id), s.id));
  }
  expect(bodies).toEqual([1, 2, 3, 4, 5, 6].map(page1));
});

test('K1: no copy is made when old versions cannot be read', async ({ page }) => {
  await open(page, user('dupfail'));
  await generate(page, 'Prvé');
  await generate(page, 'Druhé');
  await wipeDevice(page);
  await reload(page);
  const before = await state(page);
  await page.context().setOffline(true);
  expect(await page.evaluate(() => window.__store.getState().duplicateProject())).toBe(false);
  expect((await state(page)).projectId).toBe(before.projectId);
});

test('K2: a full browser storage does not stop the cloud save', async ({ page }) => {
  await open(page, user('full'));
  await page.evaluate(() => {
    let k = 0;
    for (const size of [200_000, 500, 1]) {
      try {
        for (;;) localStorage.setItem(`fill${k++}`, 'x'.repeat(size));
      } catch {
        /* full at this size */
      }
    }
  });
  await generate(page, 'Projekt pri plnom úložisku');
  const { projectId } = await state(page);
  await wipeDevice(page);
  await reload(page);
  const after = await state(page);
  expect(after.projectId).toBe(projectId);
  expect(after.liveHtml).toBe(page1(1));
});

test('K3: work done without a connection opens after reload and reaches the cloud', async ({ page }) => {
  await open(page, user('offline'));
  await generate(page, 'Základ');
  const { projectId } = await state(page);
  await page.context().route(EMULATOR, r => r.abort());
  for (const n of ['bez spojenia A', 'bez spojenia B']) {
    await page.evaluate(html => window.__store.getState().saveEditedCode(html, 'offline'), page1(n));
    await page.waitForTimeout(300);
  }
  await page.context().unroute(EMULATOR);
  await reload(page);
  const restored = await state(page);
  expect(restored.projectId).toBe(projectId);
  expect(restored.liveHtml).toBe(page1('bez spojenia B'));
  await expect.poll(async () => (await state(page)).saveStatus, { timeout: 20_000 }).toBe('server');
  await generate(page, 'Ďalšia úprava');
  await wipeDevice(page);
  await reload(page);
  expect((await state(page)).snapshots.map(s => s.v)).toEqual([1, 2, 3, 4]);
});

test('K3: changes from two devices are both kept', async ({ page, browser }) => {
  const account = user('two');
  await open(page, account);
  await generate(page, 'Základ');
  await page.context().route(EMULATOR, r => r.abort());
  await page.evaluate(html => window.__store.getState().saveEditedCode(html, 'prvé'), page1('zariadenie 1'));
  await page.waitForTimeout(300);

  const other = await browser.newContext({ serviceWorkers: 'block' });
  const second = await other.newPage();
  await open(second, account);
  await second.evaluate(html => window.__store.getState().saveEditedCode(html, 'druhé'), page1('zariadenie 2'));
  await expect.poll(async () => (await state(second)).saveStatus, { timeout: 20_000 }).toBe('server');
  await other.close();

  await page.context().unroute(EMULATOR);
  await reload(page);
  await expect.poll(async () => (await state(page)).saveStatus, { timeout: 20_000 }).toBe('server');
  const { snapshots } = await state(page);
  expect(snapshots.map(s => s.v)).toEqual([1, 2, 3]);
  const bodies: Array<string | null> = [];
  for (const s of snapshots) {
    bodies.push(await page.evaluate(id => window.__store.getState().loadSnapshotBodyIfMissing(id), s.id));
  }
  expect(bodies).toEqual([page1(1), page1('zariadenie 2'), page1('zariadenie 1')]);
});

test('F2.9: work bigger than localStorage survives a reload without the cloud', async ({ page }) => {
  await open(page, user('big'));
  await generate(page, 'Základ');
  await page.context().route(EMULATOR, r => r.abort());
  for (let i = 0; i < 16; i++) {
    await page.evaluate(n => window.__store.getState().saveEditedCode(`<p>${n}</p>${'ľ'.repeat(400_000)}`, 'veľké'), i);
  }
  await expect.poll(async () => (await state(page)).saveStatus, { timeout: 20_000 }).toBe('local');
  await page.evaluate(() => localStorage.clear());
  await page.context().unroute(EMULATOR);
  await reload(page);
  const { snapshots } = await state(page);
  expect(snapshots.map(s => s.v)).toEqual(Array.from({ length: 17 }, (_, i) => i + 1));
  expect(snapshots.at(-1)?.html).toHaveLength(400_009);
});

test('K3: a deleted project does not come back', async ({ page }) => {
  await open(page, user('del'));
  await generate(page, 'Na zmazanie');
  const { projectId } = await state(page);
  await page.evaluate(() => window.__store.getState().goHome());
  await page.getByRole('button', { name: 'Zobraziť všetky' }).click();
  await page.getByRole('button', { name: /Vymazať projekt/ }).first().click();
  await page.getByRole('button', { name: 'Vymazať', exact: true }).click();
  await expect(page.getByText('Projekt bol vymazaný')).toBeVisible();
  await reload(page);
  expect((await state(page)).projectId).not.toBe(projectId);
});

test('K4: the app calls AI with the ID token and the server refuses callers without it', async ({ page, request }) => {
  const seen = await open(page, user('auth'));
  await generate(page, 'S prihlásením');
  expect(seen.tokens[0]).toMatch(/^Bearer .+/);
  const res = await request.post('/api/generate', {
    data: { projectId: 'p1', prompt: 'Vytvor appku', intent: 'code' },
  });
  expect(res.status()).toBe(401);
});

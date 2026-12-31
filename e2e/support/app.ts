import { expect, type Locator, type Page } from '@playwright/test';

/* The page exposes these two hooks only when it is served with VITE_E2E=1. */
export type File = { name: string; content: string };
export type Snap = { id: string; v: number; html: string };
export type State = {
  projectId: string;
  projectTitle: string;
  saveStatus: string;
  liveHtml: string | null;
  generating: boolean;
  messages: Array<{ id: string; role: string; text: string }>;
  snapshots: Snap[];
  generate: (text: string, a: undefined, b: unknown[], intent: string) => void;
  duplicateProject: () => Promise<boolean>;
  deleteProject: (id: string) => Promise<boolean>;
  deleteSnapshot: (id: string) => Promise<boolean>;
  saveEditedCode: (html: string, note: string, files?: File[]) => void;
  restoreSnapshot: (id: string) => void;
  vfs: Record<string, File[]>;
  loadSnapshotBodyIfMissing: (id: string) => Promise<string | null>;
  goHome: () => void;
  goEditor: () => void;
  backToLive: () => void;
  setTab: (tab: string) => void;
  setSubmitIntent: (intent: string) => void;
  setPromptDraft: (text: string) => void;
  setSaveOpenEditor: (save: (() => boolean) | null) => void;
};
declare global {
  interface Window {
    __signIn: (sub: string) => Promise<unknown>;
    __store: { getState: () => State };
  }
}

export const EMULATOR = /127\.0\.0\.1:8085/;
export const page1 = (n: number | string) => `<!doctype html><html lang="sk"><body><h1>Verzia ${n}</h1></body></html>`;

export type Sent = { prompt: string; decisions?: string; currentHtml: string | null; approvedPlan?: string; history: Array<{ content: string }>; attachments: Array<{ textContent?: string }> };
export type StreamEvent = Record<string, unknown>;
export const answer = (n: number): StreamEvent[] => [
  { type: 'phase', phase: 'code' },
  { type: 'text', delta: `Odpoveď ${n}` },
  { type: 'html', html: page1(n) },
  { type: 'done', hasHtml: true, summary: 'ok' },
];

/** Signs in with a fake AI; `respond` gives the events of the n-th request. */
export async function open(page: Page, user: string, respond: (n: number) => StreamEvent[] = answer) {
  const seen: { tokens: Array<string | undefined>; sent: Sent[] } = { tokens: [], sent: [] };
  let n = 0;
  await page.context().route(/fonts\.(googleapis|gstatic)/, r => r.abort());
  await page.context().route('**/api/generate', async route => {
    seen.tokens.push(route.request().headers()['authorization']);
    seen.sent.push(route.request().postDataJSON() as Sent);
    n += 1;
    await route.fulfill({
      contentType: 'text/event-stream',
      body: respond(n).map(e => `data: ${JSON.stringify(e)}\n\n`).join(''),
    });
  });
  await signIn(page, user);
  return seen;
}

export async function signIn(page: Page, user: string) {
  await page.goto('/');
  await page.waitForFunction(() => '__signIn' in window);
  await page.evaluate(u => window.__signIn(u), user);
  // The workspace loads only for a signed-in person.
  await page.waitForFunction(() => '__store' in window);
  await expect(page.locator('#homeInput, #promptInput').first()).toBeVisible({ timeout: 20_000 });
}

export const state = (page: Page) =>
  page.evaluate(() => {
    const { projectId, projectTitle, saveStatus, liveHtml, messages, snapshots, generating } =
      window.__store.getState();
    return { projectId, projectTitle, saveStatus, liveHtml, messages, snapshots, generating };
  });

export async function generate(page: Page, text: string, expectStatus = 'server') {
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

export async function reload(page: Page) {
  await page.reload();
  await expect(page.locator('#homeInput, #promptInput').first()).toBeVisible({ timeout: 30_000 });
}

/** Leaves only the sign-in, so the next load has to read everything from the cloud. */
export async function wipeDevice(page: Page) {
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

/**
 * The first click into a new preview. For about 100 ms after the frame appears, the whole Chromium still
 * gives the mouse to the page around it, so a click by a machine would get lost; a person is not that fast.
 */
export async function clickInPreview(target: Locator) {
  await expect(async () => {
    await target.hover();
    expect(await target.evaluate(element => element.matches(':hover'))).toBe(true);
  }).toPass({ timeout: 10_000 });
  await target.click();
}

export const user = (name: string) => `${name}${Date.now()}${Math.floor(Math.random() * 1e6)}`;

const CLOUD = 'http://127.0.0.1:8085/v1/';
const AS_ADMIN = { Authorization: 'Bearer owner' };

/** Asks the emulator directly, past the rules and the app. */
export async function cloudHasProject(projectId: string): Promise<boolean> {
  const answer = await fetch(`${CLOUD}projects/demo-vorkei/databases/(default)/documents:runQuery`, {
    method: 'POST',
    headers: AS_ADMIN,
    body: JSON.stringify({
      structuredQuery: {
        from: [{ collectionId: 'projects', allDescendants: true }],
        where: { fieldFilter: { field: { fieldPath: 'id' }, op: 'EQUAL', value: { stringValue: projectId } } },
      },
    }),
  });
  if (!answer.ok) throw new Error(`Emulator: ${answer.status} ${await answer.text()}`);
  return ((await answer.json()) as Array<{ document?: unknown }>).some(row => row.document);
}

/** Deletes one document the way another device would; `name` is its full Firestore name. */
export async function deleteFromCloud(name: string): Promise<void> {
  const answer = await fetch(CLOUD + name, { method: 'DELETE', headers: AS_ADMIN });
  if (!answer.ok) throw new Error(`Emulator: ${answer.status} ${await answer.text()}`);
}

export const accountId = (page: Page) =>
  page.evaluate(async () => (await indexedDB.databases()).map(d => /^vorkei-account-(.+)$/.exec(d.name ?? '')?.[1]).find(Boolean)!);

/** Every document of the account in the cloud, also under a project that is already gone. */
export async function cloudPaths(uid: string): Promise<string[]> {
  const root = `${CLOUD}projects/demo-vorkei/databases/(default)/documents/`;
  const list = async (collection: string): Promise<string[]> => {
    const answer = await fetch(`${root}${collection}?pageSize=300&showMissing=true`, { headers: AS_ADMIN });
    if (!answer.ok) throw new Error(`Emulator: ${answer.status} ${await answer.text()}`);
    const { documents = [] } = (await answer.json()) as { documents?: Array<{ name: string }> };
    return documents.map(({ name }) => name.split('/documents/')[1]);
  };
  const owned = (await Promise.all(['private', 'drafts', 'deletedProjects', 'projects'].map(c => list(`users/${uid}/${c}`)))).flat();
  const parts = owned
    .filter(path => path.includes('/projects/'))
    .flatMap(path => ['messages', 'snapshots', 'snapshotBodies'].map(c => list(`${path}/${c}`)));
  return [...owned, ...(await Promise.all(parts)).flat()];
}

/** Whether the sign-in service still knows the account. */
export async function accountExists(email: string): Promise<boolean> {
  const answer = await fetch('http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/projects/demo-vorkei/accounts:query', {
    method: 'POST',
    headers: { ...AS_ADMIN, 'Content-Type': 'application/json' },
    body: '{}',
  });
  if (!answer.ok) throw new Error(`Emulator: ${answer.status} ${await answer.text()}`);
  const { userInfo = [] } = (await answer.json()) as { userInfo?: Array<{ email?: string }> };
  return userInfo.some(info => info.email === email);
}

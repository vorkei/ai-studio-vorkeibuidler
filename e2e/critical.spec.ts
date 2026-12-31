import { expect, test, type Page } from '@playwright/test';
import {
  EMULATOR,
  accountId,
  cloudHasProject,
  deleteFromCloud,
  answer,
  generate,
  open,
  page1,
  reload,
  state,
  user,
  wipeDevice,
  type StreamEvent,
} from './support/app.ts';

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

test('K1: a version is not called saved while only the question before it is in the cloud', async ({ page }) => {
  await open(page, user('early'));
  await generate(page, 'Základ');
  let sendQuestion = () => {};
  let sendVersion = () => {};
  let questionLeft = () => {};
  const questionOnItsWay = new Promise<void>(resolve => (questionLeft = resolve));
  const questionMayGo = new Promise<void>(resolve => (sendQuestion = resolve));
  const versionMayGo = new Promise<void>(resolve => (sendVersion = resolve));
  let versionOnItsWay = false;
  await page.context().route(/127\.0\.0\.1:8085\/.*\/Write\/channel/, async route => {
    const body = decodeURIComponent(route.request().postData() ?? '');
    if (body.includes('/snapshotBodies/')) {
      versionOnItsWay = true;
      await versionMayGo;
    } else if (body.includes('/messages/')) {
      questionLeft();
      await questionMayGo;
    }
    await route.continue();
  });
  // The answer comes while the question is still on its way to the cloud.
  await page.context().route('**/api/generate', async route => {
    await questionOnItsWay;
    await route.fallback();
  });
  await page.evaluate(() => window.__store.getState().generate('Rýchla odpoveď', undefined, [], 'code'));
  await expect
    .poll(async () => {
      const s = await state(page);
      return { generating: s.generating, versions: s.snapshots.length };
    })
    .toEqual({ generating: false, versions: 2 });
  sendQuestion();
  // The version is sent only after the question is saved, so from here on the older save has ended.
  await expect.poll(() => versionOnItsWay, { timeout: 20_000 }).toBe(true);
  await page.waitForTimeout(500);
  expect((await state(page)).saveStatus).toBe('saving');
  sendVersion();
  await expect.poll(async () => (await state(page)).saveStatus, { timeout: 20_000 }).toBe('server');
  await wipeDevice(page);
  await reload(page);
  expect((await state(page)).snapshots.map(s => s.v)).toEqual([1, 2]);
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

  const other = await browser.newContext();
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
  await page.context().setOffline(true);
  for (let i = 0; i < 16; i++) {
    await page.evaluate(n => window.__store.getState().saveEditedCode(`<p>${n}</p>${'ľ'.repeat(400_000)}`, 'veľké'), i);
  }
  await expect.poll(async () => (await state(page)).saveStatus, { timeout: 20_000 }).toBe('local');
  await page.evaluate(() => localStorage.clear());
  await page.context().setOffline(false);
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

test('F2.1: unsaved text in the editor is saved as a version and sent to AI', async ({ page }) => {
  const seen = await open(page, user('dirty'));
  await generate(page, 'Základ');
  await page.evaluate(() => window.__store.getState().setTab('code'));
  await page.getByLabel(/^Editor súboru/).fill(page1('rukou'));
  await page.evaluate(() => window.__store.getState().generate('Uprav to', undefined, [], 'code'));
  await expect.poll(async () => (await state(page)).snapshots.length, { timeout: 20_000 }).toBe(3);
  expect((await state(page)).snapshots.map(s => s.html)).toEqual([page1(1), page1('rukou'), page1(2)]);
  expect(seen.sent[1].currentHtml).toBe(page1('rukou'));
});

test('F2.2: an answer that never finished keeps the old version and can be sent again', async ({ page }) => {
  const seen = await open(page, user('cut'), n => (n === 2 || n === 3 ? answer(n).slice(0, 3) : answer(n)));
  await generate(page, 'Základ');
  await page.evaluate(() => window.__store.getState().generate('Druhé zadanie', undefined, [], 'code'));
  const retry = page.getByRole('button', { name: 'Skúsiť znova' });
  await expect(retry).toBeVisible();
  expect((await state(page)).liveHtml).toBe(page1(1));
  expect((await state(page)).snapshots).toHaveLength(1);
  await retry.click();
  await expect.poll(() => seen.sent.length).toBe(3);
  await expect(retry).toBeVisible();

  // The question must survive even when the page is closed before it is answered.
  await expect.poll(async () => (await state(page)).saveStatus, { timeout: 20_000 }).toBe('server');
  await wipeDevice(page);
  await reload(page);
  expect((await state(page)).messages.map(m => m.text)).toEqual(['Základ', 'Odpoveď 1', 'Druhé zadanie']);
  await page.evaluate(() => window.__store.getState().setSubmitIntent('code'));
  await page.getByRole('button', { name: 'Skúsiť znova' }).click();
  await expect.poll(async () => (await state(page)).liveHtml, { timeout: 20_000 }).toBe(page1(4));
  expect((await state(page)).messages.map(m => m.text)).toEqual(['Základ', 'Odpoveď 1', 'Druhé zadanie', 'Odpoveď 4']);
  expect(seen.sent[3].prompt).toBe('Druhé zadanie');
  // Neither the unfinished answer nor the first request, which the app already shows.
  expect(seen.sent[3].history).toEqual([]);
});

test('F2.5: a template always starts a new project', async ({ page }) => {
  await open(page, user('tpl'));
  await generate(page, 'Môj projekt');
  const first = (await state(page)).projectId;
  await page.evaluate(() => window.__store.getState().goHome());
  await page.locator('#homeChips button').first().click();
  await expect.poll(async () => (await state(page)).liveHtml, { timeout: 20_000 }).toBe(page1(2));
  const second = await state(page);
  expect(second.projectId).not.toBe(first);
  expect(second.snapshots).toHaveLength(1);

  await page.evaluate(() => window.__store.getState().goEditor());
  await page.getByRole('button', { name: 'Použiť šablónu' }).first().click();
  await expect.poll(async () => (await state(page)).liveHtml, { timeout: 20_000 }).toBe(page1(3));
  expect((await state(page)).snapshots).toHaveLength(1);
  expect((await state(page)).projectId).not.toBe(second.projectId);
});

test('F2.9: a project from the old storage opens after the update and reaches the cloud', async ({ page }) => {
  await open(page, user('old'));
  const oldKey = await page.evaluate(async () => {
    const account = (await indexedDB.databases()).map(d => d.name ?? '').find(n => n.startsWith('vorkei-account-'));
    const version = (id: string, v: number) => ({
      id, projectId: 'prj_old', v, prompt: `P${v}`, kind: 'saas', time: '10:00', html: `<p>ľščť ${v}</p>`, pinned: false,
    });
    const conversation = [
      { id: 'm1', role: 'user', content: 'Ahoj' },
      { id: 'm2', role: 'assistant', content: 'Hotovo' },
    ];
    const project = {
      id: 'prj_old', title: 'Starý projekt', createdAt: 1, updatedAt: Date.now(), liveSnapshotId: 'b',
      publishedUrl: null, isPublic: false, cloudPending: true, conversation,
    };
    const key = `vorkei_scoped_db::${account}`;
    localStorage.setItem(
      key,
      JSON.stringify({
        projects: { prj_old: project },
        snapshots: { prj_old: [version('a', 1), version('b', 2)] },
        files: { prj_old: [] },
      }),
    );
    return key;
  });
  await reload(page);
  await expect.poll(async () => (await state(page)).saveStatus, { timeout: 20_000 }).toBe('server');
  const { projectId, liveHtml, snapshots, messages } = await state(page);
  expect({ projectId, liveHtml }).toEqual({ projectId: 'prj_old', liveHtml: '<p>ľščť 2</p>' });
  expect([snapshots.length, messages.length]).toEqual([2, 2]);
  expect(await page.evaluate(key => localStorage.getItem(key), oldKey)).toBeNull();
});

/** Text the model streams; the plan intent never creates a version. */
const plan = (text: string): StreamEvent[] => [
  { type: 'phase', phase: 'text' },
  { type: 'text', delta: text },
  { type: 'done', hasHtml: false, summary: 'ok' },
];

test('F2.4: twenty rounds keep their order after a reload', async ({ page }) => {
  test.setTimeout(90_000);
  await open(page, user('order'), n => plan(`Odpoveď ${n}`));
  const ask = async (n: number) => {
    await page.evaluate(t => window.__store.getState().generate(t, undefined, [], 'plan'), `Otázka ${n}`);
    await expect.poll(async () => (await state(page)).messages.at(-1)?.text).toBe(`Odpoveď ${n}`);
    await expect.poll(async () => (await state(page)).generating).toBe(false);
  };
  for (let n = 1; n <= 5; n++) await ask(n);
  // These rounds reach the cloud in one save, so the server gives all of them the same time.
  await page.context().route(EMULATOR, r => r.abort());
  for (let n = 6; n <= 20; n++) await ask(n);
  await page.waitForTimeout(500);
  await page.context().unroute(EMULATOR);
  await reload(page);
  await expect.poll(async () => (await state(page)).saveStatus, { timeout: 20_000 }).toBe('server');
  const expected = Array.from({ length: 20 }, (_, i) => [`Otázka ${i + 1}`, `Odpoveď ${i + 1}`]).flat();
  expect((await state(page)).messages.map(m => m.text)).toEqual(expected);
  await wipeDevice(page);
  await reload(page);
  expect((await state(page)).messages.map(m => m.text)).toEqual(expected);
});

test('F2.6: the longest request made only of diacritics is sent and kept whole', async ({ page }) => {
  const seen = await open(page, user('long'));
  const request = 'ľščťžýáíéúäôňďŕ'.repeat(534).slice(0, 7_999);
  await page.locator('#homeInput').fill(request);
  await expect(page.getByText(/7\s999 \/ 8\s000 znakov/)).toBeVisible();
  await page.evaluate(() => window.__store.getState().setSubmitIntent('code'));
  await page.locator('#homeSend').click();
  await expect.poll(async () => (await state(page)).saveStatus, { timeout: 20_000 }).toBe('server');
  await expect.poll(async () => (await state(page)).snapshots.length).toBe(1);
  await expect.poll(async () => (await state(page)).saveStatus, { timeout: 20_000 }).toBe('server');
  expect(seen.sent[0].prompt).toBe(request);
  await wipeDevice(page);
  await reload(page);
  expect((await state(page)).messages[0].text).toBe(request);
});

test('F2.6: a longer request is never cut: it can be split or sent as a file', async ({ page }) => {
  const seen = await open(page, user('over'));
  const home = page.locator('#homeInput');
  await home.fill('a'.repeat(4_500));
  await page.getByRole('button', { name: 'Rozdeliť do polí' }).click();
  await page.getByLabel('Účel').fill('Evidencia ľudí');
  await page.getByLabel('Funkcie').fill('Pridať\nVymazať');
  await page.getByRole('button', { name: 'Použiť v zadaní' }).click();
  await expect(home).toHaveValue('Účel:\nEvidencia ľudí\n\nFunkcie:\nPridať\nVymazať');

  const long = 'ž'.repeat(9_000);
  await home.fill(long);
  await expect(home).toHaveValue(long);
  await expect(page.locator('#homeSend')).toBeDisabled();
  await page.evaluate(() => window.__store.getState().setSubmitIntent('code'));
  await page.getByRole('button', { name: 'Vytvoriť zo súboru' }).click();
  await expect.poll(async () => (await state(page)).snapshots.length, { timeout: 20_000 }).toBe(1);
  expect(seen.sent[0].attachments[0].textContent).toBe(long);
});

test('F2.7: the approved plan is sent whole and separately', async ({ page }) => {
  const text = `1. ${'Obrazovka so zoznamom. '.repeat(400)}Koniec plánu.`;
  const seen = await open(page, user('plan'), n => (n === 1 ? plan(text) : answer(n)));
  await page.evaluate(() => window.__store.getState().generate('Navrhni', undefined, [], 'plan'));
  await page.getByRole('button', { name: 'Vygenerovať kód' }).click();
  await expect.poll(async () => (await state(page)).snapshots.length, { timeout: 20_000 }).toBe(1);
  expect(seen.sent[1].approvedPlan).toBe(text);
  await expect.poll(async () => (await state(page)).saveStatus, { timeout: 20_000 }).toBe('server');
  await wipeDevice(page);
  await reload(page);
  expect((await state(page)).messages[1].text).toBe(text);
});

test('F2.8: all files of a version come back from the cloud, also when they are over 1 MB', async ({ page }) => {
  await open(page, user('files'));
  await generate(page, 'Základ');
  const files = (size: number) => [
    { name: 'index.html', content: page1('viac súborov') },
    { name: 'styl.css', content: 'ď'.repeat(size) },
    { name: 'skripty/app.js', content: 'const a = 1;' },
  ];
  const save = (size: number) =>
    page.evaluate(f => window.__store.getState().saveEditedCode(f[0].content, 'súbory', f), files(size));
  await save(1_000);
  await save(1_200_000);
  await expect.poll(async () => (await state(page)).saveStatus, { timeout: 30_000 }).toBe('server');
  // A new page from AI keeps the other files.
  await generate(page, 'Uprav text');
  await wipeDevice(page);
  await reload(page);
  const { snapshots } = await state(page);
  const read = async (id: string) => {
    await page.evaluate(i => window.__store.getState().loadSnapshotBodyIfMissing(i), id);
    const found = await page.evaluate(i => window.__store.getState().vfs[i], id);
    return found.map(({ name, content }) => ({ name, content }));
  };
  expect(await read(snapshots[1].id)).toEqual(files(1_000));
  expect(await read(snapshots[2].id)).toEqual(files(1_200_000));
  expect((await read(snapshots[3].id)).map(f => f.name)).toEqual(['index.html', 'styl.css', 'skripty/app.js']);
});

test('F2.8: opening a version whose code the cloud no longer has says so', async ({ page }) => {
  await open(page, user('lost'));
  await generate(page, 'Prvá');
  await generate(page, 'Druhá');
  const { projectId, snapshots } = await state(page);
  const uid = await accountId(page);
  await wipeDevice(page);
  await deleteFromCloud(
    `projects/demo-vorkei/databases/(default)/documents/users/${uid}/projects/${projectId}/snapshotBodies/${snapshots[0].id}`,
  );
  await reload(page);
  await page.getByRole('button', { name: 'Ukázať históriu verzií' }).click();
  await page.getByRole('listitem').filter({ hasText: 'Verzia 1' }).getByRole('button', { name: 'Zobraziť' }).click();
  await expect(page.getByText('Obsah tejto verzie sa v cloude nenašiel.')).toBeVisible();
});

test('F2.8: a version too big for the cloud stays here, is announced and does not block the others', async ({ page }) => {
  await open(page, user('huge'));
  await generate(page, 'Základ');
  await page.evaluate(() => {
    const noise = Array.from(crypto.getRandomValues(new Uint8Array(65_000)), b => b.toString(36)).join('');
    let big = '';
    while (big.length < 2_000_000) {
      big += Array.from(crypto.getRandomValues(new Uint8Array(65_000)), b => String.fromCharCode(0x4e00 + b * 64)).join('');
    }
    window.__store.getState().saveEditedCode(`<p>${noise}${big}</p>`, 'obrovská');
  });
  await expect(page.getByText(/Do cloudu sa nezmestí verzia v2/)).toBeVisible({ timeout: 30_000 });
  await page.evaluate(html => window.__store.getState().saveEditedCode(html, 'malá'), page1('malá'));
  await expect.poll(async () => (await state(page)).saveStatus, { timeout: 20_000 }).toBe('local');
  await wipeDevice(page);
  await reload(page);
  expect((await state(page)).snapshots.map(s => s.v)).toEqual([1, 3]);
});

const deleteFirst = async (page: Page) => {
  await page.evaluate(() => window.__store.getState().goHome());
  await page.getByRole('button', { name: 'Zobraziť všetky' }).click();
  await page.getByRole('button', { name: /Vymazať projekt/ }).first().click();
  await page.getByRole('button', { name: 'Vymazať', exact: true }).click();
};

test('F2.10: a device with an old copy does not bring a deleted project back', async ({ page, browser }) => {
  const account = user('grave');
  await open(page, account);
  await generate(page, 'Spoločný');
  const { projectId } = await state(page);

  const other = await browser.newContext();
  const second = await other.newPage();
  await open(second, account);
  expect((await state(second)).projectId).toBe(projectId);
  await second.context().route(EMULATOR, r => r.abort());
  await second.evaluate(html => window.__store.getState().saveEditedCode(html, 'offline'), page1('offline práca'));
  await second.waitForTimeout(500);

  await deleteFirst(page);
  await expect(page.getByText('Projekt bol vymazaný')).toBeVisible();

  await second.context().unroute(EMULATOR);
  await reload(second);
  await expect(second.getByText(/bol vymazaný na inom zariadení/)).toBeVisible({ timeout: 20_000 });
  await reload(page);
  expect((await state(page)).projectId).not.toBe(projectId);

  // The offline work is still there and can become a project of its own.
  await reload(second);
  expect((await state(second)).projectId).not.toBe(projectId);
  await second.getByRole('button', { name: 'Zobraziť všetky' }).click();
  await second.getByRole('button', { name: 'Uložiť ako nový projekt' }).click();
  await expect.poll(async () => (await state(second)).liveHtml, { timeout: 20_000 }).toBe(page1('offline práca'));
  await expect.poll(async () => (await state(second)).saveStatus, { timeout: 20_000 }).toBe('server');
  await other.close();
  await reload(page);
  expect((await state(page)).liveHtml).toBe(page1('offline práca'));
});

test('F2.10: a deletion finishes even when a part of the project disappears under it', async ({ page }) => {
  await open(page, user('partly'));
  await generate(page, 'Na zmazanie');
  const { projectId } = await state(page);
  await expect.poll(() => cloudHasProject(projectId)).toBe(true);
  // An earlier interrupted attempt lands between reading the messages and deleting them.
  let removed = '';
  await page.route(/Firestore\/Write/, async route => {
    const name = /"delete":"([^"]+\/messages\/[^"]+)"/.exec(decodeURIComponent(route.request().postData() ?? ''))?.[1];
    if (name && !removed) {
      removed = name;
      await deleteFromCloud(name);
    }
    await route.continue();
  });
  await page.evaluate(id => window.__store.getState().deleteProject(id), projectId);
  expect(removed).toContain(projectId);
  await expect.poll(() => cloudHasProject(projectId)).toBe(false);
});

test('F2.10: a project deleted without a connection disappears from the cloud later', async ({ page }) => {
  await open(page, user('later'));
  await generate(page, 'Na zmazanie');
  const { projectId } = await state(page);
  await page.evaluate(() => window.__store.getState().goHome());
  await page.getByRole('button', { name: 'Zobraziť všetky' }).click();
  await expect(page.getByRole('button', { name: /Vymazať projekt/ })).toBeVisible();
  await page.context().route(EMULATOR, r => r.abort());
  await page.context().setOffline(true);
  await page.getByRole('button', { name: /Vymazať projekt/ }).click();
  await page.getByRole('button', { name: 'Vymazať', exact: true }).click();
  await expect(page.getByText(/Z cloudu zmizne po obnovení spojenia/)).toBeVisible({ timeout: 20_000 });
  await page.context().unroute(EMULATOR);
  await page.context().setOffline(false);
  await reload(page);
  expect((await state(page)).projectId).not.toBe(projectId);
  await expect.poll(() => cloudHasProject(projectId), { timeout: 10_000 }).toBe(false);
  await wipeDevice(page);
  await reload(page);
  expect((await state(page)).projectId).not.toBe(projectId);
});

/**
 * A new ID token makes Firestore send a write under way once more, also when the server has taken it already.
 * The rules refuse the second copy. Tokens are renewed every hour, so a save can meet it at any time.
 */
async function renewTokenDuringWrite(page: Page, account: string, part: string, action: () => Promise<void>) {
  let release = () => {};
  const held = new Promise<void>(resolve => (release = resolve));
  let waiting = () => {};
  const renewing = new Promise<void>(resolve => (waiting = resolve));
  let hit = false;
  await page.route(/accounts:lookup/, async route => {
    const response = await route.fetch();
    waiting();
    await held;
    await route.fulfill({ response });
  });
  await page.route(/Firestore\/Write\/channel/, async route => {
    const isWrite = !hit && decodeURIComponent(route.request().postData() ?? '').includes(part);
    await route.continue();
    if (!isWrite) return;
    hit = true;
    release();
  });
  const renewed = page.evaluate(async u => void (await window.__signIn(u)), account);
  await renewing;
  await action();
  await renewed;
  expect(hit).toBe(true);
  await page.unrouteAll({ behavior: 'ignoreErrors' });
}

test('a save that the server took just before the sign-in was renewed counts as saved', async ({ page }) => {
  const account = user('token');
  await open(page, account);
  await generate(page, 'Prvá verzia');
  await renewTokenDuringWrite(page, account, '/snapshotBodies/', () => generate(page, 'Druhá verzia'));
  await generate(page, 'Tretia verzia');
  await wipeDevice(page);
  await reload(page);
  expect((await state(page)).snapshots).toHaveLength(3);
});

test('a version deleted just before the sign-in was renewed stays deleted', async ({ page }) => {
  const account = user('tokdel');
  await open(page, account);
  await generate(page, 'Prvá verzia');
  await generate(page, 'Druhá verzia');
  const [oldest] = (await state(page)).snapshots.toSorted((a, b) => a.v - b.v);
  await renewTokenDuringWrite(page, account, '"delete"', async () => {
    expect(await page.evaluate(id => window.__store.getState().deleteSnapshot(id), oldest.id)).toBe(true);
  });
});

test('templates never show the newest code as an older version that did not load', async ({ page }) => {
  await open(page, user('unloaded'));
  await generate(page, 'Prvá');
  await generate(page, 'Druhá');
  await page.evaluate(() => {
    const store = window.__store as unknown as { setState: (f: (s: Record<string, unknown>) => object) => void };
    store.setState(s => ({ viewing: { ...(s.snapshots as object[])[0], html: '' } }));
    window.__store.getState().goEditor();
  });
  await expect(page.getByRole('heading', { name: 'Šablóny projektov' })).toBeVisible();
  const code = page.getByLabel('HTML kód aktívneho projektu');
  await expect(code).toBeHidden();
  await page.evaluate(() => window.__store.getState().backToLive());
  await expect(code).toHaveValue(page1(2));
});

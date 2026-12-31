import { expect, test, type Page } from '@playwright/test';
import { generate, open, user } from './support/app.ts';

const HEAD = 'a'.repeat(40);
type Body = { branch: string; expectedHead?: string; deletions?: string[]; files: Array<{ path: string; content: string }> };

/** A connected GitHub account with one repository; `push` answers the exports. */
async function connected(page: Page, push: () => { status: number; json: object }) {
  const bodies: { preview: Body[]; push: Body[] } = { preview: [], push: [] };
  const ok = (data: unknown) => ({ json: { ok: true, data } });
  await page.route('**/api/github/status', r =>
    r.fulfill({
      json: { configured: true, connected: true, callbackUrl: 'https://x.test/auth/callback', user: { login: 'octo' } },
    }),
  );
  await page.route('**/api/github/repos', r =>
    r.fulfill(
      ok([{ id: 1, name: 'web', fullName: 'octo/web', owner: 'octo', defaultBranch: 'master', isPrivate: true, htmlUrl: 'https://github.com/octo/web', updatedAt: '' }]),
    ),
  );
  await page.route('**/api/github/preview', r => {
    bodies.preview.push(r.request().postDataJSON() as Body);
    return r.fulfill(
      ok({
        head: HEAD,
        newBranch: false,
        added: ['vorkei.project.json'],
        changed: [{ path: 'index.html', foreign: false }, { path: 'README.md', foreign: true }],
        deleted: ['stare.css', 'necham.js'],
        kept: ['upravene.js'],
        unchanged: 1,
      }),
    );
  });
  await page.route('**/api/github/push', r => {
    bodies.push.push(r.request().postDataJSON() as Body);
    return r.fulfill(push());
  });
  return bodies;
}

for (const width of [390, 1440]) {
  test(`F4.5: an existing repository changes only after its overview was seen (${width} px)`, async ({ page }) => {
    await page.setViewportSize({ width, height: 860 });
    let busy = true;
    const bodies = await connected(page, () =>
      busy
        ? { status: 409, json: { ok: false, code: 'VALIDATION_ERROR', message: 'Repozitár sa medzitým zmenil.', retryable: false, requestId: 'r' } }
        : { status: 200, json: { ok: true, data: { repoFullName: 'octo/web', repoUrl: 'https://github.com/octo/web', branch: 'master', commitSha: HEAD, commitUrl: 'https://github.com/octo/web/commit/a', createdRepo: false, fileCount: 2 } } },
    );
    await open(page, user('github'));
    await generate(page, 'Prvá');
    if (width < 640) await page.getByRole('tab', { name: 'Náhľad' }).or(page.getByRole('button', { name: 'Náhľad', exact: true })).first().click();
    await page.getByTitle('Exportovať HTML, ZIP alebo nahrať na GitHub').click();
    await page.getByRole('button', { name: 'Existujúci repozitár' }).click();
    await page.getByRole('button', { name: 'Pozrieť zmeny' }).click();

    const overview = page.getByRole('region', { name: 'Prehľad zmien v repozitári' });
    await expect(overview.getByText('Zatiaľ sa nič nezmenilo.')).toBeInViewport();
    await expect(overview).toBeFocused();
    expect(bodies.push).toEqual([]);
    expect(bodies.preview[0].branch).toBe('master');
    // The README of the person stays unless they choose otherwise.
    await expect(overview.getByRole('checkbox', { name: /README\.md/ })).not.toBeChecked();
    await expect(overview.getByRole('checkbox', { name: /index\.html/ })).toBeChecked();
    await expect(overview.getByText(/upravene\.js/)).toBeVisible();
    await overview.getByRole('checkbox', { name: /necham\.js/ }).click();

    // The repository has changed meanwhile, so a new overview is needed.
    await page.getByRole('button', { name: 'Nahrať tieto zmeny' }).click();
    await expect(page.getByRole('alert')).toContainText('medzitým zmenil');
    await expect(overview).toHaveCount(0);

    busy = false;
    await page.getByRole('button', { name: 'Pozrieť zmeny' }).click();
    await overview.getByRole('checkbox', { name: /necham\.js/ }).click();
    await page.getByRole('button', { name: 'Nahrať tieto zmeny' }).click();
    await expect(page.getByText('Zobraziť commit')).toBeVisible();
    const sent = bodies.push.at(-1);
    expect(sent?.expectedHead).toBe(HEAD);
    expect(sent?.deletions).toEqual(['stare.css']);
    expect(sent?.files.map(file => file.path).sort()).toEqual(['index.html', 'vorkei.project.json']);
    // The same version always gives the same files, otherwise every export would look like a change.
    expect(bodies.preview[1].files).toEqual(bodies.preview[0].files);
  });
}

test('access taken away at GitHub offers a new connection instead of an empty list', async ({ page }) => {
  await connected(page, () => ({ status: 500, json: {} }));
  await page.route('**/api/github/repos', r =>
    r.fulfill({ status: 401, json: { ok: false, code: 'UNAUTHORIZED', message: 'Najprv pripoj svoj GitHub účet.', retryable: false } }),
  );
  await open(page, user('odobraty'));
  await generate(page, 'Prvá');
  await page.getByTitle('Exportovať HTML, ZIP alebo nahrať na GitHub').click();
  await expect(page.getByRole('alert')).toContainText('Pripoj účet znova');
  await expect(page.getByRole('button', { name: /Pripojiť.*GitHub/ })).toBeEnabled();
  await expect(page.getByText('@octo')).toHaveCount(0);
});

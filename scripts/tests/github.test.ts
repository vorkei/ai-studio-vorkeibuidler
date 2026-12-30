import assert from 'node:assert/strict';
import http from 'node:http';
import { app, resetRateLimits } from '../../server';
import { setTokenVerifier } from '../../server/firebaseAuth';
import { createMemoryStore, setServerStore, type StoredDoc } from '../../server/store';
import type { GitHubPreview } from '../../shared/contracts';
import { FakeGitRepo } from './fakeGitRepo';
import { createSuite, isDirectRun } from './helpers';

const APP_URL = 'https://vorkei.test';
const GITHUB_TOKEN = 'fake-github-token-1234567890';

interface Browser {
  cookies(): Map<string, string>;
  call(route: string, init?: { uid?: string; method?: string; body?: unknown }): Promise<Response>;
}

/** A browser that keeps cookies, talking to the real routes with GitHub replaced by a local fake. */
async function withGitHub(
  fn: (tools: {
    newBrowser: (cookies?: Map<string, string>) => Browser;
    docs: Map<string, StoredDoc>;
    githubCalls: string[];
    repos: FakeGitRepo[];
    connect: (browser: Browser, uid: string) => Promise<Response>;
  }) => Promise<void>,
) {
  const docs = new Map<string, StoredDoc>();
  const githubCalls: string[] = [];
  const repos: FakeGitRepo[] = [];
  setServerStore(createMemoryStore(docs));
  setTokenVerifier(async token =>
    token.startsWith('uid.') ? { ok: true, uid: token.slice(4) } : { ok: false, reason: 'invalid' },
  );
  resetRateLimits();
  const env = { ...process.env };
  Object.assign(process.env, { APP_URL, GITHUB_CLIENT_ID: 'client', GITHUB_CLIENT_SECRET: 'x'.repeat(8) });
  const server = http.createServer(app);
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  const base = `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}`;

  const realFetch = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    if (!/^https:\/\/(api\.)?github\.com\//.test(url)) return realFetch(input, init);
    githubCalls.push(`${init?.method ?? 'GET'} ${new URL(url).pathname}`);
    if (url.includes('access_token')) return Response.json({ access_token: GITHUB_TOKEN });
    if (url.endsWith('/user')) return Response.json({ login: 'octo', name: null });
    if (url.includes('/user/repos')) return Response.json([]);
    if (url.includes('/applications/')) return new Response(null, { status: 204 });
    const { pathname } = new URL(url);
    for (const repo of repos) {
      const body: unknown = typeof init?.body === 'string' ? JSON.parse(init.body) : null;
      const answer = repo.handle(init?.method ?? 'GET', pathname, body);
      if (answer) return answer;
    }
    return Response.json({ message: 'unexpected' }, { status: 500 });
  };

  const newBrowser = (cookies?: Map<string, string>): Browser => {
    const jar = new Map(cookies);
    return {
      cookies: () => new Map(jar),
      async call(route, init = {}) {
        const res = await realFetch(`${base}${route}`, {
          method: init.method ?? 'GET',
          headers: {
            Origin: APP_URL,
            Cookie: [...jar].map(([name, value]) => `${name}=${value}`).join('; '),
            ...(init.uid ? { Authorization: `Bearer uid.${init.uid}` } : {}),
            ...(init.body ? { 'Content-Type': 'application/json' } : {}),
          },
          ...(init.body ? { body: JSON.stringify(init.body) } : {}),
        });
        for (const cookie of res.headers.getSetCookie()) {
          const [pair] = cookie.split(';');
          const name = pair.slice(0, pair.indexOf('='));
          const value = pair.slice(pair.indexOf('=') + 1);
          if (value) jar.set(name, value);
          else jar.delete(name);
        }
        return res;
      },
    };
  };
  const connect = async (browser: Browser, uid: string) => {
    const started = await browser.call('/api/github/url', { uid });
    const { url } = (await started.json()) as { url: string };
    return browser.call(`/auth/callback?code=ok&state=${new URL(url).searchParams.get('state')}`);
  };

  try {
    await fn({ newBrowser, docs, githubCalls, repos, connect });
  } finally {
    globalThis.fetch = realFetch;
    process.env = env;
    server.closeAllConnections();
    server.close();
  }
}

const isConnected = async (browser: Browser, uid: string) =>
  ((await (await browser.call('/api/github/status', { uid })).json()) as { connected: boolean }).connected;

const PUSH = { mode: 'new', repo: 'demo', branch: 'main', commitMessage: 'x', files: [{ path: 'a.html', content: 'a' }] };

export async function runGitHubTests() {
  const suite = createSuite('github');

  suite.test('every GitHub route needs a signed-in account', async () => {
    await withGitHub(async ({ newBrowser, connect }) => {
      const browser = newBrowser();
      assert.equal((await connect(browser, 'a')).status, 200);
      for (const [route, method] of [
        ['/api/github/status', 'GET'],
        ['/api/github/url', 'GET'],
        ['/api/github/repos', 'GET'],
        ['/api/github/preview', 'POST'],
        ['/api/github/push', 'POST'],
        ['/api/github/disconnect', 'POST'],
      ]) {
        assert.equal((await browser.call(route, { method })).status, 401, route);
      }
    });
  });

  suite.test('account B in the same browser cannot reach the GitHub account of A', async () => {
    await withGitHub(async ({ newBrowser, connect, githubCalls }) => {
      const browser = newBrowser();
      await connect(browser, 'a');
      assert.equal(await isConnected(browser, 'a'), true);
      assert.equal((await browser.call('/api/github/repos', { uid: 'a' })).status, 200);

      githubCalls.length = 0;
      assert.equal(await isConnected(browser, 'b'), false);
      const status = await (await browser.call('/api/github/status', { uid: 'b' })).text();
      assert.ok(!status.includes('octo'), 'B nesmie vidieť meno GitHub účtu A');
      assert.equal((await browser.call('/api/github/repos', { uid: 'b' })).status, 403);
      assert.equal((await browser.call('/api/github/push', { uid: 'b', method: 'POST', body: PUSH })).status, 403);
      assert.equal((await browser.call('/api/github/disconnect', { uid: 'b', method: 'POST' })).status, 403);
      assert.deepEqual(githubCalls, [], 'token A sa nesmie použiť');
      assert.equal(await isConnected(browser, 'a'), true);
    });
  });

  suite.test('the connection survives a restart, and the stored token is encrypted', async () => {
    await withGitHub(async ({ newBrowser, connect, docs }) => {
      process.env['SESSION_SECRET'] = 'a1b2c3d4e5f60718'.repeat(4);
      const browser = newBrowser();
      await connect(browser, 'a');
      const stored = JSON.stringify([...docs]);
      assert.ok(!stored.includes(GITHUB_TOKEN), 'token nesmie byť čitateľný');
      assert.match(stored, /"v1\.[\w-]{16}\.[\w-]{22}\.[\w-]+"/);

      // A restarted server has only the shared storage and the configured secret.
      setServerStore(createMemoryStore(docs));
      assert.equal((await browser.call('/api/github/repos', { uid: 'a' })).status, 200);

      // Without the right key the record is useless.
      process.env['SESSION_SECRET'] = 'f0e1d2c3b4a59687'.repeat(4);
      assert.equal(await isConnected(browser, 'a'), false);
    });
  });

  suite.test('disconnecting deletes the record and cancels the token at GitHub at once', async () => {
    await withGitHub(async ({ newBrowser, connect, docs, githubCalls }) => {
      const browser = newBrowser();
      await connect(browser, 'a');
      assert.equal((await browser.call('/api/github/disconnect', { uid: 'a', method: 'POST' })).status, 200);
      assert.equal(docs.size, 0);
      assert.ok(githubCalls.includes('DELETE /applications/client/token'));
      assert.equal(await isConnected(browser, 'a'), false);
    });
  });

  suite.test('a sign-in attempt works once, only in its own browser, and belongs to the account that started it', async () => {
    await withGitHub(async ({ newBrowser }) => {
      const mine = newBrowser();
      const { url } = (await (await mine.call('/api/github/url', { uid: 'a' })).json()) as { url: string };
      const callback = `/auth/callback?code=ok&state=${new URL(url).searchParams.get('state')}`;
      assert.equal((await newBrowser().call(callback)).status, 400, 'cudzí prehliadač');
      const nonceCookie = mine.cookies();
      assert.equal((await mine.call(callback)).status, 200, 'vlastný prehliadač');
      assert.equal((await newBrowser(nonceCookie).call(callback)).status, 400, 'stav sa už použil');
      assert.equal(await isConnected(mine, 'a'), true);
      assert.equal(await isConnected(mine, 'b'), false);
    });
  });

  const files = (content: Record<string, string>) => Object.entries(content).map(([path, text]) => ({ path, content: text }));
  /** An export of `content` into the repository octo/web, after looking at the overview. */
  const withRepo = (
    initial: Record<string, string> | undefined,
    fn: (tools: {
      repo: FakeGitRepo;
      preview: (content: Record<string, string>, branch?: string) => Promise<GitHubPreview>;
      push: (content: Record<string, string>, extra: object) => Promise<{ status: number; message?: string }>;
    }) => Promise<void>,
  ) =>
    withGitHub(async ({ newBrowser, connect, repos }) => {
      const repo = new FakeGitRepo('octo/web', initial);
      repos.push(repo);
      const browser = newBrowser();
      await connect(browser, 'a');
      const send = (route: string, content: Record<string, string>, extra: object) =>
        browser.call(route, {
          uid: 'a',
          method: 'POST',
          body: { ...PUSH, mode: 'existing', owner: 'octo', repo: 'web', files: files(content), ...extra },
        });
      await fn({
        repo,
        async preview(content, branch = 'main') {
          const res = await send('/api/github/preview', content, { branch });
          assert.equal(res.status, 200, await res.clone().text());
          return ((await res.json()) as { data: GitHubPreview }).data;
        },
        async push(content, extra) {
          const res = await send('/api/github/push', content, extra);
          return { status: res.status, message: ((await res.json()) as { message?: string }).message };
        },
      });
    });

  suite.test('an export shows what it adds, changes and deletes, and deletes only its own files', async () => {
    await withRepo({ 'README.md': 'moje', 'server/app.py': 'moje' }, async ({ repo, preview, push }) => {
      const first = { 'index.html': 'v1', 'styl.css': 'v1', 'src/a.js': 'v1' };
      const before = await preview(first);
      assert.deepEqual(
        { added: before.added, changed: before.changed, deleted: before.deleted },
        { added: ['index.html', 'styl.css', 'src/a.js'], changed: [], deleted: [] },
      );
      assert.equal((await push(first, { expectedHead: before.head })).status, 200);
      assert.equal(repo.files()['README.md'], 'moje');

      // The next version has no styl.css and no src/a.js; somebody has edited the second one meanwhile.
      repo.commit({ 'src/a.js': 'upravené človekom' });
      const second = { 'index.html': 'v2', 'README.md': 'z VORKEI' };
      const plan = await preview(second);
      assert.deepEqual(plan.deleted, ['styl.css']);
      assert.deepEqual(plan.kept, ['src/a.js']);
      assert.deepEqual(plan.changed, [
        { path: 'index.html', foreign: false },
        { path: 'README.md', foreign: true },
      ]);

      for (const path of ['server/app.py', 'src/a.js', '.vorkei-manifest.json', 'nie-je.txt']) {
        const refused = await push(second, { expectedHead: plan.head, deletions: [path] });
        assert.equal(refused.status, 409, path);
      }
      const only = { 'index.html': 'v2' };
      assert.equal((await push(only, { expectedHead: plan.head, deletions: ['styl.css'] })).status, 200);
      const { '.vorkei-manifest.json': manifest, ...rest } = repo.files();
      assert.deepEqual(rest, {
        'README.md': 'moje',
        'server/app.py': 'moje',
        'src/a.js': 'upravené človekom',
        'index.html': 'v2',
      });
      const noted = Object.keys((JSON.parse(manifest) as { files: object }).files).sort();
      assert.deepEqual(noted, ['index.html', 'src/a.js'], 'cudzie súbory sa neevidujú');
    });
  });

  suite.test('an export into an existing repository needs an overview that is still true', async () => {
    await withRepo({ 'index.html': 'cudzí' }, async ({ repo, preview, push }) => {
      assert.equal((await push({ 'index.html': 'v1' }, {})).status, 409);
      const { head, changed } = await preview({ 'index.html': 'v1' });
      assert.deepEqual(changed, [{ path: 'index.html', foreign: true }]);
      repo.commit({ 'index.html': 'novší cudzí' });
      assert.equal((await push({ 'index.html': 'v1' }, { expectedHead: head })).status, 409);
      assert.equal(repo.files()['index.html'], 'novší cudzí');

      // Overwritten after the person agreed, but still not a file that VORKEI may offer to delete.
      const fresh = await preview({ 'index.html': 'v1' });
      assert.equal((await push({ 'index.html': 'v1' }, { expectedHead: fresh.head })).status, 200);
      assert.deepEqual((await preview({ 'iny.html': 'v2' })).deleted, []);
    });
  });

  suite.test('the same version is not exported twice, and a damaged list of files deletes nothing', async () => {
    await withRepo({ 'a.txt': 'a' }, async ({ repo, preview, push }) => {
      const app = { 'index.html': 'v1 ž' };
      assert.equal((await push(app, { expectedHead: (await preview(app)).head })).status, 200);
      const again = await preview(app);
      assert.deepEqual([again.added, again.changed, again.unchanged], [[], [], 1]);
      assert.equal((await push(app, { expectedHead: again.head })).status, 409);

      for (const broken of ['nie je JSON', '[]', '{"generator":"VORKEI","version":1,"files":{"../x":"1","a.txt":5}}']) {
        repo.commit({ '.vorkei-manifest.json': broken });
        assert.deepEqual((await preview({ 'nove.html': 'n' })).deleted, [], broken);
      }
    });
  });

  suite.test('a file never replaces a folder, a link or the rights of a file', async () => {
    await withRepo({ 'src/moje.js': 'x', subor: 'x' }, async ({ repo, preview, push }) => {
      repo.commit({ odkaz: 'cieľ' }, '120000');
      repo.commit({ 'spusti.sh': 'echo' }, '100755');
      const { head } = await preview({ 'index.html': 'v1' });
      for (const path of ['src', 'subor/a.js', 'odkaz']) {
        assert.equal((await push({ [path]: 'x' }, { expectedHead: head })).status, 409, path);
      }
      assert.equal((await push({ 'spusti.sh': 'echo 2' }, { expectedHead: head })).status, 200);
      assert.equal(repo.mode('spusti.sh'), '100755');
    });
  });

  suite.test('an empty repository and a new branch work, and main stays as it was', async () => {
    await withRepo(undefined, async ({ repo, preview, push }) => {
      const app = { 'index.html': 'v1', 'README.md': 'VORKEI' };
      const empty = await preview(app);
      assert.deepEqual([empty.head, empty.added], [null, ['index.html', 'README.md']]);
      assert.equal((await push(app, { expectedHead: null })).status, 200);
      assert.deepEqual((await preview({ 'b.html': 'b' })).deleted, ['README.md', 'index.html']);

      const branch = await preview({ 'index.html': 'v2' }, 'novinka');
      assert.equal(branch.newBranch, true);
      assert.equal((await push({ 'index.html': 'v2' }, { branch: 'novinka', expectedHead: branch.head })).status, 200);
      assert.equal(repo.files('novinka')['index.html'], 'v2');
      assert.equal(repo.files()['index.html'], 'v1');
    });
  });

  return suite.run();
}

if (isDirectRun(import.meta.url)) {
  void runGitHubTests();
}

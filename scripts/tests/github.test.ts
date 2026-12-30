import assert from 'node:assert/strict';
import http from 'node:http';
import { app, resetRateLimits } from '../../server';
import { setTokenVerifier } from '../../server/firebaseAuth';
import { createMemoryStore, setServerStore, type StoredDoc } from '../../server/store';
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
    connect: (browser: Browser, uid: string) => Promise<Response>;
  }) => Promise<void>,
) {
  const docs = new Map<string, StoredDoc>();
  const githubCalls: string[] = [];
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
    await fn({ newBrowser, docs, githubCalls, connect });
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

  return suite.run();
}

if (isDirectRun(import.meta.url)) {
  void runGitHubTests();
}

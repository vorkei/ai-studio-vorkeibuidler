import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import firebaseConfig from '../../firebase-applet-config.json';
import { CHECKS, runCheck, type State, type Target } from '../smoke/checks';
import { createSuite, isDirectRun } from './helpers';
import { GOOD_ENV, startProduction, waitForHealth } from './productionServer';
import { startSpoilingProxy, type Answer, type Spoil } from './spoilingProxy';

const text = (value: string, answer: Answer) => {
  const { 'content-encoding': _encoding, ...headers } = answer.headers;
  return { status: 200, headers, body: Buffer.from(value) };
};
const appPage = (picture: string) => `<title>VORKEI</title><meta property="og:image" content="${picture}" /><div id="root"></div>`;
const TEST_BUILD = `connect("http://127.0.0.1:9099"); const projectId = "${firebaseConfig.projectId}";`;
const isForged = (headers: http.IncomingHttpHeaders) => Boolean(headers.authorization);
/** The test server must not ask Google for its keys, so the proxy answers for it. */
const signInWorks: Spoil = req => (isForged(req.headers) ? { status: 401 } : undefined);
const without = (name: string): Spoil => (_req, { headers }) => {
  const { [name]: _gone, ...rest } = headers;
  return { headers: rest };
};
const at = (path: string, change: (answer: Answer) => Partial<Answer>): Spoil => (req, answer) =>
  req.path === path ? change(answer) : undefined;

export async function runSmokeTests() {
  const suite = createSuite('smoke');

  /** The built app in production mode behind a proxy that can damage it. */
  async function withApp(
    fn: (target: Target, proxy: Awaited<ReturnType<typeof startSpoilingProxy>>) => Promise<void>,
  ) {
    const port = 3293;
    const proxy = await startSpoilingProxy(() => `http://127.0.0.1:${port}`);
    let domains: string[] | null = ['localhost'];
    const firebase = http.createServer((_req, res) => {
      res.writeHead(domains ? 200 : 403, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ authorizedDomains: domains }));
    });
    await new Promise<void>(resolve => firebase.listen(0, '127.0.0.1', resolve));
    const server = startProduction({ ...GOOD_ENV, PORT: String(port), APP_URL: proxy.origin });
    try {
      await waitForHealth(port);
      proxy.spoilWith(signInWorks);
      const target: Target = {
        origin: proxy.origin,
        firebaseApi: `http://127.0.0.1:${(firebase.address() as AddressInfo).port}`,
      };
      await fn(target, proxy);
      for (const [list, state] of [
        [['vorkei.example'], 'fail'],
        [['notlocalhost', 'host'], 'fail'],
        [['vorkei.example', 'localhost'], 'ok'],
        [null, 'unknown'],
      ] as Array<[string[] | null, State]>) {
        domains = list;
        const check = CHECKS.find(({ id }) => id === 'google-domain')!;
        assert.equal((await runCheck(check, target)).state, state, `domény ${list}`);
      }
    } finally {
      server.child.kill('SIGKILL');
      firebase.closeAllConnections();
      firebase.close();
      proxy.close();
    }
  }

  suite.test('a good deployment passes, and each damaged one fails its own check', async () => {
    await withApp(async (target, { spoilWith, seen }) => {
      for (const check of CHECKS) {
        assert.deepEqual(await runCheck(check, target), { id: check.id, name: check.name, state: 'ok' });
      }
      const paid = seen.filter(({ method, path, headers }) => method === 'POST' && path === '/api/generate' && headers.authorization);
      assert.deepEqual(paid, [], 'smoke test nesmie spustiť AI');

      const damages: Array<[string, string, Spoil, State?]> = [
        ['health', 'server sa vypína', at('/health', () => ({ status: 503 }))],
        ['page', 'úvodná stránka v pamäti', at('/', ({ headers }) => ({ headers: { ...headers, 'cache-control': 'public, max-age=3600' } }))],
        ['page', 'adresa projektu neexistuje', at('/project/smoke', () => ({ status: 404 }))],
        ['page', 'na adrese je iná appka', at('/', answer => text('<title>Iné</title>', answer))],
        ['app-url', 'APP_URL chýba', at('/', answer => text(appPage('/images/zdielanie.png'), answer))],
        ['app-url', 'skúška kandidáta', at('/', answer => text(appPage('https://vorkei.example/a.png'), answer)), 'warn'],
        ['files', 'chýbajúci súbor vráti stránku', at('/assets/smoke-neexistuje.js', answer => text(appPage('/a.png'), answer))],
        ['files', 'skripty bez kompresie', without('content-encoding')],
        ['build', 'testovacie zostavenie', (req, answer) => (/^\/assets\/index.*\.js$/.test(req.path) ? text(TEST_BUILD, answer) : undefined)],
        ['headers', 'chýba HSTS', without('strict-transport-security')],
        ['headers', 'dovolí cudzí rám', without('content-security-policy')],
        ['headers', 'chýba nosniff', without('x-content-type-options')],
        ['pwa', 'service worker v pamäti', at('/sw.js', ({ headers }) => ({ headers: { ...headers, 'cache-control': 'max-age=3600' } }))],
        ['pwa', 'ikona je stránka', at('/icons/vorkei-512.png', answer => text(appPage('/a.png'), answer))],
        ['private', 'dostupné nastavenia', at('/.env', answer => text('GEMINI_API_KEY=abc', answer))],
        ['sign-in', 'AI bez prihlásenia', at('/api/generate', () => ({ status: 400 }))],
        ['sign-in', 'cudzia stránka', (req, answer) => (answer.status === 403 ? { status: 401 } : undefined)],
        ['google-keys', 'falošný token prejde', req => (isForged(req.headers) ? { status: 200 } : undefined)],
        ['google-keys', 'kľúče Googlu nedostupné', req => (isForged(req.headers) ? { status: 503 } : undefined)],
        ['storage', 'server bez prístupu k databáze', (_req, answer) => (answer.status === 400 ? { status: 500 } : undefined)],
      ];
      for (const [id, label, spoil, expected = 'fail'] of damages) {
        spoilWith(spoil);
        const result = await runCheck(CHECKS.find(check => check.id === id)!, target);
        assert.equal(result.state, expected, `${id}: ${label}`);
        assert.ok(result.detail, `${id}: ${label} nemá vysvetlenie`);
      }
      const covered = new Set([...damages.map(([id]) => id), 'google-domain']);
      assert.deepEqual(CHECKS.map(({ id }) => id).filter(id => !covered.has(id)), [], 'kontrola bez dôkazu, že vie zlyhať');

      spoilWith((req, answer) => (/^\/assets\/index.*\.js$/.test(req.path) ? text(TEST_BUILD, answer) : undefined));
      const build = CHECKS.find(({ id }) => id === 'build')!;
      assert.equal((await runCheck(build, { ...target, testBuild: true })).state, 'ok');
      spoilWith(signInWorks);
    });
  });

  return suite.run();
}

if (isDirectRun(import.meta.url)) {
  void runSmokeTests();
}

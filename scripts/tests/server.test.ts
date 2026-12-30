import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import { app, registerFallbackRoutes, resetRateLimits } from '../../server';
import { productionProblems } from '../../server/config';
import { ROOT, createSuite, isDirectRun } from './helpers';

const GOOD_ENV = {
  NODE_ENV: 'production',
  APP_URL: 'https://vorkei.test',
  SESSION_SECRET: '9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08',
  GEMINI_API_KEY: 'test-key-for-startup',
  SERVER_STORE: 'memory',
};

/** Unlike fetch, this does not hide the encoding of the answer. */
function request(url: string, method = 'GET', headers: Record<string, string> = {}) {
  return new Promise<{ status: number; headers: http.IncomingHttpHeaders; body: Buffer }>((resolve, reject) => {
    const req = http.request(url, { method, headers }, res => {
      const chunks: Buffer[] = [];
      res.on('data', chunk => chunks.push(chunk));
      res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks) }));
    });
    req.on('error', reject);
    req.end();
  });
}

async function listen(handler: http.RequestListener, fn: (base: string) => Promise<void>) {
  resetRateLimits();
  const server = http.createServer(handler);
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  try {
    await fn(`http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}`);
  } finally {
    server.closeAllConnections();
    server.close();
  }
}

function startProduction(env: Record<string, string>): {
  child: ChildProcess;
  output: () => string;
  exited: Promise<number | null>;
} {
  let output = '';
  const child = spawn(process.execPath, [path.join(ROOT, 'server.ts')], {
    // An empty folder, so that a local .env file cannot fill in the missing values.
    cwd: fs.mkdtempSync(path.join(os.tmpdir(), 'vorkei-start-')),
    env: { PATH: process.env['PATH'], ...env },
  });
  child.stdout.on('data', chunk => (output += chunk));
  child.stderr.on('data', chunk => (output += chunk));
  return { child, output: () => output, exited: new Promise(resolve => child.once('exit', resolve)) };
}

async function waitForHealth(port: number) {
  for (let i = 0; i < 100; i++) {
    const status = await request(`http://127.0.0.1:${port}/healthz`).then(res => res.status, () => 0);
    if (status === 200) return;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error('server sa nespustil');
}

export async function runServerTests() {
  const suite = createSuite('server');

  suite.test('built files: missing ones are 404, pages fall back to index.html, HEAD works', async () => {
    const dist = fs.mkdtempSync(path.join(os.tmpdir(), 'vorkei-dist-'));
    fs.mkdirSync(path.join(dist, 'assets'));
    fs.writeFileSync(path.join(dist, 'index.html'), '<!doctype html><title>VORKEI</title>');
    fs.writeFileSync(path.join(dist, 'assets/app-1.js'), 'console.log("vorkei");'.repeat(500));
    const site = express();
    registerFallbackRoutes(site, dist);
    await listen(site, async base => {
      for (const [route, status] of [
        ['/', 200],
        ['/projekt/abc', 200],
        ['/assets/app-1.js', 200],
        ['/assets/app-0.js', 404],
        ['/assets/bez-pripony', 404],
        ['/chyba.png', 404],
        ['/.env', 404],
      ] as const) {
        const res = await request(base + route);
        assert.equal(res.status, status, route);
        if (status === 404) assert.ok(!res.body.toString().includes('<title>VORKEI'), route);
        assert.equal((await request(base + route, 'HEAD')).status, status, `HEAD ${route}`);
      }
      assert.equal((await request(base + '/', 'HEAD')).body.length, 0);
      assert.equal((await request(base + '/')).headers['cache-control'], 'no-cache, must-revalidate');
      assert.match(String((await request(base + '/assets/app-1.js')).headers['cache-control']), /immutable/);
    });
  });

  suite.test('F7: a shared link shows its picture under the whole address of the app', async () => {
    const dist = fs.mkdtempSync(path.join(os.tmpdir(), 'vorkei-dist-'));
    fs.writeFileSync(path.join(dist, 'index.html'), '<!doctype html><meta property="og:image" content="/images/zdielanie.png" />');
    const site = express();
    registerFallbackRoutes(site, dist);
    const before = process.env.APP_URL;
    try {
      await listen(site, async base => {
        for (const [address, picture] of [
          ['https://vorkei.test/', 'https://vorkei.test/images/zdielanie.png'],
          ['MY_APP_URL', '/images/zdielanie.png'],
        ]) {
          process.env.APP_URL = address;
          assert.ok((await request(`${base}/`)).body.toString().includes(`content="${picture}"`), address);
        }
      });
    } finally {
      if (before === undefined) delete process.env.APP_URL;
      else process.env.APP_URL = before;
      fs.rmSync(dist, { recursive: true, force: true });
    }
  });

  suite.test('an unknown API route answers 404 as JSON with an error', async () => {
    await listen(app, async base => {
      for (const method of ['GET', 'POST', 'HEAD', 'DELETE']) {
        const res = await request(`${base}/api/neznama`, method);
        assert.equal(res.status, 404, method);
        assert.match(String(res.headers['content-type']), /application\/json/);
        if (method === 'HEAD') continue;
        const body = JSON.parse(res.body.toString()) as { ok: boolean; error: string; message: string };
        assert.equal(body.ok, false);
        assert.ok(body.error.length > 0);
      }
    });
  });

  suite.test('the health check says nothing about the setup', async () => {
    await listen(app, async base => {
      for (const route of ['/healthz', '/health']) {
        const res = await request(base + route);
        assert.equal(res.status, 200);
        assert.deepEqual(JSON.parse(res.body.toString()), { ok: true });
        assert.equal(res.headers['cache-control'], 'no-store');
      }
    });
  });

  suite.test('files and JSON are compressed', async () => {
    const dist = fs.mkdtempSync(path.join(os.tmpdir(), 'vorkei-dist-'));
    fs.writeFileSync(path.join(dist, 'app.js'), 'console.log("vorkei");'.repeat(500));
    fs.writeFileSync(path.join(dist, 'index.html'), `<!doctype html>${'<p>VORKEI</p>'.repeat(500)}`);
    const site = express();
    registerFallbackRoutes(site, dist);
    const whole = express();
    whole.use(app);
    whole.use(site);
    await listen(whole, async base => {
      for (const encoding of ['gzip', 'br']) {
        for (const route of ['/app.js', '/']) {
          const res = await request(base + route, 'GET', { 'Accept-Encoding': encoding });
          assert.equal(res.headers['content-encoding'], encoding, `${route} ${encoding}`);
          assert.ok(res.body.length < 1000);
        }
      }
      assert.equal((await request(`${base}/app.js`)).headers['content-encoding'], undefined);
    });
  });

  suite.test('production needs every required setting and names the missing one', () => {
    assert.deepEqual(productionProblems(GOOD_ENV), []);
    const bad: Array<[string, string]> = [
      ['APP_URL', ''],
      ['APP_URL', 'MY_APP_URL'],
      ['APP_URL', 'http://vorkei.test'],
      ['SESSION_SECRET', ''],
      ['SESSION_SECRET', 'kratke-heslo'],
      ['SESSION_SECRET', 'a'.repeat(64)],
      ['SESSION_SECRET', GOOD_ENV.SESSION_SECRET.slice(0, 62)],
      ['GEMINI_API_KEY', ''],
      ['GEMINI_API_KEY', 'MY_GEMINI_API_KEY'],
      ['SERVER_STORE', 'redis'],
      ['DAILY_COST_LIMIT_USD', 'veľa'],
      ['FRAME_ANCESTORS', 'aistudio.google.com; script-src *'],
      ['FRAME_ANCESTORS', '*'],
      ['GEMINI_MODEL', 'models/gemini?key=1'],
    ];
    for (const [name, value] of bad) {
      const problems = productionProblems({ ...GOOD_ENV, [name]: value });
      assert.equal(problems.length, 1, `${name}=${value}`);
      assert.ok(problems[0].startsWith(name), problems[0]);
      if (value.length > 11) assert.ok(!problems[0].includes(value), 'hodnota nepatrí do hlásenia');
    }
    assert.deepEqual(productionProblems({ ...GOOD_ENV, SESSION_SECRET: Buffer.alloc(32, 'k9_xQz').toString('base64') }), []);
  });

  suite.test('the server refuses to start without its settings', async () => {
    const { APP_URL: _url, SESSION_SECRET: _secret, ...rest } = GOOD_ENV;
    const server = startProduction({ ...rest, PORT: '3291' });
    assert.equal(await server.exited, 1);
    assert.match(server.output(), /APP_URL/);
    assert.match(server.output(), /SESSION_SECRET/);
    assert.ok(!server.output().includes(GOOD_ENV.GEMINI_API_KEY));
  });

  suite.test('production sends the security headers and stops cleanly on SIGTERM', async () => {
    const port = 3292;
    const server = startProduction({
      ...GOOD_ENV,
      PORT: String(port),
      FRAME_ANCESTORS: 'https://aistudio.google.com',
    });
    try {
      await waitForHealth(port);
      // Cloud Logging reads one JSON record from each line.
      const records = server.output().trim().split('\n').map(line => JSON.parse(line) as Record<string, unknown>);
      assert.ok(records.length >= 2);
      for (const { severity, message } of records) {
        assert.ok(['INFO', 'WARNING', 'ERROR'].includes(String(severity)));
        assert.equal(typeof message, 'string');
      }
      assert.ok(records.some(({ severity, message }) => severity === 'WARNING' && /SERVER_STORE=memory/.test(String(message))));
      const { headers } = await request(`http://127.0.0.1:${port}/healthz`);
      assert.match(String(headers['strict-transport-security']), /max-age=31536000/);
      assert.equal(headers['x-content-type-options'], 'nosniff');
      assert.equal(headers['referrer-policy'], 'strict-origin-when-cross-origin');
      assert.equal(
        headers['content-security-policy'],
        "frame-ancestors 'self' https://aistudio.google.com",
      );
      const report = String(headers['content-security-policy-report-only']);
      assert.match(report, /default-src 'self'/);
      assert.match(report, /object-src 'none'/);
      assert.equal(headers['x-frame-options'], undefined);
    } finally {
      server.child.kill('SIGTERM');
    }
    assert.equal(await server.exited, 0, server.output());
  });

  return suite.run();
}

if (isDirectRun(import.meta.url)) {
  void runServerTests();
}

import assert from 'node:assert/strict';
import http from 'node:http';
import {
  app,
  buildSystemInstruction,
  createThoughtStreamTracker,
  extractThoughtSummaryText,
  resetRateLimits,
} from '../../server';
import { createSuite, isDirectRun } from './helpers';

async function withEphemeralServer<T>(fn: (baseUrl: string) => Promise<T>): Promise<T> {
  resetRateLimits();
  const server = http.createServer(app);
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve());
  });
  const addr = server.address();
  if (!addr || typeof addr === 'string') {
    server.close();
    throw new Error('Failed to bind ephemeral test server');
  }
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  try {
    return await fn(baseUrl);
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve()));
    resetRateLimits();
  }
}

export async function runApiTests() {
  const suite = createSuite('api');

  suite.test('buildSystemInstruction enforces strict behavior for plan, code and auto modes', () => {
    const planSys = buildSystemInstruction(true, 'plan');
    assert.ok(planSys.includes('REŽIM PLÁNOVANIA'));
    assert.ok(planSys.includes('NIKDY nevypisuj oddeľovač <<<VORKEI_HTML>>>'));
    assert.ok(planSys.includes('currentHtml'));

    const codeSys = buildSystemInstruction(false, 'code');
    assert.ok(codeSys.includes('<<<VORKEI_HTML>>>'));
    assert.ok(codeSys.includes('<<<VORKEI_END>>>'));
    assert.ok(!codeSys.includes('REŽIM PLÁNOVANIA'));

    const autoSys = buildSystemInstruction(true, 'auto');
    assert.ok(autoSys.includes('AUTOMATICKÝ REŽIM'));
    assert.ok(autoSys.includes('<<<VORKEI_HTML>>>'));
    assert.ok(autoSys.includes('REŽIM ITERATÍVNEJ ÚPRAVY'));
  });

  suite.test('POST /api/generate validates empty prompt, invalid intent, oversized HTML and malformed JSON', async () => {
    await withEphemeralServer(async baseUrl => {
      // Empty prompt -> 400 VALIDATION_ERROR
      const emptyRes = await fetch(`${baseUrl}/api/generate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ projectId: 'p1', prompt: '   ', mode: 'fast', intent: 'plan' }),
      });
      assert.equal(emptyRes.status, 400);
      assert.equal(emptyRes.headers.get('x-powered-by'), null);
      assert.equal(emptyRes.headers.get('x-content-type-options'), 'nosniff');
      assert.equal(emptyRes.headers.get('referrer-policy'), 'strict-origin-when-cross-origin');
      const emptyBody = (await emptyRes.json()) as { ok: boolean; code: string; message: string };
      assert.equal(emptyBody.ok, false);
      assert.equal(emptyBody.code, 'VALIDATION_ERROR');
      assert.ok(emptyBody.message.length > 0);

      // Foreign / null Origin and cross-site Sec-Fetch-Site -> 403 UNAUTHORIZED
      const evilOriginRes = await fetch(`${baseUrl}/api/generate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: 'https://evil.example' },
        body: JSON.stringify({ projectId: 'p1', prompt: 'Vytvor appku', intent: 'plan' }),
      });
      assert.equal(evilOriginRes.status, 403);
      const evilBody = (await evilOriginRes.json()) as { ok: boolean; code: string };
      assert.equal(evilBody.ok, false);
      assert.equal(evilBody.code, 'UNAUTHORIZED');

      const nullOriginRes = await fetch(`${baseUrl}/api/generate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: 'null' },
        body: JSON.stringify({ projectId: 'p1', prompt: 'Vytvor appku', intent: 'plan' }),
      });
      assert.equal(nullOriginRes.status, 403);

      const crossSiteRes = await fetch(`${baseUrl}/api/generate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Sec-Fetch-Site': 'cross-site' },
        body: JSON.stringify({ projectId: 'p1', prompt: 'Vytvor appku', intent: 'plan' }),
      });
      assert.equal(crossSiteRes.status, 403);

      // Matching same-host Origin passes origin guard and proceeds to validation
      const sameOriginRes = await fetch(`${baseUrl}/api/generate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: baseUrl },
        body: JSON.stringify({ projectId: 'p1', prompt: '   ', intent: 'plan' }),
      });
      assert.equal(sameOriginRes.status, 400);

      // Invalid intent -> 400 VALIDATION_ERROR
      const badIntentRes = await fetch(`${baseUrl}/api/generate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ projectId: 'p1', prompt: 'Vytvor appku', intent: 'hack' }),
      });
      assert.equal(badIntentRes.status, 400);
      const badIntentBody = (await badIntentRes.json()) as { ok: boolean; code: string };
      assert.equal(badIntentBody.ok, false);
      assert.equal(badIntentBody.code, 'VALIDATION_ERROR');

      // Oversized currentHtml -> 413 PAYLOAD_TOO_LARGE
      const hugeRes = await fetch(`${baseUrl}/api/generate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          projectId: 'p1',
          prompt: 'Uprav dizajn',
          intent: 'code',
          currentHtml: 'a'.repeat(510_000),
        }),
      });
      assert.equal(hugeRes.status, 413);
      const hugeBody = (await hugeRes.json()) as { ok: boolean; code: string };
      assert.equal(hugeBody.ok, false);
      assert.equal(hugeBody.code, 'PAYLOAD_TOO_LARGE');

      // Malformed JSON -> 400 VALIDATION_ERROR
      const badJsonRes = await fetch(`${baseUrl}/api/generate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{invalid-json',
      });
      assert.equal(badJsonRes.status, 400);
      const badJsonBody = (await badJsonRes.json()) as { ok: boolean; code: string };
      assert.equal(badJsonBody.ok, false);
      assert.equal(badJsonBody.code, 'VALIDATION_ERROR');
    });
  });

  suite.test('GitHub status, repos, CSRF Origin guards and OAuth callback handle unauthenticated calls safely', async () => {
    const prevAppUrl = process.env['APP_URL'];
    process.env['APP_URL'] = 'https://vorkei.test';
    try {
      await withEphemeralServer(async baseUrl => {
        // Status never leaks secrets or access tokens
        const statusRes = await fetch(`${baseUrl}/api/github/status`);
        assert.equal(statusRes.status, 200);
        const statusRaw = await statusRes.text();
        const statusJson = JSON.parse(statusRaw) as Record<string, unknown>;
        assert.equal(typeof statusJson.configured, 'boolean');
        assert.equal(statusJson.connected, false);
        assert.equal(statusJson.callbackUrl, 'https://vorkei.test/auth/callback');
        assert.ok(!('accessToken' in statusJson));
        assert.ok(!('clientSecret' in statusJson));

        // Repos requires authentication
        const reposRes = await fetch(`${baseUrl}/api/github/repos`);
        assert.equal(reposRes.status, 401);
        const reposBody = (await reposRes.json()) as { ok: boolean; code: string };
        assert.equal(reposBody.ok, false);
        assert.equal(reposBody.code, 'UNAUTHORIZED');

        // Missing or foreign Origin rejected on state-changing routes
        for (const route of ['/api/github/disconnect', '/api/github/push']) {
          const noOriginRes = await fetch(`${baseUrl}${route}`, { method: 'POST' });
          assert.equal(noOriginRes.status, 403, `${route} must reject missing Origin`);

          const evilOriginRes = await fetch(`${baseUrl}${route}`, {
            method: 'POST',
            headers: { Origin: 'https://evil.example' },
          });
          assert.equal(evilOriginRes.status, 403, `${route} must reject foreign Origin`);
        }

        // Valid Origin but no session -> 401 on push
        const validOriginPushRes = await fetch(`${baseUrl}/api/github/push`, {
          method: 'POST',
          headers: {
            Origin: 'https://vorkei.test',
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({}),
        });
        assert.equal(validOriginPushRes.status, 401);

        // OAuth callback without/with invalid state -> 400 HTML
        const cbRes = await fetch(`${baseUrl}/auth/callback?code=fake&state=invalid`);
        assert.equal(cbRes.status, 400);
        const cbHtml = await cbRes.text();
        assert.ok(cbHtml.includes('OAUTH_AUTH_ERROR'));
        assert.ok(cbHtml.includes('100dvh'));
      });
    } finally {
      if (prevAppUrl === undefined) delete process.env['APP_URL'];
      else process.env['APP_URL'] = prevAppUrl;
    }
  });

  suite.test('thought stream tracker groups thought_summary chunks, caps length and drops thought_signature', () => {
    assert.equal(extractThoughtSummaryText({ type: 'text', text: 'Plánujem rozloženie' }), 'Plánujem rozloženie');
    assert.equal(
      extractThoughtSummaryText([
        { type: 'image', data: 'ignored' },
        { type: 'text', text: 'Ahoj ' },
        { type: 'text', text: 'svet' },
      ]),
      'Ahoj svet',
    );
    assert.equal(extractThoughtSummaryText(undefined), '');

    const tracker = createThoughtStreamTracker(12);
    assert.deepEqual(
      tracker.handleEvent({ event_type: 'step.start', step: { type: 'thought' } }),
      [],
    );
    assert.deepEqual(
      tracker.handleEvent({
        event_type: 'step.delta',
        delta: { type: 'thought_signature', signature: 'secret-sig-123' },
      }),
      [],
    );
    const e1 = tracker.handleEvent({
      event_type: 'step.delta',
      delta: { type: 'thought_summary', content: { type: 'text', text: '12345678' } },
    });
    const e2 = tracker.handleEvent({
      event_type: 'step.delta',
      delta: { type: 'thought_summary', content: { type: 'text', text: 'ABCDEFGH' } },
    });
    const e3 = tracker.handleEvent({
      event_type: 'step.delta',
      delta: { type: 'thought_summary', content: { type: 'text', text: 'IGNORED' } },
    });
    assert.deepEqual(e1, [{ type: 'thought', stepId: 'thought_1', delta: '12345678' }]);
    assert.deepEqual(e2, [{ type: 'thought', stepId: 'thought_1', delta: 'ABCD' }]);
    assert.deepEqual(e3, []);

    const closed = tracker.handleEvent({ event_type: 'step.stop' });
    assert.deepEqual(closed, [{ type: 'thought', stepId: 'thought_1', delta: '', done: true }]);
    assert.deepEqual(tracker.flush(), []);
  });

  return suite.run();
}

if (isDirectRun(import.meta.url)) {
  void runApiTests();
}

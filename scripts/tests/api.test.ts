import assert from 'node:assert/strict';
import http from 'node:http';
import { app, resetRateLimits } from '../../server';
import { createOutputMarkers } from '../../server/generatedHtml';
import { outputMode, systemInstructionFor } from '../../server/prompts';
import { createThoughtStreamTracker, extractThoughtSummaryText } from '../../server/thoughts';
import { createFirebaseTokenVerifier, setTokenVerifier } from '../../server/firebaseAuth';
import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair } from 'jose';
import { MAX_GENERATE_BODY_BYTES } from '../../shared/contracts/schemas';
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

  suite.test('instructions keep plan, code and automatic modes strictly apart', () => {
    const planSys = systemInstructionFor('plan', true, false);
    assert.ok(planSys.includes('REŽIM PLÁNOVANIA'));
    assert.ok(planSys.includes('NIKDY nevypisuj oddeľovače'));
    assert.ok(planSys.includes('už má aplikáciu'));

    const codeSys = systemInstructionFor('code', false, false);
    assert.ok(codeSys.includes('začiatočný oddeľovač'));
    assert.ok(codeSys.includes('koncový oddeľovač'));
    assert.ok(!codeSys.includes('REŽIM PLÁNOVANIA'));

    assert.ok(systemInstructionFor('auto', true, false).includes('ODPOVEĎ: iba stručná odpoveď'));
    const markers = createOutputMarkers();
    assert.ok(outputMode('auto', false, false, markers).includes('ODPOVEĎ'));
    assert.ok(!outputMode('code', false, false, markers).includes('ODPOVEĎ'));
  });

  suite.test('generation instructions do not invent facts or present legal copy as approved', () => {
    const instructions = [
      systemInstructionFor('plan', false, false),
      systemInstructionFor('code', false, false),
      systemInstructionFor('code', true, false),
    ];
    for (const instruction of instructions) {
      assert.ok(instruction.includes('[DOPLNIŤ: konkrétny údaj]'));
      assert.ok(instruction.includes('právne texty'));
      assert.ok(instruction.includes('odbornú kontrolu'));
    }
    assert.ok(instructions[0].includes('nie pre chýbajúce fakty'));
    assert.ok(instructions[1].includes('ukážkové'));
  });

  suite.test('complete navigation instructions apply to creation and edits, not plans or automatic repairs', () => {
    for (const instruction of [
      systemInstructionFor('code', false, false),
      systemInstructionFor('code', true, false),
      systemInstructionFor('auto', true, false),
    ]) {
      assert.ok(instruction.includes('ÚPLNOSŤ OBRAZOVIEK A NAVIGÁCIE'));
      assert.ok(instruction.includes('zobraz zrozumiteľný prázdny stav'));
      assert.ok(instruction.includes('Nepredstieraj úspech operácie'));
      assert.ok(instruction.includes('zachovaj nesúvisiace funkcie a obsah'));
    }
    assert.ok(!systemInstructionFor('plan', true, false).includes('ÚPLNOSŤ OBRAZOVIEK A NAVIGÁCIE'));
    assert.ok(!systemInstructionFor('code', true, true).includes('ÚPLNOSŤ OBRAZOVIEK A NAVIGÁCIE'));
  });

  suite.test('POST /api/generate refuses callers without a valid Firebase ID token', async () => {
    const project = 'vorkei-test';
    const mine = await generateKeyPair('RS256');
    const foreign = await generateKeyPair('RS256');
    const jwk = { ...(await exportJWK(mine.publicKey)), kid: 'k1', alg: 'RS256' };
    setTokenVerifier(createFirebaseTokenVerifier(project, createLocalJWKSet({ keys: [jwk] })));

    const sign = (over: { aud?: string; exp?: number; verified?: boolean; key?: typeof mine.privateKey } = {}) => {
      const at = Math.floor(Date.now() / 1000);
      return new SignJWT({ email_verified: over.verified ?? true })
        .setProtectedHeader({ alg: 'RS256', kid: 'k1' })
        .setSubject('user-1')
        .setAudience(over.aud ?? project)
        .setIssuer(`https://securetoken.google.com/${over.aud ?? project}`)
        .setIssuedAt(at - 7200)
        .setExpirationTime(over.exp ?? at + 600)
        .sign(over.key ?? mine.privateKey);
    };
    const hour = Math.floor(Date.now() / 1000) - 3600;
    const cases: Array<[string, string | null, number]> = [
      ['no token', null, 401],
      ['garbage', 'abc', 401],
      ['expired', await sign({ exp: hour }), 401],
      ['another project', await sign({ aud: 'other' }), 401],
      ['another signer', await sign({ key: foreign.privateKey }), 401],
      ['unverified e-mail', await sign({ verified: false }), 401],
      ['valid', await sign(), 400],
    ];
    const previousKey = process.env['GEMINI_API_KEY'];
    delete process.env['GEMINI_API_KEY'];
    try {
      await withEphemeralServer(async baseUrl => {
        const post = (token: string | null, prompt: string) =>
          fetch(`${baseUrl}/api/generate`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              ...(token ? { Authorization: `Bearer ${token}` } : {}),
            },
            body: JSON.stringify({ projectId: 'p1', prompt, intent: 'plan' }),
          });
        for (const [name, token, status] of cases) {
          // An empty prompt shows that only the valid caller gets past sign-in to validation.
          const res = await post(token, ' ');
          assert.equal(res.status, status, name);
          if (status === 401) {
            assert.equal(((await res.json()) as { code: string }).code, 'UNAUTHORIZED', name);
          }
        }
        assert.equal((await post(null, 'Vytvor appku')).status, 401);
        // The body of a stranger is not even read.
        const unread = await fetch(`${baseUrl}/api/generate`, { method: 'POST', body: '{broken' });
        assert.equal(unread.status, 401);
      });

      setTokenVerifier(
        createFirebaseTokenVerifier(project, async () => {
          throw new TypeError('fetch failed');
        }),
      );
      const token = await sign();
      await withEphemeralServer(async baseUrl => {
        const res = await fetch(`${baseUrl}/api/generate`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
          body: JSON.stringify({ projectId: 'p1', prompt: 'x', intent: 'plan' }),
        });
        assert.equal(res.status, 503, 'key outage must not sign people out');
      });
    } finally {
      if (previousKey !== undefined) process.env['GEMINI_API_KEY'] = previousKey;
    }
  });

  suite.test('POST /api/generate validates empty prompt, invalid intent, oversized HTML and malformed JSON', async () => {
    setTokenVerifier(async () => ({ ok: true, uid: 'user-1' }));
    await withEphemeralServer(async baseUrl => {
      // Empty prompt -> 400 VALIDATION_ERROR
      const emptyRes = await fetch(`${baseUrl}/api/generate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer test' },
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
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer test', Origin: 'https://evil.example' },
        body: JSON.stringify({ projectId: 'p1', prompt: 'Vytvor appku', intent: 'plan' }),
      });
      assert.equal(evilOriginRes.status, 403);
      const evilBody = (await evilOriginRes.json()) as { ok: boolean; code: string };
      assert.equal(evilBody.ok, false);
      assert.equal(evilBody.code, 'UNAUTHORIZED');

      const nullOriginRes = await fetch(`${baseUrl}/api/generate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer test', Origin: 'null' },
        body: JSON.stringify({ projectId: 'p1', prompt: 'Vytvor appku', intent: 'plan' }),
      });
      assert.equal(nullOriginRes.status, 403);

      const crossSiteRes = await fetch(`${baseUrl}/api/generate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer test', 'Sec-Fetch-Site': 'cross-site' },
        body: JSON.stringify({ projectId: 'p1', prompt: 'Vytvor appku', intent: 'plan' }),
      });
      assert.equal(crossSiteRes.status, 403);

      // Matching same-host Origin passes origin guard and proceeds to validation
      const sameOriginRes = await fetch(`${baseUrl}/api/generate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer test', Origin: baseUrl },
        body: JSON.stringify({ projectId: 'p1', prompt: '   ', intent: 'plan' }),
      });
      assert.equal(sameOriginRes.status, 400);

      // Invalid intent -> 400 VALIDATION_ERROR
      const badIntentRes = await fetch(`${baseUrl}/api/generate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer test' },
        body: JSON.stringify({ projectId: 'p1', prompt: 'Vytvor appku', intent: 'hack' }),
      });
      assert.equal(badIntentRes.status, 400);
      const badIntentBody = (await badIntentRes.json()) as { ok: boolean; code: string };
      assert.equal(badIntentBody.ok, false);
      assert.equal(badIntentBody.code, 'VALIDATION_ERROR');

      // Oversized currentHtml -> 413 PAYLOAD_TOO_LARGE
      const hugeRes = await fetch(`${baseUrl}/api/generate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer test' },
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

      // A body over the limit is refused while it is being read
      const overLimit = await fetch(`${baseUrl}/api/generate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer test' },
        body: JSON.stringify({ prompt: 'a'.repeat(MAX_GENERATE_BODY_BYTES) }),
      });
      assert.equal(overLimit.status, 413);
      assert.equal(((await overLimit.json()) as { code: string }).code, 'PAYLOAD_TOO_LARGE');

      // Malformed JSON -> 400 VALIDATION_ERROR
      const badJsonRes = await fetch(`${baseUrl}/api/generate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer test' },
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
        setTokenVerifier(async () => ({ ok: true, uid: 'user-1' }));
        const signedIn = { Authorization: 'Bearer test' };
        const statusRes = await fetch(`${baseUrl}/api/github/status`, { headers: signedIn });
        assert.equal(statusRes.status, 200);
        const statusRaw = await statusRes.text();
        const statusJson = JSON.parse(statusRaw) as Record<string, unknown>;
        assert.equal(typeof statusJson.configured, 'boolean');
        assert.equal(statusJson.connected, false);
        assert.equal(statusJson.callbackUrl, 'https://vorkei.test/auth/callback');
        assert.ok(!('accessToken' in statusJson));
        assert.ok(!('clientSecret' in statusJson));

        // Repos requires authentication
        const reposRes = await fetch(`${baseUrl}/api/github/repos`, { headers: signedIn });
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
            ...signedIn,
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

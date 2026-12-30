import assert from 'node:assert/strict';
import path from 'node:path';
import {
  INSPECTOR_MESSAGE_TYPE,
  parseInspectorMessage,
} from '../../src/features/workspace/inspectorBridge';
import {
  RUNTIME_CRASH_MESSAGE_TYPE,
  parseRuntimeCrashMessage,
} from '../../src/features/workspace/runtimeBoundary';
import {
  consumeOAuthState,
  createOAuthState,
  isAllowedGenerateOrigin,
  renderOAuthCallbackHtml,
  verifySessionCookieValue,
} from '../../server/oauthHelpers';
import { createOutputMarkers } from '../../server/generatedHtml';
import { buildModelRequest } from '../../server/modelRequest';
import { createThoughtStreamTracker } from '../../server/thoughts';
import { GenerateRequestSchema } from '../../shared/contracts/schemas';
import { OperationType, handleFirestoreError, isQuotaExceededError } from '../../src/lib/firestoreError';
import { sanitizeActivitySteps } from '../../src/services/persistence/activityCache';
import { ROOT, collectFiles, createSuite, isDirectRun, readText } from './helpers';

export async function runSecurityTests() {
  const suite = createSuite('security');

  suite.test('source tree contains zero hardcoded secrets or private API tokens', () => {
    const files = [
      ...collectFiles(path.join(ROOT, 'src'), ['.ts', '.tsx', '.js', '.jsx']),
      ...collectFiles(path.join(ROOT, 'server'), ['.ts', '.tsx', '.js']),
      ...collectFiles(path.join(ROOT, 'shared'), ['.ts', '.tsx']),
      path.join(ROOT, 'server.ts'),
    ];
    const patterns = [
      /AIza[0-9A-Za-z_-]{35}/,
      /\bsk-[0-9A-Za-z]{20,}/,
      /\bghp_[0-9A-Za-z]{20,}/,
      /\bgho_[0-9A-Za-z]{20,}/,
      /GITHUB_CLIENT_SECRET\s*=\s*['"][^'"]+['"]/,
    ];
    for (const file of files) {
      const content = readText(path.relative(ROOT, file));
      for (const pattern of patterns) {
        assert.ok(!pattern.test(content), `Potential secret matched ${pattern} in ${path.relative(ROOT, file)}`);
      }
    }
  });

  suite.test('src/ avoids unsafe DOM injection, eval, new Function, javascript: URLs and native alert dialogs', () => {
    const srcFiles = collectFiles(path.join(ROOT, 'src'), ['.ts', '.tsx']).filter(
      f => !f.endsWith(`${path.sep}lib${path.sep}templates.ts`),
    );
    const forbidden: Array<{ label: string; regex: RegExp }> = [
      { label: 'dangerouslySetInnerHTML', regex: /\bdangerouslySetInnerHTML\b/ },
      { label: 'innerHTML assignment', regex: /\.innerHTML\s*=/ },
      { label: 'outerHTML assignment', regex: /\.outerHTML\s*=/ },
      { label: 'document.write(', regex: /\bdocument\.write\s*\(/ },
      { label: 'eval(', regex: /\beval\s*\(/ },
      { label: 'new Function', regex: /\bnew\s+Function\s*\(/ },
      { label: 'javascript: URL', regex: /['"`]javascript:/i },
      { label: 'window.alert/confirm/prompt', regex: /\bwindow\.(?:alert|confirm|prompt)\s*\(/ },
    ];
    for (const file of srcFiles) {
      const rel = path.relative(ROOT, file);
      const content = readText(rel);
      for (const rule of forbidden) {
        assert.ok(!rule.regex.test(content), `Forbidden ${rule.label} found in ${rel}`);
      }
    }
  });

  suite.test('inspectorBridge and runtimeBoundary reject forged postMessage sources and invalid tokens', () => {
    const expectedWindow = {} as MessageEventSource;
    const forgedWindow = {} as MessageEventSource;

    const validInspector = {
      type: INSPECTOR_MESSAGE_TYPE,
      vorkeiToken: 'tok_good',
      tag: 'button',
      selector: '#cta',
      text: 'Objednať',
    };
    assert.equal(
      parseInspectorMessage(
        { source: forgedWindow, data: validInspector } as MessageEvent,
        expectedWindow,
        'tok_good',
      ),
      null,
    );
    assert.equal(
      parseInspectorMessage(
        { source: expectedWindow, data: { ...validInspector, vorkeiToken: 'tok_bad' } } as MessageEvent,
        expectedWindow,
        'tok_good',
      ),
      null,
    );
    assert.equal(
      parseInspectorMessage(
        { source: expectedWindow, data: validInspector } as MessageEvent,
        expectedWindow,
        'tok_good',
      )?.kind,
      'select',
    );

    const validCrash = {
      type: RUNTIME_CRASH_MESSAGE_TYPE,
      vorkeiToken: 'tok_good',
      message: 'TypeError: boom',
    };
    assert.equal(
      parseRuntimeCrashMessage(
        { source: forgedWindow, data: validCrash } as MessageEvent,
        expectedWindow,
        'tok_good',
      ),
      null,
    );
    assert.equal(
      parseRuntimeCrashMessage(
        { source: expectedWindow, data: { ...validCrash, vorkeiToken: 'tok_wrong' } } as MessageEvent,
        expectedWindow,
        'tok_good',
      ),
      null,
    );
    assert.equal(
      parseRuntimeCrashMessage(
        { source: expectedWindow, data: validCrash } as MessageEvent,
        expectedWindow,
        'tok_good',
      )?.message,
      'TypeError: boom',
    );
  });

  suite.test('OAuth state is single-use with nonce binding, session verification fails closed, and callback escapes HTML', async () => {
    const { state, nonce } = await createOAuthState('user-1');
    assert.equal(await consumeOAuthState(state, 'wrong_nonce'), null);

    // State was consumed on first attempt (single-use anti-replay).
    assert.equal(await consumeOAuthState(state, nonce), null);

    const second = await createOAuthState('user-1');
    assert.equal(await consumeOAuthState(second.state, second.nonce), 'user-1');
    assert.equal(await consumeOAuthState(second.state, second.nonce), null);

    assert.equal(verifySessionCookieValue(undefined), null);
    assert.equal(verifySessionCookieValue('tampered.value'), null);
    assert.equal(verifySessionCookieValue(`${'a'.repeat(64)}.${'b'.repeat(64)}`), null);

    const xssPayload = '</script><script>alert(1)</script>';
    const html = renderOAuthCallbackHtml(false, xssPayload);
    assert.ok(!html.includes('<script>alert(1)</script>'));
    assert.ok(html.includes('\\u003c/script>'));

    const routesSrc = readText('server/githubRoutes.ts');
    assert.ok(routesSrc.includes('httpOnly: true'));
    assert.ok(routesSrc.includes('secure: true'));
    assert.ok(routesSrc.includes("sameSite: 'none'"));
    assert.ok(routesSrc.includes('partitioned: true'));
    const helpersSrc = readText('server/oauthHelpers.ts');
    assert.ok(helpersSrc.includes('timingSafeEqual'));
  });

  suite.test('activity timeline suppresses thought_signature, strips control chars and never leaks into Firestore messages', () => {
    const body = GenerateRequestSchema.parse({ projectId: 'p1', prompt: 'Urob appku' });
    const { request } = buildModelRequest(body, createOutputMarkers());
    assert.equal(request.generation_config.thinking_summaries, 'auto');
    assert.equal(request.store, false);
    const signature = { event_type: 'step.delta', delta: { type: 'thought_signature', signature: 'tajný podpis' } };
    assert.deepEqual(createThoughtStreamTracker().handleEvent(signature), []);

    const cloudSrc = readText('src/services/persistence/cloudStore.ts');
    const msgWrite = /batch\.set\(msgRef,\s*\{([\s\S]*?)\}\)/.exec(cloudSrc);
    assert.ok(msgWrite && !msgWrite[1].includes('steps'), 'Client-only steps must never be written to Firestore');

    const cleaned = sanitizeActivitySteps([
      {
        id: 't1',
        kind: 'thought',
        title: 'Myšlienka\u0000',
        detail: 'Text\u0007 s\u001f riadiacimi znakmi',
        status: 'done',
        startedAt: 10,
      },
      { id: '', kind: 'invalid', title: 'skip', status: 'done', startedAt: 10 },
    ]);
    assert.equal(cleaned.length, 1);
    assert.equal(cleaned[0].title, 'Myšlienka');
    assert.equal(cleaned[0].detail, 'Text s riadiacimi znakmi');
  });

  suite.test('server disables x-powered-by, sets security headers, guards /api/generate origin and sets index.html no-cache', () => {
    const serverSrc = readText('server.ts');
    assert.ok(serverSrc.includes("app.disable('x-powered-by')"));
    const headersSrc = readText('server/securityHeaders.ts');
    assert.ok(headersSrc.includes("X-Content-Type-Options', 'nosniff'"));
    assert.ok(headersSrc.includes("Referrer-Policy', 'strict-origin-when-cross-origin'"));
    assert.ok(headersSrc.includes("Permissions-Policy', 'camera=(), microphone=(), geolocation=()'"));
    assert.ok(serverSrc.includes('isAllowedGenerateOrigin('));
    assert.ok(serverSrc.includes("Cache-Control', 'no-cache, must-revalidate'"));

    const helpersSrc = readText('server/oauthHelpers.ts');
    assert.ok(helpersSrc.includes('__vorkeiSessionSecretWarned'));
    assert.ok(helpersSrc.includes('SESSION_SECRET'));

    assert.equal(isAllowedGenerateOrigin('https://evil.example', 'localhost:3000'), false);
    assert.equal(isAllowedGenerateOrigin('null', 'localhost:3000'), false);
    assert.equal(isAllowedGenerateOrigin(undefined, 'localhost:3000', 'cross-site'), false);
    assert.equal(isAllowedGenerateOrigin('http://127.0.0.1:4123', '127.0.0.1:4123', 'same-origin'), true);
    assert.equal(isAllowedGenerateOrigin('javascript:alert(1)', 'localhost:3000'), false);
  });

  suite.test('logs and messages about the cloud carry only the kind of the error, never whose data it was', () => {
    const lines: string[] = [];
    const original = console.error;
    console.error = (...args: unknown[]) => void lines.push(args.map(String).join(' '));
    let thrown: unknown;
    try {
      const error = Object.assign(new Error('Missing permissions for users/uid-tajne by osoba@example.com'), {
        name: 'FirebaseError',
        code: 'permission-denied',
      });
      handleFirestoreError(error, OperationType.GET, 'users/uid-tajne/projects/p1');
    } catch (err) {
      thrown = err;
    } finally {
      console.error = original;
    }
    const said = `${lines.join(' ')} ${String(thrown)}`;
    assert.doesNotMatch(said, /tajne|osoba/);
    assert.match(lines.join(' '), /get .*permission-denied/);
    assert.equal((thrown as { code?: string }).code, 'permission-denied', 'volajúci stále rozozná druh chyby');

    const quota = Object.assign(new Error('Quota exceeded.'), { code: 'resource-exhausted' });
    assert.throws(() => handleFirestoreError(quota, OperationType.WRITE, 'users/u'), isQuotaExceededError);

    // A whole error can hold a path with the account id, an e-mail or a token.
    const wholeError = /console\.(?:error|warn|log|info)\([^;]*,\s*(?:err|error|cloudErr|e)\s*\)/;
    for (const file of [...collectFiles(path.join(ROOT, 'src'), ['.ts', '.tsx']), ...collectFiles(path.join(ROOT, 'server'), ['.ts'])]) {
      assert.doesNotMatch(readText(file), wholeError, `${file} vypisuje celú chybu`);
    }
    // The server writes only through log.ts, which takes plain values and makes one record of each.
    for (const file of [path.join(ROOT, 'server.ts'), ...collectFiles(path.join(ROOT, 'server'), ['.ts'])]) {
      if (!file.endsWith(`${path.sep}log.ts`)) assert.doesNotMatch(readText(file), /console\./, file);
    }
    assert.doesNotMatch(readText('src/services/contracts/validatedClient.ts'), /console\.\w+\([^)]*ownerScope: /);
  });

  return suite.run();
}

if (isDirectRun(import.meta.url)) {
  void runSecurityTests();
}

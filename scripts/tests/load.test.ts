import assert from 'node:assert/strict';
import http from 'node:http';
import { app, checkRateLimit, resetRateLimits } from '../../server';
import { setTokenVerifier } from '../../server/firebaseAuth';
import { lineDiff } from '../../src/lib/projectDiff';
import { fuzzyFilterItems } from '../../src/features/editor/fuzzy';
import { FIRESTORE_LIMITS } from '../../src/services/persistence/cloudStore';
import { createSuite, isDirectRun } from './helpers';

export async function runLoadTests() {
  const suite = createSuite('load');

  suite.test('rate limiter enforces 20 requests per window and blocks #21', () => {
    resetRateLimits();
    try {
      const ip = 'load-test-client-1';
      for (let i = 1; i <= 20; i += 1) {
        assert.equal(checkRateLimit(ip), true, `Expected request #${i} to be allowed`);
      }
      assert.equal(checkRateLimit(ip), false, 'Expected request #21 to be rate-limited');
      assert.equal(checkRateLimit('load-test-client-2'), true, 'Other IPs must remain isolated');
    } finally {
      resetRateLimits();
    }
  });

  suite.test('lineDiff handles 2,500-line documents within budget', () => {
    const base = Array.from({ length: 2500 }, (_, i) => `<section data-i="${i}">Obsah sekcie ${i}</section>`);
    const next = [...base];
    next[120] = '<section data-i="120">Upravený obsah sekcie 120</section>';
    next.splice(1400, 0, '<div class="banner">Nový blok</div>');

    const t0 = Date.now();
    const result = lineDiff(base.join('\n'), next.join('\n'));
    const elapsed = Date.now() - t0;

    assert.ok(result.lines.length >= 2500, 'Expected full diff output');
    assert.ok(elapsed < 2000, `lineDiff took ${elapsed}ms (limit 2000ms)`);
  });

  suite.test('fuzzyFilterItems searches 2,000 Slovak entries under 500ms', () => {
    const dataset = Array.from({ length: 2000 }, (_, i) => ({
      id: `item-${i}`,
      label: i % 10 === 0 ? `Kaviareň a pekáreň č. ${i}` : `Projektová šablóna ${i}`,
    }));
    const t0 = Date.now();
    const defaultHits = fuzzyFilterItems('kaviaren', dataset, x => x.label);
    const allHits = fuzzyFilterItems('kaviaren', dataset, x => x.label, 250);
    const elapsed = Date.now() - t0;

    assert.equal(defaultHits.length, 50);
    assert.equal(allHits.length, 200);
    assert.ok(elapsed < 500, `fuzzyFilterItems took ${elapsed}ms (limit 500ms)`);
  });

  suite.test('batch chunking splits 1,000 operations under FIRESTORE_LIMITS.BATCH_MAX_OPS', () => {
    const total = 1000;
    const ops = Array.from({ length: total }, (_, i) => `op-${i}`);
    const chunks: string[][] = [];
    for (let i = 0; i < ops.length; i += FIRESTORE_LIMITS.BATCH_MAX_OPS) {
      chunks.push(ops.slice(i, i + FIRESTORE_LIMITS.BATCH_MAX_OPS));
    }
    assert.ok(chunks.length >= 3);
    assert.ok(chunks.every(chunk => chunk.length <= FIRESTORE_LIMITS.BATCH_MAX_OPS));
    assert.equal(chunks.reduce((sum, c) => sum + c.length, 0), total);
  });

  suite.test('40 concurrent GET /api/github/status requests return 200 cleanly without errors', async () => {
    resetRateLimits();
    setTokenVerifier(async () => ({ ok: true, uid: 'user-1' }));
    const server = http.createServer(app);
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', () => resolve());
    });
    const addr = server.address();
    if (!addr || typeof addr === 'string') {
      server.close();
      throw new Error('Failed to bind ephemeral load-test server');
    }
    const url = `http://127.0.0.1:${addr.port}/api/github/status`;
    try {
      const t0 = Date.now();
      const responses = await Promise.all(
        Array.from({ length: 40 }, () => fetch(url, { headers: { Authorization: 'Bearer test' } })),
      );
      const elapsed = Date.now() - t0;
      for (const res of responses) {
        assert.equal(res.status, 200);
        const body = (await res.json()) as Record<string, unknown>;
        assert.equal(typeof body.configured, 'boolean');
        assert.ok(!('accessToken' in body));
      }
      assert.ok(elapsed < 5000, `40 concurrent requests took ${elapsed}ms`);
    } finally {
      await new Promise<void>(resolve => server.close(() => resolve()));
      resetRateLimits();
    }
  });

  return suite.run();
}

if (isDirectRun(import.meta.url)) {
  void runLoadTests();
}

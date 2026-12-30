import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { FIRESTORE_LIMITS } from '../../src/services/persistence/cloudStore';
import { VERSION_BODY_MAX_BYTES } from '../../src/services/persistence/versionBody';
import { ROOT, createSuite, isDirectRun, readText } from './helpers';

// What firestore.rules allow and refuse is tested in the emulator: e2e/rules.spec.ts.
export async function runFirestoreTests() {
  const suite = createSuite('firestore');

  suite.test('FIRESTORE_LIMITS enforce bounded pagination and batch sizes for quota safety', () => {
    assert.ok(FIRESTORE_LIMITS.PROJECTS_PAGE <= 25);
    assert.ok(FIRESTORE_LIMITS.MESSAGES_PAGE <= 50);
    assert.ok(FIRESTORE_LIMITS.SNAPSHOTS_PAGE <= 30);
    assert.ok(FIRESTORE_LIMITS.BATCH_MAX_OPS <= 450);
    assert.ok(FIRESTORE_LIMITS.DELETE_CHUNK_DOCS <= 250);
    assert.ok(FIRESTORE_LIMITS.BATCH_MAX_BYTES < 10 * 1024 * 1024);
    assert.ok(VERSION_BODY_MAX_BYTES < 1024 * 1024);
  });

  suite.test('cloudStore messages payload strictly matches Firestore hasOnly whitelist', () => {
    const cloudSrc = readText('src/services/persistence/cloudStore.ts');
    const msgWriteMatch = /batch\.set\(msgRef,\s*\{([\s\S]*?)\}\)/.exec(cloudSrc);
    assert.ok(msgWriteMatch, 'Expected batch.set(msgRef, ...) in cloudStore.ts');
    assert.ok(!msgWriteMatch[1].includes('intent'), 'Client-only intent must never be written to Firestore messages');
    assert.ok(msgWriteMatch[1].includes('ownerId'), 'Expected ownerId on message doc');
    assert.ok(msgWriteMatch[1].includes('content'), 'Expected content on message doc');
  });

  suite.test('cloudStore uses bounded caches, LRU snapshot bodies, and skips no-op bundle writes', () => {
    const cloudSrc = readText('src/services/persistence/cloudStore.ts');
    assert.ok(cloudSrc.includes('CACHE_LIMITS'), 'Expected CACHE_LIMITS for bounded in-memory caches');
    assert.ok(cloudSrc.includes('snapshotBodyCache'), 'Expected LRU snapshotBodyCache');
    assert.ok(cloudSrc.includes('recentProjectsCache'), 'Expected short-TTL recentProjectsCache');
    assert.ok(cloudSrc.includes('syncedProjectMeta'), 'Expected syncedProjectMeta tracking');
    assert.ok(cloudSrc.includes('if (ops.length === 0)'), 'Expected no-op batch skip guard');
    const rawDocAdds = cloudSrc.match(/syncedDocKeys\.add\(/g) ?? [];
    assert.equal(rawDocAdds.length, 1, 'Only rememberSyncedKey should call syncedDocKeys.add(');
    assert.ok(!cloudSrc.includes('syncedProjectIds.add(pCacheKey)'), 'All syncedProjectIds writes must go through rememberSyncedProject');
  });

  suite.test('eslint validates firestore.rules with zero errors', () => {
    execFileSync('npx', ['eslint', 'firestore.rules'], { cwd: ROOT, stdio: 'pipe' });
  });

  return suite.run();
}

if (isDirectRun(import.meta.url)) {
  void runFirestoreTests();
}

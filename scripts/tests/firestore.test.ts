import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { FIRESTORE_LIMITS } from '../../src/services/persistence/cloudStore';
import { ROOT, createSuite, isDirectRun, readText } from './helpers';

export async function runFirestoreTests() {
  const suite = createSuite('firestore');

  suite.test('firestore.rules handles missing docs cleanly on allow get and protects ownership', () => {
    const rules = readText('firestore.rules');
    const getGuards = rules.match(/resource\s*==\s*null/g) ?? [];
    assert.ok(getGuards.length >= 4, `Expected >= 4 resource == null guards, got ${getGuards.length}`);
    assert.ok(!/allow\s+read,\s*write\s*:\s*if\s+true\b/.test(rules), 'Wildcard allow true is forbidden');
    assert.ok(rules.includes('request.auth != null'), 'Expected authentication requirement in rules');
  });

  suite.test('snapshotBodies rules keep immutable bodies and allow clean deletion', () => {
    const rules = readText('firestore.rules');
    assert.ok(rules.includes('snapshotBodies'), 'Expected snapshotBodies match block');
    assert.ok(
      /match\s+\/snapshotBodies\/\{[^}]+\}[\s\S]*allow\s+delete/.test(rules),
      'Expected explicit delete rule for snapshotBodies',
    );
    assert.ok(
      /match\s+\/snapshotBodies\/\{[^}]+\}[\s\S]*allow\s+update\s*:\s*if\s+false/.test(rules) ||
        !/match\s+\/snapshotBodies\/\{[^}]+\}[\s\S]*allow\s+update/.test(rules),
      'snapshotBodies should remain immutable (no open update)',
    );
  });

  suite.test('FIRESTORE_LIMITS enforce bounded pagination and batch sizes for quota safety', () => {
    assert.ok(FIRESTORE_LIMITS.PROJECTS_PAGE <= 25);
    assert.ok(FIRESTORE_LIMITS.MESSAGES_PAGE <= 50);
    assert.ok(FIRESTORE_LIMITS.SNAPSHOTS_PAGE <= 30);
    assert.ok(FIRESTORE_LIMITS.BATCH_MAX_OPS <= 450);
    assert.ok(FIRESTORE_LIMITS.DELETE_CHUNK_DOCS <= 250);
    assert.ok(FIRESTORE_LIMITS.HTML_MAX <= 500000);
  });

  suite.test('cloudStore messages payload strictly matches Firestore hasOnly whitelist', () => {
    const cloudSrc = readText('src/services/persistence/cloudStore.ts');
    const msgWriteMatch = /batch\.set\(msgRef,\s*\{([\s\S]*?)\}\)/.exec(cloudSrc);
    assert.ok(msgWriteMatch, 'Expected batch.set(msgRef, ...) in cloudStore.ts');
    assert.ok(!msgWriteMatch[1].includes('intent'), 'Client-only intent must never be written to Firestore messages');
    assert.ok(msgWriteMatch[1].includes('ownerId'), 'Expected ownerId on message doc');
    assert.ok(msgWriteMatch[1].includes('content'), 'Expected content on message doc');
  });

  suite.test('new snapshot metadata creates forbid inline html while legacy updates stay bounded', () => {
    const rules = readText('firestore.rules');
    const createFn = /function\s+isValidSnapshotCreate\b[\s\S]*?\n    \}/.exec(rules);
    assert.ok(createFn, 'Expected isValidSnapshotCreate helper in firestore.rules');
    assert.ok(
      !createFn[0].includes("'html'"),
      'isValidSnapshotCreate must forbid inline html on new snapshot metadata documents',
    );
    assert.ok(
      /match\s+\/snapshots\/\{snapshotId\}[\s\S]*?allow\s+create:[\s\S]*?isValidSnapshotCreate\(/.test(rules),
      'snapshots allow create must validate via isValidSnapshotCreate',
    );
    assert.ok(
      /match\s+\/snapshots\/\{snapshotId\}[\s\S]*?allow\s+update:[\s\S]*?affectedKeys\(\)\.hasOnly\(\['pinned',\s*'prompt'\]\)/.test(rules),
      'snapshots allow update must stay restricted to pinned and prompt',
    );
  });

  suite.test('drafts block listing and projects stay strictly owner-only even when isPublic is true', () => {
    const rules = readText('firestore.rules');
    assert.ok(
      /match\s+\/users\/\{userId\}\/drafts\/\{draftId\}[\s\S]*?allow\s+list\s*:\s*if\s+false;/.test(rules),
      'drafts must explicitly deny listing',
    );
    const projectsBlock = /match\s+\/users\/\{userId\}\/projects\/\{projectId\}\s*\{([\s\S]*?)match\s+\/messages/.exec(rules);
    assert.ok(projectsBlock, 'Expected projects match block');
    assert.ok(
      !/resource\.data\.isPublic\s*==\s*true|existing\(\)\.isPublic\s*==\s*true/.test(projectsBlock[1]),
      'isPublic must not open project read access beyond the verified owner',
    );
    assert.ok(
      /allow\s+get:[\s\S]*?isVerifiedOwner\(userId\)[\s\S]*?existing\(\)\.ownerId\s*==\s*request\.auth\.uid/.test(projectsBlock[1]),
      'projects allow get must enforce verified ownership',
    );
    assert.ok(
      /allow\s+list:[\s\S]*?isVerifiedOwner\(userId\)[\s\S]*?resource\.data\.ownerId\s*==\s*request\.auth\.uid/.test(projectsBlock[1]),
      'projects allow list must enforce verified ownership',
    );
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

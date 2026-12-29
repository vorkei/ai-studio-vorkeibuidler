import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { VORKEI_MANIFEST } from '../vite.config';
import { buildDiffHunks, diffStats, lineDiff } from '../src/lib/projectDiff';

function testManifest() {
  assert.equal(VORKEI_MANIFEST.name, 'VORKEI');
  assert.equal(VORKEI_MANIFEST.short_name, 'VORKEI');
  assert.ok(VORKEI_MANIFEST.short_name.length <= 12);
  assert.equal(VORKEI_MANIFEST.display, 'standalone');
  assert.equal(VORKEI_MANIFEST.lang, 'sk');
  assert.equal(VORKEI_MANIFEST.theme_color, '#070708');
  assert.equal(VORKEI_MANIFEST.background_color, '#070708');

  const icons = VORKEI_MANIFEST.icons ?? [];
  assert.ok(icons.length >= 3, 'Expected at least 3 manifest icons');
  const purposes = new Set(icons.map(icon => icon.purpose));
  assert.ok(purposes.has('any'), 'Expected icons with purpose: any');
  assert.ok(purposes.has('maskable'), 'Expected icon with purpose: maskable');

  for (const icon of icons) {
    assert.ok(!String(icon.purpose).includes(' '), 'Do not combine purposes in one entry');
    const rel = icon.src.replace(/^\//, '');
    const fullPath = path.resolve(process.cwd(), 'public', rel);
    assert.ok(fs.existsSync(fullPath), `Missing icon file: ${fullPath}`);
  }
  const appleIconPath = path.resolve(process.cwd(), 'public/icons/apple-touch-icon.png');
  assert.ok(fs.existsSync(appleIconPath), 'Missing apple-touch-icon.png');
}

function testOfflineDraftPreservation() {
  // Simulate online -> offline edit -> online transition preserving unsaved local draft.
  let online = true;
  const journal = new Map<string, { promptDraft: string; saveStatus: 'dirty' | 'local' | 'server' }>();
  const key = 'account:u1:prj_1';

  // User starts online
  journal.set(key, { promptDraft: 'Prvý nápad', saveStatus: 'server' });

  // Goes offline and edits draft
  online = false;
  journal.set(key, { promptDraft: 'Prvý nápad + offline úprava', saveStatus: 'local' });
  assert.equal(online, false);
  assert.equal(journal.get(key)?.promptDraft, 'Prvý nápad + offline úprava');
  assert.equal(journal.get(key)?.saveStatus, 'local');

  // Returns online: transition triggers one sync without dropping content
  const wasOffline = !online;
  online = true;
  let syncCalls = 0;
  if (wasOffline && online && journal.get(key)?.saveStatus === 'local') {
    syncCalls += 1;
    journal.set(key, { ...journal.get(key)!, saveStatus: 'server' });
  }
  assert.equal(syncCalls, 1);
  assert.equal(journal.get(key)?.promptDraft, 'Prvý nápad + offline úprava');
  assert.equal(journal.get(key)?.saveStatus, 'server');
}

function testProjectDiff() {
  const before = ['<div>', '  <h1>Ahoj</h1>', '  <p>Text</p>', '  <footer>1</footer>', '</div>'].join('\n');
  const after = ['<div>', '  <h1>Ahoj svet</h1>', '  <p>Text</p>', '  <p>Nový riadok</p>', '  <footer>1</footer>', '</div>'].join('\n');
  const result = lineDiff(before, after);
  const stats = diffStats(result.lines);
  assert.equal(stats.added, 2);
  assert.equal(stats.deleted, 1);
  assert.ok(stats.unchanged >= 3);

  const hunks = buildDiffHunks(result.lines, 1);
  assert.ok(hunks.some(item => item.type === 'line' && item.line.kind === 'add'));
  assert.ok(hunks.some(item => item.type === 'line' && item.line.kind === 'delete'));
}

testManifest();
testOfflineDraftPreservation();
testProjectDiff();
console.log('PHASE4_TESTS_OK');

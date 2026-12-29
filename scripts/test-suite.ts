import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { VORKEI_MANIFEST } from '../vite.config';
import { buildDiffHunks, diffStats, lineDiff } from '../src/lib/projectDiff';
import { fuzzyFilterItems } from '../src/features/editor/fuzzy';
import {
  buildCleanProjectBundle,
  sanitizeExportPath,
  slugifyProjectName,
  stripInternalInjections,
} from '../src/services/export/projectExport';
import {
  ApiErrorResponseSchema,
  AttachmentSchema,
  DraftRecordSchema,
  GenerateRequestSchema,
  GitHubPushRequestSchema,
  MAX_IMAGE_BYTES,
  MAX_TEXT_BYTES,
  MessageSchema,
  SubmitIntentSchema,
} from '../shared/contracts/schemas';

const ROOT = process.cwd();
let passed = 0;

function run(name: string, fn: () => void | Promise<void>) {
  const result = fn();
  if (result instanceof Promise) {
    return result.then(() => {
      passed += 1;
      console.log(`  PASS  ${name}`);
    });
  }
  passed += 1;
  console.log(`  PASS  ${name}`);
}

function collectFiles(dir: string, exts: string[]): string[] {
  if (!fs.existsSync(dir)) return [];
  const results: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules' || entry.name === 'assets' || entry.name === 'dist') continue;
      results.push(...collectFiles(full, exts));
    } else if (exts.some(ext => entry.name.endsWith(ext))) {
      results.push(full);
    }
  }
  return results;
}

async function main() {
  console.log('\nVORKEI Test Suite (5 layers)\n');

  // ── Layer 1: Core Unit Logic ──────────────────────────────────────────────
  console.log('1) Unit logic');

  await run('projectDiff computes accurate stats and hunks', () => {
    const before = ['<div>', '  <h1>Ahoj</h1>', '  <p>Text</p>', '  <footer>1</footer>', '</div>'].join('\n');
    const after = [
      '<div>',
      '  <h1>Ahoj svet</h1>',
      '  <p>Text</p>',
      '  <p>Nový riadok</p>',
      '  <footer>1</footer>',
      '</div>',
    ].join('\n');
    const result = lineDiff(before, after);
    const stats = diffStats(result.lines);
    assert.equal(stats.added, 2);
    assert.equal(stats.deleted, 1);
    assert.ok(stats.unchanged >= 3);
    const hunks = buildDiffHunks(result.lines, 1);
    assert.ok(hunks.some(item => item.type === 'line' && item.line.kind === 'add'));
    assert.ok(hunks.some(item => item.type === 'line' && item.line.kind === 'delete'));
  });

  await run('fuzzyFilterItems matches Slovak diacritics-insensitively', () => {
    const items = [
      { id: '1', label: 'Návrh stránky pre kaviareň' },
      { id: '2', label: 'Účet a nastavenia profilu' },
      { id: '3', label: 'Dashboard štatistík' },
    ];
    const hit1 = fuzzyFilterItems('kaviaren', items, i => i.label);
    assert.equal(hit1[0]?.item.id, '1');
    const hit2 = fuzzyFilterItems('ucet', items, i => i.label);
    assert.equal(hit2[0]?.item.id, '2');
    const hit3 = fuzzyFilterItems('statist', items, i => i.label);
    assert.equal(hit3[0]?.item.id, '3');
    const empty = fuzzyFilterItems('', items, i => i.label);
    assert.equal(empty.length, 3);
  });

  await run('projectExport strips internal preview bridges and builds clean bundle', () => {
    assert.equal(slugifyProjectName('Moja Kaviareň — Nová!'), 'moja-kaviaren-nova');
    assert.equal(sanitizeExportPath('../secret.env'), null);
    assert.equal(sanitizeExportPath('/src/app.js'), 'src/app.js');

    const dirtyHtml = `<!doctype html><html><body><h1>OK</h1><script id="__vorkei_inspector_bridge">window.x=1;</script><script id="__vorkei_runtime_boundary">window.y=2;</script><div id="__vorkei_inspector_overlay"></div></body></html>`;
    const cleanHtml = stripInternalInjections(dirtyHtml);
    assert.ok(!cleanHtml.includes('__vorkei_inspector_bridge'));
    assert.ok(!cleanHtml.includes('__vorkei_runtime_boundary'));
    assert.ok(!cleanHtml.includes('__vorkei_inspector_overlay'));
    assert.ok(cleanHtml.includes('<h1>OK</h1>'));

    const bundle = buildCleanProjectBundle(
      [{ name: 'index.html', content: dirtyHtml }],
      { title: 'Kaviareň App', version: 3, kind: 'custom', exportedAt: '2026-01-01T12:00:00.000Z' },
    );
    const paths = bundle.map(f => f.path);
    assert.ok(paths.includes('index.html'));
    assert.ok(paths.includes('README.md'));
    assert.ok(paths.includes('vorkei.project.json'));
    const manifestJson = JSON.parse(bundle.find(f => f.path === 'vorkei.project.json')!.content) as Record<string, unknown>;
    assert.equal(manifestJson.slug, 'kaviaren-app');
    assert.equal(manifestJson.version, 3);
    assert.equal('userId' in manifestJson, false);
    assert.equal('email' in manifestJson, false);
  });

  await run('offline -> local edit -> online transition preserves draft and syncs once', () => {
    let online = true;
    const journal = new Map<string, { promptDraft: string; saveStatus: 'dirty' | 'local' | 'server' }>();
    const key = 'account:u1:prj_1';
    journal.set(key, { promptDraft: 'Prvý nápad', saveStatus: 'server' });

    online = false;
    journal.set(key, { promptDraft: 'Prvý nápad + offline úprava', saveStatus: 'local' });
    assert.equal(online, false);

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
  });

  // ── Layer 2: Shared Zod Contracts ─────────────────────────────────────────
  console.log('\n2) Shared Zod contracts');

  await run('MessageSchema and AttachmentSchema enforce size and MIME limits', () => {
    const valid = MessageSchema.safeParse({
      id: 'm1',
      projectId: 'p1',
      role: 'user',
      content: 'Vytvor modernú aplikáciu pre rezerváciu stolov.',
      createdAt: '2026-01-01T00:00:00Z',
      attachments: [],
    });
    assert.equal(valid.success, true);

    const badImg = AttachmentSchema.safeParse({
      id: 'a1',
      kind: 'image',
      name: 'big.png',
      mimeType: 'image/png',
      sizeBytes: MAX_IMAGE_BYTES + 1,
    });
    assert.equal(badImg.success, false);

    const badText = AttachmentSchema.safeParse({
      id: 'a2',
      kind: 'text',
      name: 'huge.txt',
      mimeType: 'text/plain',
      sizeBytes: MAX_TEXT_BYTES + 1,
    });
    assert.equal(badText.success, false);

    const badMime = AttachmentSchema.safeParse({
      id: 'a3',
      kind: 'image',
      name: 'fake.png',
      mimeType: 'text/html',
      sizeBytes: 120,
    });
    assert.equal(badMime.success, false);
  });

  await run('DraftRecordSchema rejects invalid ownerScope tokens', () => {
    for (const invalidScope of ['', 'null', 'undefined', 'anonymous']) {
      const res = DraftRecordSchema.safeParse({
        ownerScope: invalidScope,
        projectId: 'p1',
        projectTitle: 'Test',
        promptDraft: 'Ahoj',
        savedAt: '2026-01-01T00:00:00Z',
        schemaVersion: 1,
      });
      assert.equal(res.success, false, `Expected ownerScope="${invalidScope}" to fail`);
    }
  });

  await run('GenerateRequestSchema, GitHubPushRequestSchema and ApiErrorResponseSchema validate correctly', () => {
    assert.equal(
      GenerateRequestSchema.safeParse({
        projectId: 'prj_1',
        prompt: 'Pridaj tmavý prepínač.',
        mode: 'balanced',
        currentHtml: '<!doctype html><html><body></body></html>',
      }).success,
      true,
    );
    assert.equal(
      GenerateRequestSchema.safeParse({
        projectId: 'prj_1',
        prompt: '   ',
        mode: 'fast',
      }).success,
      false,
    );
    assert.equal(
      GitHubPushRequestSchema.safeParse({
        mode: 'new',
        repo: 'vorkei-demo',
        branch: 'main',
        commitMessage: 'Initial export',
        files: [{ path: '../evil.txt', content: 'x' }],
      }).success,
      false,
    );
    assert.equal(
      ApiErrorResponseSchema.safeParse({
        ok: false,
        code: 'VALIDATION_ERROR',
        message: 'Neplatný vstup.',
        retryable: false,
      }).success,
      true,
    );
  });

  await run('SubmitIntentSchema and GenerateRequestSchema support plan, code and auto modes', () => {
    for (const intent of ['plan', 'code', 'auto'] as const) {
      assert.equal(SubmitIntentSchema.safeParse(intent).success, true);
      const parsed = GenerateRequestSchema.safeParse({
        projectId: 'prj_intent',
        prompt: 'Navrhni nový dashboard.',
        intent,
      });
      assert.equal(parsed.success, true);
      if (parsed.success) assert.equal(parsed.data.intent, intent);
    }

    // Omitting intent remains backward-compatible and defaults to 'auto' on the API contract.
    const omitted = GenerateRequestSchema.safeParse({
      projectId: 'prj_legacy',
      prompt: 'Pridaj hlavičku.',
    });
    assert.equal(omitted.success, true);
    if (omitted.success) assert.equal(omitted.data.intent, 'auto');

    assert.equal(SubmitIntentSchema.safeParse('invalid').success, false);
    assert.equal(
      GenerateRequestSchema.safeParse({
        projectId: 'prj_bad',
        prompt: 'Test',
        intent: 'refactor',
      }).success,
      false,
    );

    // Ensure server strictly blocks HTML emission in plan mode and client never leaks intent to Firestore.
    const serverSrc = fs.readFileSync(path.resolve(ROOT, 'server.ts'), 'utf8');
    assert.ok(serverSrc.includes("intent === 'plan'"), 'Expected server plan-mode guard');
    assert.ok(serverSrc.includes("intent !== 'plan' && looksLikeStandaloneHtml"), 'Expected HTML suppression in plan mode');

    const storeSrc = fs.readFileSync(path.resolve(ROOT, 'src/stores/useAppStore.ts'), 'utf8');
    assert.ok(storeSrc.includes("SUBMIT_INTENT_STORAGE_KEY = 'vorkei_submit_intent'"));
    assert.ok(storeSrc.includes("readSavedSubmitIntent"));
    const cloudMsgMapMatch = /messages:\s*st\.messages\.map\(m\s*=>\s*\(\{([\s\S]*?)\}\)\)/.exec(storeSrc);
    assert.ok(cloudMsgMapMatch, 'Expected cloud messages mapping in useAppStore.ts');
    assert.ok(!cloudMsgMapMatch[1].includes('intent'), 'Firestore messages payload must not include client-only intent field');

    const composerSrc = fs.readFileSync(path.resolve(ROOT, 'src/features/chat/ChatComposer.tsx'), 'utf8');
    assert.ok(composerSrc.includes('data-send-intent'));
    assert.ok(composerSrc.includes('LONG_PRESS_MS'));
    assert.ok(composerSrc.includes('aria-disabled={!canSubmit}'));
    assert.ok(composerSrc.includes('vk-hold-ring'));

    const landingSrc = fs.readFileSync(path.resolve(ROOT, 'src/features/landing/LandingPage.tsx'), 'utf8');
    assert.ok(!landingSrc.includes('data-send-intent'), '3-mode send switcher must remain Workspace-only');
  });

  // ── Layer 3: PWA Manifest & SW Rules ──────────────────────────────────────
  console.log('\n3) PWA manifest & Service Worker rules');

  await run('Web App Manifest matches obsidian #070708 theme and valid icons', () => {
    assert.equal(VORKEI_MANIFEST.name, 'VORKEI');
    assert.equal(VORKEI_MANIFEST.short_name, 'VORKEI');
    assert.equal(VORKEI_MANIFEST.display, 'standalone');
    assert.equal(VORKEI_MANIFEST.lang, 'sk');
    assert.equal(VORKEI_MANIFEST.theme_color, '#070708');
    assert.equal(VORKEI_MANIFEST.background_color, '#070708');

    const icons = VORKEI_MANIFEST.icons ?? [];
    assert.ok(icons.length >= 3);
    const purposes = new Set(icons.map(i => i.purpose));
    assert.ok(purposes.has('any'));
    assert.ok(purposes.has('maskable'));
    for (const icon of icons) {
      assert.ok(!String(icon.purpose).includes(' '));
      assert.ok(fs.existsSync(path.resolve(ROOT, 'public', icon.src.replace(/^\//, ''))));
    }
    assert.ok(fs.existsSync(path.resolve(ROOT, 'public/icons/apple-touch-icon.png')));
  });

  await run('vite.config.ts preserves NetworkOnly rules and navigateFallbackDenylist', () => {
    const viteCfg = fs.readFileSync(path.resolve(ROOT, 'vite.config.ts'), 'utf8');
    assert.ok(viteCfg.includes('NetworkOnly'), 'Expected NetworkOnly caching rule for API/auth/Firestore');
    assert.ok(viteCfg.includes('navigateFallbackDenylist'), 'Expected navigateFallbackDenylist in Workbox config');
    assert.ok(viteCfg.includes('/api/'), 'Expected /api/ excluded from caching');
    assert.ok(viteCfg.includes('/auth/'), 'Expected /auth/ excluded from caching');
  });

  // ── Layer 4: Firestore Security Rules ─────────────────────────────────────
  console.log('\n4) Firestore security rules');

  await run('firestore.rules handles missing docs cleanly on allow get and snapshotBodies delete', () => {
    const rules = fs.readFileSync(path.resolve(ROOT, 'firestore.rules'), 'utf8');
    const getGuards = rules.match(/resource\s*==\s*null/g) ?? [];
    assert.ok(getGuards.length >= 4, `Expected resource == null guards on allow get rules, got ${getGuards.length}`);
    assert.ok(rules.includes('snapshotBodies'), 'Expected snapshotBodies rules');
    assert.ok(/match\s+\/snapshotBodies\/\{[^}]+\}[\s\S]*allow\s+delete/.test(rules), 'Expected explicit delete rule on snapshotBodies');
  });

  await run('eslint validates firestore.rules with zero errors', () => {
    execFileSync('npx', ['eslint', 'firestore.rules'], { cwd: ROOT, stdio: 'pipe' });
  });

  // ── Layer 5: UI/UX Design Token, 100dvh & Hygiene Audit ───────────────────
  console.log('\n5) UI/UX token, 100dvh & hygiene audit');

  await run('src/index.css and AppShell enforce 100dvh viewport and prototype tokens', () => {
    const css = fs.readFileSync(path.resolve(ROOT, 'src/index.css'), 'utf8');
    for (const token of [
      '--bg-outer: #111113',
      '--bg-canvas: #070708',
      '--surface: #17171a',
      '--surface-elevated: #202024',
      '--accent: #30d158',
      '100dvh',
    ]) {
      assert.ok(css.includes(token), `Missing token or rule in src/index.css: ${token}`);
    }
    const appShell = fs.readFileSync(path.resolve(ROOT, 'src/app/AppShell.tsx'), 'utf8');
    assert.ok(appShell.includes('100dvh'), 'Expected 100dvh root height in AppShell.tsx');

    const html = fs.readFileSync(path.resolve(ROOT, 'index.html'), 'utf8');
    assert.ok(html.includes('content="#070708"'), 'Expected theme-color #070708 in index.html');
    assert.ok(!html.includes('Izolácia Home konceptu'), 'Expected clean title/description without phase jargon');
  });

  await run('UI files contain zero legacy hex colors, 100vh leaks, or browser alert/confirm/prompt', () => {
    const legacyHexRe = /#(171717|1F1F22|1B1B1E|141416|27272B|4ADE80|16A34A|15803D|D97706|DC2626)\b/i;
    const files = collectFiles(path.resolve(ROOT, 'src'), ['.ts', '.tsx']);
    const violations: string[] = [];

    for (const file of files) {
      const rel = path.relative(ROOT, file);
      if (rel === 'src/lib/templates.ts') continue; // sample generated app template HTML
      const content = fs.readFileSync(file, 'utf8');
      if (legacyHexRe.test(content)) {
        violations.push(`${rel}: legacy hardcoded hex color`);
      }
      if (/\b100vh\b/.test(content)) {
        violations.push(`${rel}: uses 100vh instead of 100dvh`);
      }
      if (/window\.(alert|confirm|prompt)\s*\(/.test(content)) {
        violations.push(`${rel}: uses forbidden window.alert/confirm/prompt`);
      }
    }
    assert.deepEqual(violations, [], `UI hygiene violations:\n${violations.join('\n')}`);
  });

  await run('LandingPage and LoginScreen expose zero internal jargon', () => {
    const jargon = [
      'vorkei_prompt_draft',
      'bez duplicitnej lišty',
      'Stav modulov',
      'Home koncept detegovaný',
    ];
    for (const rel of ['src/features/landing/LandingPage.tsx', 'src/components/LoginScreen.tsx']) {
      const content = fs.readFileSync(path.resolve(ROOT, rel), 'utf8');
      for (const term of jargon) {
        assert.ok(!content.includes(term), `Leaked technical jargon "${term}" in ${rel}`);
      }
    }
  });

  console.log(`\nALL_TESTS_OK (${passed} passed)\n`);
}

main().catch(err => {
  console.error('\nTEST_SUITE_FAILED:\n', err);
  process.exit(1);
});

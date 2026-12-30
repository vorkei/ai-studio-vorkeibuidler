import assert from 'node:assert/strict';
import path from 'node:path';
import {
  buildTimelineSummary,
  formatStepCountSk,
} from '../../src/features/chat/ActivityTimeline';
import { ROOT, collectFiles, createSuite, isDirectRun, readText } from './helpers';

const LEGACY_HEXES = [
  '#171717',
  '#1F1F22',
  '#1B1B1E',
  '#141416',
  '#27272B',
  '#4ADE80',
  '#16A34A',
  '#15803D',
  '#D97706',
  '#DC2626',
];

export async function runUiTests() {
  const suite = createSuite('ui');

  suite.test('global CSS, AppShell and OAuth callback enforce obsidian tokens and 100dvh', () => {
    const css = readText('src/index.css');
    assert.ok(css.includes('#070708'), 'Expected obsidian #070708 token in index.css');
    assert.ok(css.includes('100dvh'), 'Expected 100dvh viewport sizing in index.css');

    const shell = readText('src/app/AppShell.tsx');
    assert.ok(shell.includes('100dvh'), 'Expected 100dvh in AppShell.tsx');

    const oauthHtml = readText('server/oauthHelpers.ts');
    assert.ok(oauthHtml.includes('#070708'), 'Expected #070708 in renderOAuthCallbackHtml');
    assert.ok(oauthHtml.includes('100dvh'), 'Expected 100dvh in renderOAuthCallbackHtml');
  });

  suite.test('zero legacy hex colors and zero 100vh remain in src/ or server/oauthHelpers.ts', () => {
    const files = [
      ...collectFiles(path.join(ROOT, 'src'), ['.ts', '.tsx', '.css']).filter(
        f => !f.endsWith(`${path.sep}lib${path.sep}templates.ts`),
      ),
      path.join(ROOT, 'server', 'oauthHelpers.ts'),
    ];
    for (const file of files) {
      const rel = path.relative(ROOT, file);
      const content = readText(rel);
      const upper = content.toUpperCase();
      for (const hex of LEGACY_HEXES) {
        assert.ok(!upper.includes(hex.toUpperCase()), `Legacy color ${hex} found in ${rel}`);
      }
      assert.ok(!/\b100vh\b/.test(content), `Legacy 100vh unit found in ${rel}`);
    }
  });

  suite.test('F6: colours, type, spacing, radii and motion come only from the tokens in index.css', () => {
    const css = readText('src/index.css');
    assert.equal([...css.matchAll(/^\s*--text-[a-z]+:/gm)].length, 6, 'There are six sizes of text');
    const forbidden: Array<[string, RegExp]> = [
      ['size of text', /\btext-\[[\d.]+(px|rem)\]/],
      ['radius', /\brounded(-[a-z]+)?-\[/],
      ['spacing outside the 4 px grid', /(?<![\w-])-?(p|m|gap|space)([trblxy]|-[xy])?-(\d+\.5\b|\[\d)/],
      ['colour', /#[0-9a-fA-F]{6}\b|\b(bg|text|border|ring|fill|stroke)-(white|black)\b/],
      ['variable written by hand', /-\[var\(--/],
      ['length of a transition', /\bduration-(\d|\[)|\btransition(-all|-colors)?(?=[\s"'`])/],
    ];
    const problems: string[] = [];
    for (const file of collectFiles(path.join(ROOT, 'src'), ['.tsx'])) {
      const rel = path.relative(ROOT, file);
      const lines = readText(rel).split('\n');
      // The mark of Google keeps its own colours.
      lines.forEach((line, i) => {
        if (/^\s*(\/\/|\*|\/\*)|fill="#(4285F4|34A853|FBBC05|EA4335)"/.test(line)) return;
        for (const [what, pattern] of forbidden) if (pattern.test(line)) problems.push(`${rel}:${i + 1} ${what}`);
      });
    }
    assert.deepEqual(problems, []);
  });

  suite.test('LandingPage and LoginScreen contain no internal jargon and omit 3-mode switcher', () => {
    const landing = readText('src/features/landing/LandingPage.tsx');
    const login = readText('src/components/LoginScreen.tsx');
    const bannedJargon = ['Firestore', 'Gemini', 'OpenAPI', 'Zod', 'SSE', 'OAuth nonce', 'localStorage'];

    for (const word of bannedJargon) {
      assert.ok(!landing.includes(word), `Internal term "${word}" leaked into LandingPage.tsx`);
      assert.ok(!login.includes(word), `Internal term "${word}" leaked into LoginScreen.tsx`);
    }
    assert.ok(!landing.includes('data-send-intent'), '3-mode switcher must stay Workspace-only');
  });

  suite.test('3-mode ChatComposer enforces long-press, offline draft guard and menu keyboard navigation', () => {
    const composer = readText('src/features/chat/ChatComposer.tsx');
    assert.ok(composer.includes('data-send-intent'));
    assert.ok(composer.includes('LONG_PRESS_MS'));
    assert.ok(composer.includes('aria-disabled={!canSubmit}'));
    assert.ok(composer.includes('vk-hold-ring'));
    assert.ok(composer.includes('navigator.onLine === false'));
    assert.ok(composer.includes('Bez pripojenia sa správa neodoslala'));
    const menu = readText('src/components/ui/Menu.tsx');
    for (const key of ['ArrowDown', 'ArrowUp', 'Home', 'End']) assert.ok(menu.includes(`${key}: `), `The menu must move by ${key}`);
    assert.ok(composer.includes('<Menu'), 'The send menu must use the shared menu');
  });

  suite.test('MessagesList, EditorDashboard, TopBar and useAppStore preserve core UX and sync invariants', () => {
    const messagesList = readText('src/features/chat/MessagesList.tsx');
    assert.ok(messagesList.includes('Vygenerovať kód'), 'Expected inline CTA on completed plan messages');

    const editor = readText('src/features/editor/EditorDashboard.tsx');
    assert.ok(editor.includes('beforeunload'), 'Expected beforeunload guard for unsaved editor edits');
    assert.ok(editor.includes('if (commitEdits()) run()'), 'Expected unsaved guard to gate pending action');

    const topBar = readText('src/components/TopBar.tsx');
    assert.ok(topBar.includes('Offline'), 'Expected Offline status indicator in TopBar');
    assert.ok(topBar.includes('lokálne'), 'Expected local-save notice when offline in TopBar');

    const store = readText('src/stores/useAppStore.ts');
    assert.ok(
      store.includes('Client-only intent metadata (never written to Firestore messages doc)'),
      'Expected explicit documentation keeping intent client-only in useAppStore.ts',
    );
    const cloudStore = readText('src/services/persistence/cloudStore.ts');
    const msgWrite = /batch\.set\(msgRef,\s*\{([\s\S]*?)\}\)/.exec(cloudStore);
    assert.ok(msgWrite && !msgWrite[1].includes('intent'), 'Cloud message persistence must omit client-only intent');
    assert.ok(msgWrite && !msgWrite[1].includes('steps'), 'Cloud message persistence must omit client-only steps');
  });

  suite.test('ActivityTimeline follows Slovak declension, auto-collapse, accessibility and obsidian design', () => {
    assert.equal(formatStepCountSk(1), '1 krok');
    assert.equal(formatStepCountSk(3), '3 kroky');
    assert.equal(formatStepCountSk(5), '5 krokov');

    assert.equal(
      buildTimelineSummary(
        [{ id: 't1', kind: 'thought', title: 'Myšlienka', status: 'running', startedAt: 0 }],
        true,
        '4 s',
      ),
      'Uvažujem a pracujem… · 4 s',
    );
    assert.equal(
      buildTimelineSummary(
        [
          { id: 'c1', kind: 'context', title: 'Kontext', status: 'done', startedAt: 0, endedAt: 1000 },
          { id: 't1', kind: 'thought', title: 'Myšlienka', status: 'done', startedAt: 1000, endedAt: 4000 },
        ],
        false,
        '4 s',
      ),
      '2 kroky a uvažovanie · 4 s',
    );
    assert.equal(
      buildTimelineSummary(
        [{ id: 's1', kind: 'status', title: 'Generovanie zastavené', status: 'done', startedAt: 0, endedAt: 1000 }],
        false,
        '1 s',
      ),
      'Zastavené · 1 krok',
    );

    const timeline = readText('src/features/chat/ActivityTimeline.tsx');
    assert.ok(timeline.includes('aria-expanded={expanded}'));
    assert.ok(timeline.includes('aria-controls={panelId}'));
    assert.ok(timeline.includes('role="region"'));
    assert.ok(timeline.includes('tabular-nums'));
    assert.ok(timeline.includes('setExpanded(false)'));
    assert.ok(timeline.includes('data-activity-timeline'));
    assert.ok(timeline.includes('hasThoughts'));

    const messagesList = readText('src/features/chat/MessagesList.tsx');
    assert.ok(messagesList.indexOf('<ActivityTimeline') < messagesList.indexOf('<StreamingMarkdown'));

    const store = readText('src/stores/useAppStore.ts');
    assert.ok(store.includes('id: turn.id || uid()'), 'Local restore must preserve message IDs for activity cache lookup');
    assert.ok(store.includes('attachCachedActivity(\n        restored.project.id,'), 'Local restore must hydrate cached activity timelines');
    assert.ok(store.includes('const hydratedOlder = attachCachedActivity('), 'loadOlderMessages must hydrate cached activity timelines');
  });

  suite.test('persistNow avoids stale closure writes, defers draft clearing, surfaces warnings and AppShell lazy-loads views', () => {
    const store = readText('src/stores/useAppStore.ts');
    assert.ok(
      store.includes('const current = get();'),
      'persistNow must re-read fresh state after awaiting previous write',
    );
    assert.ok(
      store.includes('if (shouldClearDraft) {\n              clearHomeDraftOnNextSave = false;'),
      'clearHomeDraftOnNextSave must be cleared only after cloudResult.ok',
    );
    assert.ok(store.includes('cloudSyncPendingProjects.add(current.projectId)'));
    assert.ok(store.includes('get().toast(cloudResult.message'), 'What the cloud refused must be announced');
    assert.ok(store.includes('checkpointFailureWarned'));

    const cloudStore = readText('src/services/persistence/cloudStore.ts');
    assert.ok(!cloudStore.includes('_MAX);\n      if (!content)'), 'Messages must never be shortened');
    assert.ok(cloudStore.includes("tooBig.push('jedna správa')"));

    const shell = readText('src/app/AppShell.tsx');
    assert.ok(shell.includes('lazy(() =>'));
    assert.ok(shell.includes('hasPendingCloudSync(st.projectId)'));

    const workspace = readText('src/features/workspace/Workspace.tsx');
    assert.ok(workspace.includes("import('../../components/ExportSheet')"));

    const editor = readText('src/features/editor/EditorDashboard.tsx');
    assert.ok(editor.includes("import('../../components/ExportSheet')"));
  });

  return suite.run();
}

if (isDirectRun(import.meta.url)) {
  void runUiTests();
}

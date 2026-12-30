import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  ActivityStepSchema,
  ApiErrorResponseSchema,
  AttachmentSchema,
  CONTRACT_VERSION,
  DraftRecordSchema,
  GenerateStreamEventSchema,
  GitHubPushRequestSchema,
  MAX_ACTIVITY_DETAIL_LENGTH,
  GenerateRequestSchema,
  MAX_GENERATE_BODY_BYTES,
  MAX_IMAGE_BYTES,
  base64Length,
  checkAttachments,
  MAX_MESSAGE_CONTENT_LENGTH,
  MAX_TEXT_BYTES,
  MessageSchema,
  SubmitIntentSchema,
} from '../../shared/contracts/schemas';
import { ROOT, createSuite, isDirectRun } from './helpers';

export async function runContractsTests() {
  const suite = createSuite('contracts');

  suite.test('MessageSchema and AttachmentSchema enforce lengths, sizes and MIME rules', () => {
    assert.equal(
      MessageSchema.safeParse({
        id: 'm1',
        projectId: 'p1',
        role: 'user',
        content: 'Vytvor rezervačný systém.',
        createdAt: '2026-01-01T00:00:00Z',
        attachments: [],
      }).success,
      true,
    );

    assert.equal(
      MessageSchema.safeParse({
        id: 'm2',
        projectId: 'p1',
        role: 'user',
        content: 'x'.repeat(MAX_MESSAGE_CONTENT_LENGTH + 1),
        createdAt: '2026-01-01T00:00:00Z',
      }).success,
      false,
    );

    assert.equal(
      AttachmentSchema.safeParse({
        id: 'a1',
        kind: 'image',
        name: 'big.png',
        mimeType: 'image/png',
        sizeBytes: MAX_IMAGE_BYTES + 1,
      }).success,
      false,
    );

    assert.equal(
      AttachmentSchema.safeParse({
        id: 'a2',
        kind: 'text',
        name: 'huge.txt',
        mimeType: 'text/plain',
        sizeBytes: MAX_TEXT_BYTES + 1,
      }).success,
      false,
    );

    assert.equal(
      AttachmentSchema.safeParse({
        id: 'a3',
        kind: 'image',
        name: 'fake.png',
        mimeType: 'text/html',
        sizeBytes: 120,
      }).success,
      false,
    );
  });

  suite.test('DraftRecordSchema rejects invalid ownerScope tokens', () => {
    for (const invalidScope of ['', 'null', 'undefined', 'none', 'anonymous']) {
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

  suite.test('SubmitIntentSchema and GenerateRequestSchema validate all 3 modes and legacy default', () => {
    for (const intent of ['plan', 'code', 'auto'] as const) {
      assert.equal(SubmitIntentSchema.safeParse(intent).success, true);
      const parsed = GenerateRequestSchema.safeParse({
        projectId: 'prj_1',
        prompt: 'Navrhni moderný dashboard.',
        intent,
      });
      assert.equal(parsed.success, true);
      if (parsed.success) assert.equal(parsed.data.intent, intent);
    }

    const legacy = GenerateRequestSchema.safeParse({
      projectId: 'prj_legacy',
      prompt: 'Pridaj hlavičku.',
    });
    assert.equal(legacy.success, true);
    if (legacy.success) assert.equal(legacy.data.intent, 'auto');

    assert.equal(SubmitIntentSchema.safeParse('invalid').success, false);
    assert.equal(
      GenerateRequestSchema.safeParse({ projectId: 'p1', prompt: '   ', mode: 'fast' }).success,
      false,
    );
  });

  suite.test('GenerateStreamEventSchema and ApiErrorResponseSchema validate discriminated unions', () => {
    assert.equal(GenerateStreamEventSchema.safeParse({ type: 'phase', phase: 'text' }).success, true);
    assert.equal(
      GenerateStreamEventSchema.safeParse({ type: 'thought', stepId: 'thought_1', delta: 'Analyzujem zadanie…' }).success,
      true,
    );
    assert.equal(
      GenerateStreamEventSchema.safeParse({ type: 'thought', stepId: 'thought_1', delta: '', done: true }).success,
      true,
    );
    assert.equal(
      ActivityStepSchema.safeParse({
        id: 'thought_1',
        kind: 'thought',
        title: 'Myšlienka',
        detail: 'Zachovám existujúcu hlavičku.',
        status: 'done',
        startedAt: 1000,
        endedAt: 2500,
      }).success,
      true,
    );
    assert.equal(
      ActivityStepSchema.safeParse({
        id: 'bad',
        kind: 'thought',
        title: 'Myšlienka',
        detail: 'x'.repeat(MAX_ACTIVITY_DETAIL_LENGTH + 1),
        status: 'done',
        startedAt: 1000,
      }).success,
      false,
    );
    assert.equal(GenerateStreamEventSchema.safeParse({ type: 'text', delta: 'Ahoj' }).success, true);
    assert.equal(
      GenerateStreamEventSchema.safeParse({ type: 'done', hasHtml: false, summary: 'Plán hotový.' }).success,
      true,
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
    assert.equal(GenerateStreamEventSchema.safeParse({ type: 'unknown' }).success, false);
  });

  suite.test('GitHubPushRequestSchema blocks traversal paths and unsafe branch names', () => {
    for (const badPath of ['../secret.env', '/etc/passwd', 'a\\b.txt', 'dir/../x.ts']) {
      const res = GitHubPushRequestSchema.safeParse({
        mode: 'new',
        repo: 'vorkei-demo',
        branch: 'main',
        commitMessage: 'Init',
        files: [{ path: badPath, content: 'x' }],
      });
      assert.equal(res.success, false, `Expected path "${badPath}" to fail`);
    }

    for (const badBranch of ['-bad', 'a..b', 'main.lock', 'refs @{0}', 'bad branch']) {
      const res = GitHubPushRequestSchema.safeParse({
        mode: 'new',
        repo: 'vorkei-demo',
        branch: badBranch,
        commitMessage: 'Init',
        files: [{ path: 'index.html', content: '<h1>OK</h1>' }],
      });
      assert.equal(res.success, false, `Expected branch "${badBranch}" to fail`);
    }

    const existingWithoutOwner = GitHubPushRequestSchema.safeParse({
      mode: 'existing',
      repo: 'vorkei-demo',
      branch: 'main',
      commitMessage: 'Update',
      files: [{ path: 'index.html', content: '<h1>OK</h1>' }],
    });
    assert.equal(existingWithoutOwner.success, false);
  });

  suite.test(`OpenAPI contract export and compatibility check pass (v${CONTRACT_VERSION})`, () => {
    execFileSync('npx', ['tsx', 'scripts/export-openapi.ts'], { cwd: ROOT, stdio: 'pipe' });
    execFileSync('npx', ['tsx', 'scripts/check-contract-compat.ts'], { cwd: ROOT, stdio: 'pipe' });
  });

  suite.test('one set of attachment limits holds for the browser and the server', () => {
    const image = (bytes: number, claimed = bytes) => ({
      id: 'a',
      kind: 'image' as const,
      name: 'foto.png',
      mimeType: 'image/png',
      sizeBytes: claimed,
      dataBase64: Buffer.alloc(bytes).toString('base64'),
    });
    const MB = 1024 * 1024;
    const request = (attachments: unknown[]) =>
      GenerateRequestSchema.safeParse({ projectId: 'p', prompt: 'x', attachments });
    const message = (attachments: unknown[]) => request(attachments).error?.issues[0]?.message ?? '';

    for (const bytes of [1, 2, 3, 4, MAX_IMAGE_BYTES]) {
      assert.equal(Buffer.alloc(bytes).toString('base64').length, base64Length(bytes));
    }
    assert.ok(request([image(MAX_IMAGE_BYTES)]).success, 'obrázok presne na hranici');
    assert.match(message([image(MAX_IMAGE_BYTES + 1, 10)]), /5 MB/, 'nepravdivá veľkosť');
    assert.ok(request([image(5 * MB), image(5 * MB), image(2 * MB)]).success, 'spolu presne 12 MB');
    assert.match(message([image(5 * MB), image(5 * MB), image(2 * MB + 1)]), /12 MB/);
    assert.match(message(Array.from({ length: 11 }, () => image(1))), /najviac 10/);
    assert.match(message([{ ...image(1), mimeType: 'image/svg+xml' }]), /PNG/);
    assert.match(message([{ ...image(1), dataBase64: undefined }]), /nepodarilo/i);
    assert.match(message([{ ...image(1), dataBase64: '<svg>' }]), /nepodarilo/i);

    // The browser checks the same thing before it reads the files.
    const picked = { kind: 'image' as const, name: 'foto.png', mimeType: 'image/png', sizeBytes: 5 * MB };
    assert.equal(checkAttachments([picked, picked]), null);
    assert.match(checkAttachments([picked, picked, picked]) ?? '', /12 MB/);

    // The whole request has to fit into the 32 MiB that Cloud Run accepts.
    assert.ok(MAX_GENERATE_BODY_BYTES < 32 * MB);
    const fullest = JSON.stringify({
      projectId: 'p',
      prompt: 'ž'.repeat(8_000),
      approvedPlan: 'ž'.repeat(40_000),
      currentHtml: '"'.repeat(500_000),
      history: Array.from({ length: 20 }, () => ({ role: 'user', content: 'ž'.repeat(40_000) })),
      attachments: [image(5 * MB), image(5 * MB), image(2 * MB)],
    });
    assert.ok(Buffer.byteLength(fullest) < MAX_GENERATE_BODY_BYTES);
  });

  return suite.run();
}

if (isDirectRun(import.meta.url)) {
  void runContractsTests();
}

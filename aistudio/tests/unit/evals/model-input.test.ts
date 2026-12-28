import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { assertModelInputSafe, createModelInput, type FileHash, type ModelInput } from '../../../tools/evals/model-input';

const root = resolve(import.meta.dirname, '../../..');
const fixtures = join(root, 'tests/fixtures/evals');
const manifest = (id: string) => (JSON.parse(readFileSync(join(fixtures, id, 'fixture.json'), 'utf8')) as { files: FileHash[] }).files;

describe('model input privacy', () => {
  it('passes only prompt and project files, never cause, checks or reference', () => {
    const dataset = JSON.parse(readFileSync(join(root, 'server/evals/generation/cases.json'), 'utf8')) as { cases: { id: string; prompt: string; baseline: { cause?: string } | null; checks: { action: string; expect: string }[] }[] };
    const caseItem = dataset.cases.find(item => item.id === 'repair-2')!;
    const input = createModelInput(caseItem.prompt, join(root, 'tests/fixtures/evals/repair-2/project'), manifest('repair-2'));
    const reference = readFileSync(join(root, 'tests/fixtures/evals/repair-2/reference/src/useTimer.ts'), 'utf8');
    const secrets = [caseItem.baseline?.cause ?? '', ...caseItem.checks.flatMap(check => [check.action, check.expect]), reference];
    expect(() => assertModelInputSafe(input, secrets)).not.toThrow();
    expect(input.prompt).toBe(caseItem.prompt);
    expect(input.files.some(file => file.path === 'fixture.json')).toBe(false);
    expect(input.files.some(file => file.path.startsWith('reference/'))).toBe(false);
    expect(JSON.stringify(input)).not.toContain(caseItem.baseline?.cause);
    expect(JSON.stringify(input)).not.toContain(caseItem.checks[0].action);
  });

  it('excludes reference-alt and broken solutions and rejects their metadata keys', () => {
    const input = createModelInput('Pridaj filter', join(root, 'tests/fixtures/evals/edit-1/project'), manifest('edit-1'));
    const secrets = ['reference', 'reference-alt', 'broken', 'reference-buttons', 'reference-select-all'].map(folder => readFileSync(join(root, `tests/fixtures/evals/edit-1/${folder}/src/App.tsx`), 'utf8'));
    expect(() => assertModelInputSafe(input, secrets)).not.toThrow();
    expect(JSON.stringify(input)).not.toContain('Rezervačný prehľad');
    expect(JSON.stringify(input)).not.toContain('reservations.some(() => false)');
    for (const key of ['reference-alt', 'reference-buttons', 'broken', 'solutions', 'solutionFiles']) {
      const leaked = { prompt: 'p', files: [], [key]: { 'src/App.tsx': 'secret' } } as unknown as ModelInput;
      expect(() => assertModelInputSafe(leaked)).toThrow(/forbidden field/);
    }
  });

  it('rejects a leaked secret, model hints and forbidden metadata keys', () => {
    expect(() => assertModelInputSafe({ prompt: 'p', files: [{ path: 'App.tsx', content: 'secret-cause' }] }, ['secret-cause'])).toThrow(/protected/);
    expect(() => assertModelInputSafe({ prompt: 'p', files: [{ path: 'App.tsx', content: '<main data-testid="app-ready">' }] })).toThrow(/test marker/);
    const leaked = { prompt: 'p', files: [], baseline: { cause: 'secret' } } as unknown as ModelInput;
    expect(() => assertModelInputSafe(leaked)).toThrow(/forbidden field/);
  });
});

describe('public project files', () => {
  const canary = 'SYNTHETIC_CANARY_7f3a';
  const sha = (content: string | Buffer) => createHash('sha256').update(content).digest('hex');
  let directory: string;
  let project: string;
  let files: FileHash[];
  const write = (path: string, content: string | Buffer) => {
    const target = join(project, path);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, content);
    return { path, sha256: sha(content) };
  };
  /** The message may name the path and the reason, never the content. */
  const refusal = (list = files) => {
    try { createModelInput('p', project, list); } catch (error) { return String(error); }
    return 'ACCEPTED';
  };

  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), 'eval-input-'));
    project = join(directory, 'project');
    files = [write('index.html', '<h1>Web</h1>'), write('src/App.tsx', 'export const App = 1;\n'), write('hooks/index.ts', 'export {};\n')];
  });
  afterEach(() => rmSync(directory, { recursive: true, force: true }));

  it('accepts a valid project in a stable order', () => {
    expect(createModelInput('p', project, files).files.map(file => file.path)).toEqual(['hooks/index.ts', 'index.html', 'src/App.tsx']);
  });

  it.each([
    '.env', '.env.local', 'src/.env', 'credentials.json', 'src/credentials.json', 'server.pem', 'src/id_ed25519', 'notes.txt', 'README.md', '.gitignore',
    'src/data.sqlite', 'hooks/deep/index.ts', 'reference/answer.ts', 'src/reference/answer.ts', 'src/reference-alt/a.ts', 'src/broken/a.ts', 'src/solutions/a.ts',
  ])('refuses %s even when the manifest lists it', path => {
    files.push(write(path, canary));
    const message = refusal();
    expect(message).toContain('not allowed');
    expect(message).toContain(path);
    expect(message).not.toContain(canary);
  });

  it('refuses binary, oversize and secret content without repeating it', () => {
    for (const [content, reason] of [
      [Buffer.from([0x61, 0, 0x62]), 'not text'], [Buffer.from([0xff, 0xfe, 0x41]), 'not text'], ['a'.repeat(200_001), 'too large'],
      [`const key = 'ghp_${'A1b2'.repeat(6)}';`, 'secret'], [`-----BEGIN PRIVATE KEY-----\n${canary}`, 'secret'],
    ] as const) {
      const extra = write('src/extra.ts', content);
      const message = refusal([...files, extra]);
      expect(message).toContain(reason);
      expect(message).toContain('src/extra.ts');
      expect(message).not.toMatch(/ghp_|SYNTHETIC|aaaa/);
    }
  });

  it('refuses links to files, folders, loops and a linked project', () => {
    writeFileSync(join(directory, 'outside.ts'), canary);
    mkdirSync(join(directory, 'outside'));
    writeFileSync(join(directory, 'outside/a.ts'), canary);
    for (const target of [join(directory, 'outside.ts'), join(directory, 'outside'), project, join(project, 'src/App.tsx')]) {
      const link = join(project, 'src/link.ts');
      symlinkSync(target, link);
      const message = refusal([...files, { path: 'src/link.ts', sha256: sha(canary) }]);
      expect(message).toContain('link');
      expect(message).not.toContain(canary);
      rmSync(link);
    }
    symlinkSync(project, join(directory, 'linked'));
    expect(() => createModelInput('p', join(directory, 'linked'), files)).toThrow(/link/);
  });

  it('refuses a part of the solution in a public file, an extra file and a missing file', () => {
    write('src/App.tsx', `export const App = 1;\n// ${canary}\n`);
    expect(refusal()).toMatch(/src\/App\.tsx.*manifest/);
    expect(refusal()).not.toContain(canary);
    write('src/App.tsx', 'export const App = 1;\n');
    expect(refusal()).toBe('ACCEPTED');
    write('src/extra.ts', canary);
    expect(refusal()).toMatch(/src\/extra\.ts.*manifest/);
    rmSync(join(project, 'src/extra.ts'));
    expect(refusal([...files, { path: 'src/gone.ts', sha256: sha('') }])).toMatch(/src\/gone\.ts.*missing/);
    expect(refusal([])).not.toBe('ACCEPTED');
  });

  it('refuses too many files', () => {
    for (let index = 0; index < 40; index += 1) files.push(write(`src/f${index}.ts`, 'x'));
    expect(refusal()).toContain('too many files');
  });

  it('accepts all 40 fixtures with exactly the files in their manifest', () => {
    const ids = readdirSync(fixtures);
    expect(ids).toHaveLength(40);
    for (const id of ids) {
      const input = createModelInput('p', join(fixtures, id, 'project'), manifest(id));
      expect(input.files.map(file => ({ path: file.path, sha256: sha(file.content) })).sort((a, b) => a.path < b.path ? -1 : 1)).toEqual([...manifest(id)].sort((a, b) => a.path < b.path ? -1 : 1));
    }
  });
});

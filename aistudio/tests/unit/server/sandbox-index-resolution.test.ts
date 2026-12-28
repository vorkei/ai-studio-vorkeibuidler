// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { buildProject } from '../../../server/sandbox/builder';

// esbuild v .tsx zahodí nepoužité importy, preto každý import v testoch aj používame.
const base = [
  { path: 'index.html', content: '<!doctype html><html><body><div id="root"></div></body></html>' },
];
const project = (extra: Array<{ path: string; content: string }>, mainSource: string) => [
  ...base,
  { path: 'src/main.tsx', content: `${mainSource}\nexport const ok = true;\n` },
  ...extra,
];

describe('sandbox module resolution matches TypeScript Bundler rules', () => {
  it('resolves a directory import to index.ts', async () => {
    const r = await buildProject(project([
      { path: 'src/hooks/index.ts', content: 'export const useX = () => 1;\n' },
    ], "import { useX } from './hooks';\nexport const v = useX();"));
    expect(r.errors).toEqual([]);
    expect(r.ok).toBe(true);
  });

  it('resolves a directory import to index.jsx and index.js', async () => {
    const jsx = await buildProject(project([
      { path: 'src/components/index.jsx', content: 'export const C = 1;\n' },
    ], "import { C } from './components';\nexport const v = C;"));
    expect(jsx.errors).toEqual([]);
    expect(jsx.ok).toBe(true);
    const js = await buildProject(project([
      { path: 'src/util/index.js', content: 'export const u = 1;\n' },
    ], "import { u } from './util';\nexport const v = u;"));
    expect(js.errors).toEqual([]);
    expect(js.ok).toBe(true);
  });

  it('resolves "." from inside a directory to that directory index', async () => {
    const r = await buildProject(project([
      { path: 'src/hooks/index.ts', content: "export { a } from './a';\nexport { c } from './use';\n" },
      { path: 'src/hooks/a.ts', content: 'export const a = 1;\n' },
      { path: 'src/hooks/use.ts', content: "import { a } from '.';\nexport const c = a + 1;\n" },
    ], "import { c } from './hooks';\nexport const v = c;"));
    expect(r.errors).toEqual([]);
    expect(r.ok).toBe(true);
  });

  it('prefers a file over a directory with the same name', async () => {
    const r = await buildProject(project([
      { path: 'src/lib.ts', content: "export const which = 'file';\n" },
      { path: 'src/lib/index.ts', content: "export const which = 'dir';\n" },
    ], "import { which } from './lib';\nexport const v = which === 'file' ? 1 : (() => { throw new Error('wrong'); })();"));
    expect(r.errors).toEqual([]);
    expect(r.ok).toBe(true);
  });

  it('maps an import written with .js to the .ts source file', async () => {
    const r = await buildProject(project([
      { path: 'src/store.ts', content: 'export const s = 2;\n' },
    ], "import { s } from './store.js';\nexport const v = s;"));
    expect(r.errors).toEqual([]);
    expect(r.ok).toBe(true);
  });

  it('still refuses an import that leaves the project', async () => {
    const r = await buildProject(project([], "import { x } from '../../../etc/passwd';\nexport const v = x;"));
    expect(r.ok).toBe(false);
    expect(r.errors.length).toBeGreaterThan(0);
  });

  it('still reports a missing module when no candidate exists', async () => {
    const r = await buildProject(project([], "import { z } from './nope';\nexport const v = z;"));
    expect(r.ok).toBe(false);
    expect(r.errors.some(e => e.message.includes('modul nenájdený'))).toBe(true);
  });
});

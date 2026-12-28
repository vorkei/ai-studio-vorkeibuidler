// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { ensureAppDefaultExportAst, ensureStylesImportedAst } from '../../../server/agent/exportFix';
import type { GeneratedFile } from '../../../server/agent/schemas';

const f = (path: string, content: string): GeneratedFile => ({ path, content, action: 'create' });
const main = (body: string) => f('src/main.tsx', body);
const mainImport = "import App from './App';\nconst root = 1;\n";
const app = (src: string) => [main(mainImport), f('src/App.tsx', src)];
const appOf = (files: GeneratedFile[]) => files.find(x => x.path === 'src/App.tsx')!.content;
const mainOf = (files: GeneratedFile[]) => files.find(x => x.path === 'src/main.tsx')!.content;

describe('AST: default export App', () => {
  it('pomenovaný App bez default exportu dostane export default App', () => {
    const out = appOf(ensureAppDefaultExportAst(app('export function App(){ return null; }\n')));
    expect(out).toMatch(/export default App;\n$/);
  });
  it('export { App as default } sa nemení', () => {
    const src = 'function App(){ return null; }\nexport { App as default };\n';
    expect(appOf(ensureAppDefaultExportAst(app(src)))).toBe(src);
  });
  it('re-export default as Other nie je default export App: súbor sa doplní', () => {
    const src = "export { default as Other } from './Other';\nexport const App = () => null;\n";
    expect(appOf(ensureAppDefaultExportAst(app(src)))).toMatch(/export default App;\n$/);
  });
  it('App len importovaný (nie deklarovaný) sa nemení', () => {
    const src = "import { App } from './Inner';\nexport const x = 1;\n";
    expect(appOf(ensureAppDefaultExportAst(app(src)))).toBe(src);
  });
  it('zakomentovaný export default sa nerátа ako export', () => {
    const src = '// export default function App(){}\nconst App = () => null;\n';
    expect(appOf(ensureAppDefaultExportAst(app(src)))).toMatch(/export default App;\n$/);
  });
  it('opakované spustenie je idempotentné', () => {
    const once = ensureAppDefaultExportAst(app('const App = () => null;\n'));
    expect(ensureAppDefaultExportAst(once)).toEqual(once);
  });
  it('bez main.tsx, ktorý importuje App, sa nič nemení', () => {
    const files = [main("console.log('x');\n"), f('src/App.tsx', 'const App = () => null;\n')];
    expect(ensureAppDefaultExportAst(files)).toEqual(files);
  });
});

describe('AST: import index.css', () => {
  const css = f('src/index.css', 'body{margin:0}');
  it('zakomentovaný CSS import sa nerátа: import sa vloží', () => {
    const body = "// import './index.css';\nconst x = 1;\n";
    expect(mainOf(ensureStylesImportedAst([main(body), css]))).toBe(`import './index.css';\n${body}`);
  });
  it('úvodné direktívy zostanú prvé, import ide za ne', () => {
    const body = "'use client';\nconst x = 1;\n";
    const out = mainOf(ensureStylesImportedAst([main(body), css]));
    expect(out.startsWith("'use client';\nimport './index.css';\n")).toBe(true);
  });
  it('už existujúci import index.css sa nemení', () => {
    const files = [main("import './index.css';\nconst x = 1;\n"), css];
    expect(ensureStylesImportedAst(files)).toEqual(files);
  });
  it('chýbajúci index.css: nič sa nevkladá', () => {
    const files = [main('const x = 1;\n')];
    expect(ensureStylesImportedAst(files)).toEqual(files);
  });
  it('opakované spustenie je idempotentné', () => {
    const once = ensureStylesImportedAst([main('const x = 1;\n'), css]);
    expect(ensureStylesImportedAst(once)).toEqual(once);
  });
});

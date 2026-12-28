import { describe, expect, it } from 'vitest';
import { ensureAppDefaultExport, ensureStylesImported } from '../../../server/agent/prompts';
import type { GeneratedFile } from '../../../server/agent/schemas';

const project = (app: string, main = "import App from './App'\nimport './index.css'\n"): GeneratedFile[] => [
  { path: 'src/main.tsx', content: main, action: 'create' },
  { path: 'src/App.tsx', content: app, action: 'create' },
];
const appOf = (files: GeneratedFile[]) => files.find(f => f.path === 'src/App.tsx')!.content;

describe('ensureAppDefaultExport', () => {
  it.each([
    'export const App = (): JSX.Element => {\n  return <main />;\n};\n',
    'export function App() {\n  return <main />;\n}',
    'const App = () => <main />;\n',
  ])('adds the default export that main.tsx imports', source => {
    const result = appOf(ensureAppDefaultExport(project(source)));
    expect(result.startsWith(source.trimEnd())).toBe(true);
    expect(result.match(/export default App;/g)).toHaveLength(1);
  });

  it.each([
    'export default function App() { return <main />; }',
    'export const App = () => <main />;\nexport default App;',
    'const App = () => <main />;\nexport { App as default };',
    'export const Shell = () => <main />;',
  ])('leaves the file alone when nothing can or needs to be added', source => {
    expect(appOf(ensureAppDefaultExport(project(source)))).toBe(source);
  });

  it('leaves the file alone when main.tsx uses the named export', () => {
    const source = 'export const App = () => <main />;';
    expect(appOf(ensureAppDefaultExport(project(source, "import { App } from './App'")))).toBe(source);
  });
});

describe('ensureStylesImported', () => {
  const css: GeneratedFile = { path: 'src/index.css', content: 'body{margin:0}', action: 'create' };
  const mainOf = (files: GeneratedFile[]) => files.find(f => f.path === 'src/main.tsx')!.content;
  const bare = "import App from './App'\n";

  it('imports index.css when no file does', () => {
    expect(mainOf(ensureStylesImported([...project('x', bare), css]))).toBe(`import './index.css';\n${bare}`);
  });

  it('adds nothing when the styles are already imported or do not exist', () => {
    const imported = [...project('x'), css];
    const fromApp = [...project("import './index.css';", bare), css];
    expect(ensureStylesImported(imported)).toBe(imported);
    expect(ensureStylesImported(fromApp)).toBe(fromApp);
    const noCss = project('x', bare);
    expect(ensureStylesImported(noCss)).toBe(noCss);
  });
});

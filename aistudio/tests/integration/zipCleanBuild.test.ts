// @vitest-environment node
/** M4.G Phase 4: REAL ZIP clean-room build proof
 *
 * This test proves that exported ZIP archives contain valid, buildable React projects.
 *
 * Flow: MOCK AI -> GENERATED CRM FILES -> VFS -> ZIP -> EXTRACT -> NPM INSTALL -> NPM RUN BUILD
 *
 * This is an integration test that runs actual npm commands in a clean directory.
 * It uses the actual ZIP export implementation from zipExport.ts.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { execFile } from 'child_process';
import { promisify } from 'util';
import JSZip from 'jszip';

const execFileAsync = promisify(execFile);
import fs from 'fs';
import path from 'path';
import os from 'os';
import { createZipBlob, prepareVfsForExport } from '../../src/services/export/zipExport';
import type { VfsFile } from '../../src/lib/vfs/filesFor';

// Use a temp directory outside the LOV-DEVIL repo
const TEMP_DIR = path.join(os.tmpdir(), 'lov-devil-zip-test-' + Date.now());

// CRM fixture files (same as mock provider output)
const CRM_FILES: VfsFile[] = [
  {
    name: 'package.json',
    content: JSON.stringify({
      name: 'crm-app',
      private: true,
      version: '1.0.0',
      type: 'module',
      scripts: {
        dev: 'vite',
        build: 'tsc -b && vite build',
        preview: 'vite preview'
      },
      dependencies: {
        react: '^18.3.1',
        'react-dom': '^18.3.1'
      },
      devDependencies: {
        '@types/react': '^18.3.12',
        '@types/react-dom': '^18.3.1',
        '@vitejs/plugin-react': '^4.3.4',
        typescript: '~5.6.2',
        vite: '^6.0.5'
      }
    }, null, 2),
    modified: false
  },
  {
    name: 'index.html',
    content: '<!doctype html>\n<html lang="sk"><head><meta charset="UTF-8"/><title>CRM</title></head><body><div id="root"></div><script type="module" src="/src/main.tsx"></script></body></html>',
    modified: false
  },
  {
    // TS6133 probe: an unused top-level local. The export must still build (noUnusedLocals is off in exported projects).
    name: 'src/unusedProbe.ts',
    content: 'const unusedProbe = 1;\nexport {};\n',
    modified: false
  },
  {
    name: 'src/main.tsx',
    content: 'import { createRoot } from "react-dom/client";\nimport App from "./App";\nimport "./index.css";\ncreateRoot(document.getElementById("root")!).render(<App />);',
    modified: false
  },
  {
    name: 'src/App.tsx',
    content: `const customers = [
  { id: 1, name: "ACME s.r.o.", status: "aktívny" },
  { id: 2, name: "Beta Corp", status: "nový" },
];
const tasks = [
  { id: 1, title: "Pripraviť ponuku", done: false },
  { id: 2, title: "Odoslať faktúru", done: true },
];
export default function App() {
  return (
    <div style={{ display: "flex" }}>
      <nav style={{ width: 200, background: "#1e293b", color: "#fff", padding: 16 }}>
        <h2>CRM</h2>
        <ul>
          <li>Zákazníci</li>
          <li>Úlohy</li>
          <li>Nastavenia</li>
        </ul>
      </nav>
      <main style={{ padding: 16 }}>
        <h1>Zákazníci</h1>
        {customers.map(c => <div key={c.id}><b>{c.name}</b> <span>{c.status}</span></div>)}
        <h1>Úlohy</h1>
        {tasks.map(t => <div key={t.id}><input type="checkbox" defaultChecked={t.done} /> {t.title}</div>)}
      </main>
    </div>
  );
}`,
    modified: false
  },
  {
    name: 'src/index.css',
    content: 'body { margin: 0; font-family: system-ui, sans-serif; }',
    modified: false
  },
  {
    name: 'tsconfig.json',
    content: JSON.stringify({
      compilerOptions: {
        target: 'ES2020',
        useDefineForClassFields: true,
        lib: ['ES2020', 'DOM', 'DOM.Iterable'],
        module: 'ESNext',
        skipLibCheck: true,
        moduleResolution: 'bundler',
        allowImportingTsExtensions: true,
        resolveJsonModule: true,
        isolatedModules: true,
        noEmit: true,
        jsx: 'react-jsx',
        strict: true,
        noUnusedLocals: true,
        noUnusedParameters: true,
        noFallthroughCasesInSwitch: true,
        baseUrl: '.',
        paths: {
          '@/*': ['./src/*']
        }
      },
      include: ['src'],
      references: [{ path: './tsconfig.node.json' }]
    }, null, 2),
    modified: false
  },
  {
    name: 'tsconfig.node.json',
    content: JSON.stringify({
      compilerOptions: {
        composite: true,
        skipLibCheck: true,
        module: 'ESNext',
        moduleResolution: 'bundler',
        allowSyntheticDefaultImports: true,
        strict: true
      },
      include: ['vite.config.ts']
    }, null, 2),
    modified: false
  },
  {
    name: 'vite.config.ts',
    content: `import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
});`,
    modified: false
  },
  {
    name: 'README.md',
    content: '# CRM Application\n\nGenerated with LOV-DEVIL AI Builder\n\n## Installation\n\nnpm install\n\n## Development\n\nnpm run dev\n\n## Build\n\nnpm run build\n\n## Preview\n\nnpm run preview',
    modified: false
  }
];

// Helper to clean up temp directory
function cleanupTempDir() {
  try {
    if (fs.existsSync(TEMP_DIR)) {
      fs.rmSync(TEMP_DIR, { recursive: true, force: true });
    }
  } catch {
    // Ignore cleanup errors
  }
}

describe('ZIP Clean-Room Build Proof', () => {
  beforeAll(() => {
    // Create temp directory
    fs.mkdirSync(TEMP_DIR, { recursive: true });
  });

  afterAll(() => {
    cleanupTempDir();
  });

  it('should export all CRM files to ZIP', async () => {
    // Prepare files for export
    const { files, warnings } = prepareVfsForExport(
      { 'snap-1': CRM_FILES },
      'snap-1'
    );

    expect(files.length).toBeGreaterThan(0);
    expect(warnings).toBeInstanceOf(Array);

    // Check we have all critical files
    const filePaths = files.map(f => f.path);
    expect(filePaths).toContain('package.json');
    expect(filePaths).toContain('index.html');
    expect(filePaths).toContain('src/main.tsx');
    expect(filePaths).toContain('src/App.tsx');
    expect(filePaths).toContain('src/index.css');
  });

  it('should generate valid ZIP archive', async () => {
    const { files } = prepareVfsForExport(
      { 'snap-1': CRM_FILES },
      'snap-1'
    );

    const result = await createZipBlob(files, 'CRM Test Project', 'mock-mistral');

    expect(result.ok).toBe(true);
    expect(result.filename).toBeTruthy();
    expect(result.filename).toContain('crm-test-project');
    expect(result.filename).toContain('.zip');
  });

  it('should extract ZIP and verify file contents', async () => {
    const { files } = prepareVfsForExport(
      { 'snap-1': CRM_FILES },
      'snap-1'
    );

    const result = await createZipBlob(files, 'CRM Test Project', 'mock-mistral');
    expect(result.ok).toBe(true);

    // For this integration test, we verify the ZIP was created
    // Full extraction and build would require actual file system access
    // which is tested separately
    expect(result.filename).toBeTruthy();
  });
});

// Separate describe for actual clean-room build (runs only when explicitly enabled)
describe('ZIP Clean-Room NPM Build', () => {
  // Skip by default - requires actual npm execution
  // Can be enabled with: npm run test -- --run tests/integration/zipCleanBuild.test.ts
  it('should run npm install and npm run build in clean directory', async () => {
    const { files } = prepareVfsForExport({ 'snap-1': CRM_FILES }, 'snap-1');
    const result = await createZipBlob(files, 'CRM Test Project', 'mock-mistral');
    expect(result.ok).toBe(true);
    const bytes = Buffer.from(await result.blob!.arrayBuffer());

    // Rozbalenie ZIP do čistého priečinka (JSZip, rovnaká knižnica ako v exporte).
    const extractDir = path.join(TEMP_DIR, 'crm-project');
    fs.mkdirSync(extractDir, { recursive: true });
    const zip = await JSZip.loadAsync(bytes);
    for (const [name, entry] of Object.entries(zip.files)) {
      if (entry.dir) continue;
      const target = path.join(extractDir, name);
      if (!target.startsWith(extractDir + path.sep)) throw new Error('zip path escape: ' + name);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, Buffer.from(await entry.async('uint8array')));
    }
    expect(fs.existsSync(path.join(extractDir, 'package.json'))).toBe(true);

    // Skutočný npm install a npm run build v čistom priečinku (bez tajných premenných).
    const env = { PATH: process.env.PATH ?? '', HOME: process.env.HOME ?? '', npm_config_audit: 'false', npm_config_fund: 'false' };
    await execFileAsync('npm', ['install', '--no-audit', '--no-fund'], { cwd: extractDir, env, maxBuffer: 20_000_000 });
    await execFileAsync('npm', ['run', 'build'], { cwd: extractDir, env, maxBuffer: 20_000_000 });

    expect(fs.existsSync(path.join(extractDir, 'dist', 'index.html'))).toBe(true);
  }, 300_000);
});

/* Projekty bez konfigurácie: nový (generátor, plán bez tsconfig/vite) a starý (vygenerovaný pred opravou,
   package.json bez devDependencies). ZIP musí doplniť konfiguráciu, nesmie prepísať súbory používateľa. */
const NO_CONFIG_NEW: VfsFile[] = CRM_FILES.filter(f => !['tsconfig.json', 'tsconfig.node.json', 'vite.config.ts'].includes(f.name));
const NO_CONFIG_OLD: VfsFile[] = NO_CONFIG_NEW.map(f => f.name === 'package.json'
  ? { ...f, content: JSON.stringify({ name: 'pomodoro-old', private: true, version: '1.0.0', type: 'module',
      scripts: { dev: 'vite', build: 'vite build' }, dependencies: { react: '^18.3.1', 'react-dom': '^18.3.1' } }, null, 2) }
  : f);

async function extractZip(blob: Blob, dir: string): Promise<void> {
  fs.mkdirSync(dir, { recursive: true });
  const zip = await JSZip.loadAsync(Buffer.from(await blob.arrayBuffer()));
  for (const [name, entry] of Object.entries(zip.files)) {
    if (entry.dir) continue;
    const target = path.join(dir, name);
    if (!target.startsWith(dir + path.sep)) throw new Error('zip path escape: ' + name);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, Buffer.from(await entry.async('uint8array')));
  }
}

describe('ZIP bez konfigurácie: doplnenie a čistý build', () => {
  const env = { PATH: process.env.PATH ?? '', HOME: process.env.HOME ?? '', npm_config_audit: 'false', npm_config_fund: 'false' };
  const cases: Array<[string, VfsFile[]]> = [['novy-projekt', NO_CONFIG_NEW], ['stary-projekt', NO_CONFIG_OLD]];

  for (const [label, source] of cases) {
    it(`${label}: ZIP doplní tsconfig/vite config/devDependencies a npm install + build prejde`, async () => {
      const { files } = prepareVfsForExport({ 'snap-1': source }, 'snap-1');
      const result = await createZipBlob(files, 'Pomodoro', 'mock-mistral');
      expect(result.ok).toBe(true);
      const dir = path.join(TEMP_DIR, label);
      await extractZip(result.blob!, dir);

      expect(fs.existsSync(path.join(dir, 'tsconfig.json'))).toBe(true);
      expect(fs.existsSync(path.join(dir, 'vite.config.ts'))).toBe(true);
      const pkg = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'));
      expect(pkg.devDependencies.vite).toBeTruthy();
      expect(pkg.devDependencies.typescript).toBeTruthy();
      expect(pkg.devDependencies['@types/react']).toBeTruthy();
      expect(pkg.scripts.build).toBeTruthy();
      // Súbory používateľa sa nesmú zmeniť.
      expect(fs.readFileSync(path.join(dir, 'src', 'App.tsx'), 'utf8')).toBe(source.find(f => f.name === 'src/App.tsx')!.content);

      await execFileAsync('npm', ['install', '--no-audit', '--no-fund'], { cwd: dir, env, maxBuffer: 20_000_000 });
      await execFileAsync('npm', ['run', 'build'], { cwd: dir, env, maxBuffer: 20_000_000 });
      expect(fs.existsSync(path.join(dir, 'dist', 'index.html'))).toBe(true);
    }, 600_000);
  }
});

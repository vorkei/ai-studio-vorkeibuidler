import fs from 'node:fs';
import path from 'node:path';

export const ROOT = process.cwd();

export interface SuiteResult {
  name: string;
  passed: number;
  failed: number;
  durationMs: number;
}

export function createSuite(category: string) {
  let passed = 0;
  let failed = 0;
  const startedAt = Date.now();
  const tasks: Array<{ name: string; fn: () => void | Promise<void> }> = [];

  return {
    test(name: string, fn: () => void | Promise<void>) {
      tasks.push({ name, fn });
    },
    async run(): Promise<SuiteResult> {
      console.log(`\n[${category}]`);
      for (const task of tasks) {
        try {
          await task.fn();
          passed += 1;
          console.log(`  PASS  ${task.name}`);
        } catch (err) {
          failed += 1;
          const msg = err instanceof Error ? err.message : String(err);
          console.error(`  FAIL  ${task.name}\n        ${msg}`);
        }
      }
      const durationMs = Date.now() - startedAt;
      if (failed > 0) {
        process.exitCode = 1;
      }
      return { name: category, passed, failed, durationMs };
    },
  };
}

export function collectFiles(dir: string, exts: string[], skipDirs: string[] = []): string[] {
  if (!fs.existsSync(dir)) return [];
  const skip = new Set(['node_modules', 'assets', 'dist', '.git', ...skipDirs]);
  const results: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (skip.has(entry.name)) continue;
      results.push(...collectFiles(full, exts, skipDirs));
    } else if (exts.some(ext => entry.name.endsWith(ext))) {
      results.push(full);
    }
  }
  return results;
}

export function readText(relPath: string): string {
  return fs.readFileSync(path.resolve(ROOT, relPath), 'utf8');
}

/** The store and the cloud layer are one module for the app but several files on disk. */
export function readStore(): string {
  return readModule('src/stores/useAppStore.ts', 'src/stores/app');
}

export function readCloudStore(): string {
  return readModule('src/services/persistence/cloudStore.ts', 'src/services/persistence/cloud');
}

function readModule(entry: string, dir: string): string {
  return [entry, ...collectFiles(path.join(ROOT, dir), ['.ts'])].map(readText).join('\n');
}

export function readPngDimensions(absPath: string): { width: number; height: number } {
  const buf = fs.readFileSync(absPath);
  const sig = buf.subarray(0, 8);
  const expected = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  if (!sig.equals(expected) || buf.length < 24) {
    throw new Error(`Invalid PNG file: ${absPath}`);
  }
  return {
    width: buf.readUInt32BE(16),
    height: buf.readUInt32BE(20),
  };
}

export function isDirectRun(metaUrl: string): boolean {
  const scriptPath = process.argv[1];
  if (!scriptPath) return false;
  return path.resolve(scriptPath) === path.resolve(new URL(metaUrl).pathname);
}

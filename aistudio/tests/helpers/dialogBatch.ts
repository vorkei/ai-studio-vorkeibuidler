import { afterAll, beforeAll, vi } from 'vitest';
import * as verifier from '../../server/agent/verify';

type Source = { path: string; content: string };

// Register fixtures while Vitest collects the named cases. Run the real checker
// once for the single-file modules, preserving each document's original path
// inside its own directory. Never combine before/after gate comparisons.
export function dialogBatch() {
  const fixtures = new Map<string, Source>();
  const check = verifier.verifyTypes;
  const key = (f: Source) => JSON.stringify([f.path, f.content]);
  function register<T extends unknown[]>(rows: T[], sources: (row: T) => Source[]) {
    for (const row of rows) {
      for (const file of sources(row)) {
        const id = key(file);
        if (!fixtures.has(id)) fixtures.set(id, { ...file, path: 'case-' + fixtures.size + '/' + file.path });
      }
    }
    return rows;
  }

  beforeAll(async () => {
    const results = await check([...fixtures.values()]);
    const paths = new Set([...fixtures.values()].map(f => f.path));
    // TS6504 points to a JS root in its message rather than its file field.
    const warnings = results.warnings.map(issue => {
      if (issue.file !== '-' || issue.code !== 6504) return issue;
      const path = [...paths].find(name => issue.message.includes("'" + '/__project__/' + name + "'"));
      return path ? { ...issue, file: path } : issue;
    });
    for (const issue of [...results.dialogs, ...results.fatal, ...warnings]) {
      if (!paths.has(issue.file)) throw new Error('Unattributed diagnostic: ' + JSON.stringify(issue));
    }
    // Only the transport is intercepted. The gate receives diagnostics from
    // TypeScript, including fatal errors, and still compares each pair alone.
    vi.spyOn(verifier, 'verifyTypes').mockImplementation(async files => {
      const fixture = files.length === 1 && fixtures.get(key(files[0]));
      if (!fixture) return check(files);
      const own = <T extends { file: string }>(issues: T[]) => issues
        .filter(issue => issue.file === fixture.path)
        .map(issue => ({ ...issue, file: files[0].path }));
      const fatal = own(results.fatal);
      return { ok: !fatal.length, fatal, warnings: own(warnings), dialogs: own(results.dialogs), reads: results.reads };
    });
  });
  afterAll(() => vi.restoreAllMocks());
  return register;
}

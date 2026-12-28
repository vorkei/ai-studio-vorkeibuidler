import { passingBuild } from '../../helpers/passingBuild';
import { vi } from 'vitest';
vi.mock('../../../server/agent/verify', async (orig) => {
  const actual = await orig<typeof import('../../../server/agent/verify')>();
  // Rýchla náhrada skutočnej kontroly typov (jeden proces TypeScriptu na pokus je pri záťaži pomalý).
  // Chyba je len v súboroch, ktoré obsahujú 'missingName'; skutočná kontrola je v verify-typecheck-real.test.ts.
  return {
    ...actual,
    verifyTypes: async (files: Array<{ path: string; content: string }>) => {
      const fatal = files.filter(f => f.content.includes('missingName')).map(f => ({ file: f.path, code: 2304, message: "Cannot find name 'missingName'.", line: null }));
      return { ok: fatal.length === 0, fatal, warnings: [], reads: [], dialogs: [] };
    },
  };
});
// @vitest-environment node
import { createHash } from 'node:crypto';
import { describe, it, expect } from 'vitest';
import { verifyBeforeDone, type GateFile } from '../../../server/agent/verifyGate';
import type { AIProvider, ChatMessage, CompletionResult } from '../../../server/providers/types';

const sha = (s: string) => createHash('sha256').update(s, 'utf8').digest('hex');

/* Mock: každé volanie vráti ďalší pripravený text (oprava ako JSON obálka). */
function scripted(texts: string[]) {
  const calls: ChatMessage[][] = [];
  let i = 0;
  const provider: AIProvider = {
    name: 'mock', model: 'mock',
    async complete(messages) {
      calls.push(messages);
      const text = texts[Math.min(i++, texts.length - 1)];
      return { text, finishReason: 'stop', usage: { promptTokens: 1, completionTokens: 1 } } as CompletionResult;
    },
    async *stream() { yield { finishReason: 'stop' as const }; },
  };
  return { provider, calls };
}

const good = `export default function App(){ return <div>ok</div>; }\n`;
const broken = `export default function App(){ return <div>{missingName}</div>; }\n`;
const fixPatch = (before: string, after: string) => JSON.stringify({
  version: 1, summary: 'Oprava premennej.',
  changes: [{ path: 'src/App.tsx', action: 'modify', beforeSha256: sha(before), edits: [{ search: 'missingName', replace: '"x"' }] }],
});
const generated = (content: string): GateFile[] => [{ path: 'src/App.tsx', content, action: 'create' }];

describe('verifyBeforeDone: brána pred hotovo', () => {
  it('čistý projekt prejde bez volania AI', async () => {
    const { provider, calls } = scripted(['']);
    const r = await verifyBeforeDone({ buildCheck: passingBuild, files: generated(good), base: [], provider });
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.repairs).toBe(0);
    expect(calls).toHaveLength(0);
  });

  it('chybný projekt sa opraví jednou cielenou opravou', async () => {
    const { provider, calls } = scripted([fixPatch(broken, good)]);
    const r = await verifyBeforeDone({ buildCheck: passingBuild, files: generated(broken), base: [], provider });
    expect(r.ok).toBe(true);
    if (r.ok) { expect(r.repairs).toBe(1); expect(r.files[0].content).toContain('"x"'); }
    expect(calls).toHaveLength(1);
  });

  it('neopraviteľný projekt skončí zlyhaním po najviac 3 pokusoch, bez stage', async () => {
    const noop = JSON.stringify({ version: 1, summary: "nič", changes: [{ path: "src/App.tsx", action: "modify", beforeSha256: sha(broken), edits: [{ search: "<div>", replace: "<div>" }] }] });
    const { provider, calls } = scripted([noop]);
    const r = await verifyBeforeDone({ buildCheck: passingBuild, files: generated(broken), base: [], provider });
    expect(r.ok).toBe(false);
    // Neúčinná oprava buď dôjde k limitu (2 pokusy), alebo sa odmietne ako nepoužiteľná; v oboch prípadoch bez stage.
    if (!r.ok) expect(r.reason).toMatch(/Overenie zlyhalo po 3 pokusoch|Oprava zlyhala/);
    expect(calls.length).toBeGreaterThanOrEqual(1);
    expect(calls.length).toBeLessThanOrEqual(3);
  });

  it('úprava: existujúca chyba v základe sa neblokuje (blokujú iba nové chyby)', async () => {
    const { provider, calls } = scripted(['']);
    const base = [{ path: 'src/App.tsx', content: broken }];
    const r = await verifyBeforeDone({
      files: [{ path: 'src/Other.tsx', content: 'export const n: number = 1;\n', action: 'create' }],
      base, provider, buildCheck: passingBuild,
    });
    expect(r.ok).toBe(true);
    expect(calls).toHaveLength(0);
  });

  it('zrušenie signálu sa propaguje a nespustí ďalšie AI volanie', async () => {
    const abort = new AbortController(); abort.abort();
    const { provider, calls } = scripted([fixPatch(broken, good)]);
    await expect(verifyBeforeDone({ buildCheck: passingBuild, files: generated(broken), base: [], provider, signal: abort.signal })).rejects.toBeDefined();
    expect(calls).toHaveLength(0);
  });
});

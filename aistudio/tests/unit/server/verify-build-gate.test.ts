// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { verifyBeforeDone, VERIFY_UNAVAILABLE_REASON } from '../../../server/agent/verifyGate';
import type { AIProvider } from '../../../server/providers/types';

/* Brána nesmie pustiť projekt bez úspešného buildu. Chýbajúci build, výnimka sandboxu aj timeout
   musia dať tú istú zrozumiteľnú správu a nevolať AI. */
const noAi = {
  name: 'no-ai', model: 'none', complete: async () => { throw new Error('AI must not be called'); },
  stream: async function* () { throw new Error('AI must not be called'); },
} as unknown as AIProvider;

const files = [{ path: 'src/main.tsx', content: 'export const v: number = 1;\n', action: 'create' as const }];

describe('verifyBeforeDone fails closed without a successful build', () => {
  it('without a build check the project is refused with the shared message', async () => {
    const r = await verifyBeforeDone({ files, base: [], provider: noAi });
    expect(r).toEqual({ ok: false, reason: VERIFY_UNAVAILABLE_REASON });
  });

  it('when the sandbox throws the same message is returned', async () => {
    const r = await verifyBeforeDone({
      files, base: [], provider: noAi,
      buildCheck: async () => { throw new Error('timeout'); },
    });
    expect(r).toEqual({ ok: false, reason: VERIFY_UNAVAILABLE_REASON });
  });

  it('a successful build with clean types passes without calling AI', async () => {
    const r = await verifyBeforeDone({
      files, base: [], provider: noAi,
      buildCheck: async () => ({ ok: true, errors: [] }),
    });
    expect(r.ok).toBe(true);
  });

  it('the message is a Slovak sentence that tells the user what happened and what to do', () => {
    expect(VERIFY_UNAVAILABLE_REASON).toMatch(/sandbox|zostavenia/);
    expect(VERIFY_UNAVAILABLE_REASON).toMatch(/Skús to znova/);
    expect(VERIFY_UNAVAILABLE_REASON).not.toMatch(/konzol/i);
  });
});

/* Oprava AI: neplatný návrh nesmie ukončiť slučku; najviac 3 pokusy; chyba enginu sa neopakuje. */
import { createHash } from 'node:crypto';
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
import type { ChatMessage } from '../../../server/providers/types';

const sha = (text: string) => createHash('sha256').update(text).digest('hex');
const broken = 'export default function App(){ return <div>{missingName}</div>; }\n';
const good = 'export default function App(){ return <div>ok</div>; }\n';
const fixJson = JSON.stringify({
  version: 1, summary: 'Oprava premennej.',
  changes: [{ path: 'src/App.tsx', action: 'modify', beforeSha256: sha(broken), edits: [{ search: 'missingName', replace: '"x"' }] }],
});
const brokenFiles = [{ path: 'src/App.tsx', content: broken, action: 'create' as const }];

function scriptedAi(responses: Array<string | Error>) {
  const calls: ChatMessage[][] = [];
  let i = 0;
  const provider = {
    name: 'mock', model: 'mock',
    async complete(messages: ChatMessage[]) {
      calls.push(messages);
      const next = responses[Math.min(i++, responses.length - 1)];
      if (next instanceof Error) throw next;
      return { text: next, finishReason: 'stop', usage: { promptTokens: 1, completionTokens: 1 } };
    },
    async *stream() { throw new Error('not used'); },
  } as unknown as AIProvider;
  return { provider, calls };
}

describe('AI repair attempts in the gate', () => {
  it('an invalid first answer is retried with the reason, and a fenced JSON answer is accepted', async () => {
    const { provider, calls } = scriptedAi(['nie je to json', '```json\n' + fixJson + '\n```']);
    const r = await verifyBeforeDone({ buildCheck: passingBuild, files: brokenFiles, base: [], provider });
    expect(r.ok).toBe(true);
    expect(calls).toHaveLength(2);
    expect(JSON.stringify(calls[1])).toContain('previousAttemptProblem');
  }, 90_000);

  it('stops after exactly 3 attempts and reports the real count', async () => {
    const { provider, calls } = scriptedAi(['zle', 'zle', 'zle', 'zle']);
    const r = await verifyBeforeDone({ buildCheck: passingBuild, files: brokenFiles, base: [], provider });
    expect(r.ok).toBe(false);
    expect(calls).toHaveLength(3);
    if (!r.ok) expect(r.reason).toMatch(/po 3 pokusoch/);
  }, 90_000);

  it('an engine/provider error is not paid for again and returns the shared message', async () => {
    const { provider, calls } = scriptedAi([new Error('upstream 500')]);
    const r = await verifyBeforeDone({ buildCheck: passingBuild, files: brokenFiles, base: [], provider });
    expect(r).toEqual({ ok: false, reason: VERIFY_UNAVAILABLE_REASON });
    expect(calls).toHaveLength(1);
  }, 90_000);

  it('a valid patch on the second try passes the project and keeps the good content', async () => {
    const { provider } = scriptedAi(['zle', fixJson]);
    const r = await verifyBeforeDone({ buildCheck: passingBuild, files: brokenFiles, base: [], provider });
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.files[0].content).toContain('"x"');
    void good;
  }, 90_000);
});

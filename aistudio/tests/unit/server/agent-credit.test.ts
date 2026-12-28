// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { InMemoryAiUsageStore } from '../../../server/usage/store';
import { createApp, makeMockProvider } from '../../../server/index';
import { signToken } from '../../../server/auth/tokens';
import { InMemoryQuotaStore } from '../../../server/security/quotaStore';
import { passSandbox } from '../../helpers/passSandbox';

const secret = 'agent-credit-test-secret-0123456789012345678901';
const db = { query: async (sql: string, params?: unknown[]) => {
  const owner = params?.[0];
  if (sql === 'SELECT id, email, plan, plan_expires_at, session_version FROM users WHERE id=$1' && owner === 'alice')
    return { rows: [{ id: 'alice', email: 'alice@example.test', plan: 'free', plan_expires_at: null }], rowCount: 1 };
  return { rows: [], rowCount: 0 };
} };

// The mock writes files; we add one fatal TS error (TS2304) to src/main.tsx. The repair prompt then
// returns either a patch that removes it (repair succeeds) or one that cannot apply (gate fails).
function provider(repairSearch: string) {
  const mock = makeMockProvider();
  let repairCalls = 0;
  const p = {
    ...mock,
    async complete(messages: Array<{ role: string; content: string }>, opts?: unknown) {
      const sys = messages[0]?.content ?? '';
      if (sys.includes('Forge Build Repair')) {
        repairCalls++;
        const input = JSON.parse(messages[1]!.content) as { files: Array<{ path: string; content: string; sha256: string }> };
        const file = input.files.find(f => f.path === 'src/main.tsx');
        return { text: JSON.stringify({ version: 1, summary: 'test oprava', changes: file ? [{ path: file.path, action: 'modify', beforeSha256: file.sha256, edits: [{ search: repairSearch, replace: '' }] }] : [] }), usage: { promptTokens: 1, completionTokens: 1 } };
      }
      const r = await mock.complete(messages as never, opts as never);
      if (sys.includes('"filesPlanned"')) return r;
      const parsed = JSON.parse(r.text) as { files: Array<{ path: string; content: string }> };
      for (const f of parsed.files) if (f.path === 'src/main.tsx') f.content += '\nconsole.log(missingName);\n';
      return { ...r, text: JSON.stringify(parsed) };
    },
  };
  return { provider: p as never, repairs: () => repairCalls };
}

async function run(repairSearch: string) {
  const quota = new InMemoryQuotaStore();
  const usage = new InMemoryAiUsageStore();
  const token = await signToken({ sub: 'alice', email: 'alice@example.test', plan: 'free' }, secret);
  const { provider: p, repairs } = provider(repairSearch);
  const app = createApp({}, p, { sandbox: passSandbox, rateLimit: () => true, auth: { db: db as never, jwtSecret: secret, quota, usage } });
  const response = await app.request(new Request('http://localhost/api/agent/generate', { method: 'POST', headers: { Cookie: 'lov_token=' + token + '; lov_csrf=test', 'X-CSRF-Token': 'test', 'Content-Type': 'application/json' }, body: JSON.stringify({ projectId: 'project', prompt: 'Build a small dashboard', mode: 'create' }) }));
  const text = await response.text();
  const events = text.split('\n').filter(l => l.startsWith('data: ')).map(l => JSON.parse(l.slice(6)) as { type: string; code?: string });
  const ledger = [...(usage as unknown as { runs: Map<string, { calls: Array<{ result: unknown }> }> }).runs.values()];
  return { quota, events, repairs: repairs(), calls: ledger.flatMap(r => r.calls) };
}

describe('agent credit: repairs are free, failed gates are refunded', () => {
  it('a repaired run charges exactly one unit and the repair call is not a second unit', async () => {
    const { quota, events, repairs, calls } = await run('console.log(missingName);');
    expect(events.map(e => e.type)).toContain('done');
    expect(repairs).toBeGreaterThanOrEqual(1);
    // The repair call is recorded in the usage ledger as its own finished call (real cost), but adds no quota unit.
    expect(calls.length).toBeGreaterThanOrEqual(3);
    expect(calls.every(c => c.result !== null)).toBe(true);
    expect(await quota.usage('alice')).toMatchObject({ used: 1 });
  });

  it('verification_failed refunds the admission unit, so the user pays nothing for the failed result', async () => {
    const { quota, events, repairs } = await run('text, ktorý sa v súbore nenachádza');
    expect(events.find(e => e.type === 'error')?.code).toBe('verification_failed');
    expect(events.map(e => e.type)).not.toContain('done');
    expect(repairs).toBeGreaterThanOrEqual(1);
    expect(await quota.usage('alice')).toMatchObject({ used: 0 });
  });
});

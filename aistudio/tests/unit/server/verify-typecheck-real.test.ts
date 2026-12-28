// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { verifyTypes } from '../../../server/agent/verify';

/* Skutočná kontrola typov v samostatnom procese (bez náhrady). Ostatné testy brány používajú rýchlu náhradu. */
describe('real type check (verify-worker)', () => {
  it('reports an undefined name as a fatal error', async () => {
    const r = await verifyTypes([{ path: 'src/App.tsx', content: 'export default function App(){ return <div>{missingName}</div>; }\n' }]);
    expect(r.ok).toBe(false);
    expect(r.fatal.some(d => d.code === 2304)).toBe(true);
  }, 60_000);

  it('accepts a clean project', async () => {
    const r = await verifyTypes([{ path: 'src/App.tsx', content: 'export default function App(){ return <div>ok</div>; }\n' }]);
    expect(r.ok).toBe(true);
  }, 60_000);
});

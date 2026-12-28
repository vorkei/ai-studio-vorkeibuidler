// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { mockAiDelayMs, waitMockDelay, makeMockProvider } from '../../../server/index';

describe('MOCK_AI_DELAY_MS', () => {
  it('bez MOCK_AI=1 nie je žiadne oneskorenie', () => {
    expect(mockAiDelayMs({ MOCK_AI_DELAY_MS: '3000' } as NodeJS.ProcessEnv)).toBe(0);
  });
  it('MOCK_AI=1 bez premennej: predvolene 30 ms', () => {
    expect(mockAiDelayMs({ MOCK_AI: '1' } as NodeJS.ProcessEnv)).toBe(30);
  });
  it('MOCK_AI=1 s MOCK_AI_DELAY_MS=3000 a neplatná hodnota → predvolené', () => {
    expect(mockAiDelayMs({ MOCK_AI: '1', MOCK_AI_DELAY_MS: '3000' } as NodeJS.ProcessEnv)).toBe(3000);
    expect(mockAiDelayMs({ MOCK_AI: '1', MOCK_AI_DELAY_MS: 'x' } as NodeJS.ProcessEnv)).toBe(30);
  });
  it('zrušenie počas oneskorenia skončí hneď, nečaká sa celé oneskorenie', async () => {
    const ctrl = new AbortController();
    const started = Date.now();
    const pending = waitMockDelay(3000, ctrl.signal);
    setTimeout(() => ctrl.abort(), 10);
    await expect(pending).rejects.toBeDefined();
    expect(Date.now() - started).toBeLessThan(1000);
  });
  it('mock provider so zrušeným signálom nevráti odpoveď', async () => {
    const prev = process.env.MOCK_AI;
    process.env.MOCK_AI = '1'; process.env.MOCK_AI_DELAY_MS = '3000';
    try {
      const ctrl = new AbortController(); ctrl.abort();
      await expect(makeMockProvider().complete([{ role: 'system', content: 'x' }], { signal: ctrl.signal } as never)).rejects.toBeDefined();
    } finally {
      if (prev === undefined) delete process.env.MOCK_AI; else process.env.MOCK_AI = prev;
      delete process.env.MOCK_AI_DELAY_MS;
    }
  });
});

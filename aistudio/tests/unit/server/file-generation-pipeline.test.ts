// @vitest-environment node
import { describe, it, expect, vi, afterEach } from 'vitest';
import { planLayers, requestFilesBatched } from '../../../server/agent/prompts';
import { GenerateRequestSchema } from '../../../server/agent/schemas';
import { ProviderError } from '../../../server/providers/errors';
import { MistralProvider } from '../../../server/providers/mistral';
import type { AIProvider, CompletionResult, ProviderTransport } from '../../../server/providers/types';

const req = GenerateRequestSchema.parse({ projectId: 'p', prompt: 'Pomodoro', mode: 'create', context: { files: [], history: [], conversation: [] } });
const plan = (files: string[]) => ({ summary: 'Pomodoro', steps: [{ id: 's1', title: 'Krok' }], filesPlanned: files }) as any;
const batchOf = (messages: Array<{ content: string }>) => {
  const m = /GENERUJ TENTO BATCH \(iba tieto súbory\): (.*)/.exec(messages[1].content);
  return m ? m[1].split(', ') : [];
};

/* Fake provider: každé volanie čaká delayMs (zrušiteľne), sleduje súbežnosť a môže vyhodiť chybu. */
function fakeProvider(opts: { delayMs?: number; onCall?: (files: string[], attempt: number) => unknown } = {}) {
  const calls: string[][] = [];
  let inFlight = 0;
  let maxInFlight = 0;
  const provider: AIProvider = {
    name: 'fake',
    model: 'fake',
    async complete(messages, o) {
      const files = batchOf(messages);
      calls.push(files);
      inFlight++;
      maxInFlight = Math.max(maxInFlight, inFlight);
      try {
        await new Promise<void>((resolve, reject) => {
          const timer = setTimeout(resolve, opts.delayMs ?? 5);
          o?.signal?.addEventListener('abort', () => { clearTimeout(timer); reject(o.signal?.reason ?? new Error('aborted')); }, { once: true });
        });
        const attempt = calls.filter(c => c.join() === files.join()).length;
        const injected = opts.onCall?.(files, attempt);
        if (injected) throw injected;
        const body = { files: files.map(path => ({ path, content: `export const v = ${JSON.stringify(path)};`, action: 'create' })) };
        return { text: JSON.stringify(body), finishReason: 'stop', usage: { promptTokens: 1, completionTokens: 1 } } as CompletionResult;
      } finally {
        inFlight--;
      }
    },
    async *stream() { yield { finishReason: 'stop' as const }; },
  };
  return { provider, calls, maxInFlight: () => maxInFlight };
}

const components = (n: number) => Array.from({ length: n }, (_, i) => `src/components/C${i}.tsx`);

afterEach(() => { vi.restoreAllMocks(); });

describe('plánovanie vrstiev a batchov', () => {
  it('zoradí vrstvy od základov k App a batch má najviac 2 súbory', () => {
    const layers = planLayers(['src/App.tsx', 'src/components/A.tsx', 'src/types/t.ts', 'src/hooks/h.ts', 'src/components/B.tsx', 'src/data/d.ts', 'package.json'], 2);
    expect(layers[0]).toEqual([['package.json']]);
    expect(layers.at(-1)).toEqual([['src/App.tsx']]);
    expect(layers.flat().flat()).toHaveLength(7);
    expect(layers.flat().every(b => b.length <= 2)).toBe(true);
    const flat = layers.flat(2);
    expect(flat.indexOf('src/types/t.ts')).toBeLessThan(flat.indexOf('src/hooks/h.ts'));
    expect(flat.indexOf('src/hooks/h.ts')).toBeLessThan(flat.indexOf('src/components/A.tsx'));
  });
});

describe('requestFilesBatched: súbežnosť, poradie, chyby', () => {
  it('v jednej vrstve beží najviac 4 batche naraz', async () => {
    const f = fakeProvider({ delayMs: 25 });
    const out = await requestFilesBatched(f.provider, req, plan(components(10)), { maxTokensPerBatch: 4096 });
    expect(out).toHaveLength(10);
    expect(f.calls).toHaveLength(5);
    expect(f.maxInFlight()).toBe(4);
  });

  it('vrstva typov dokončí pred App; hotové súbory sa posielajú priebežne', async () => {
    const f = fakeProvider({ delayMs: 3 });
    const done: string[] = [];
    const started: string[] = [];
    await requestFilesBatched(f.provider, req, plan(['src/App.tsx', 'src/types/t.ts']), {
      maxTokensPerBatch: 4096,
      onFileStarted: p => started.push(p),
      onFileDone: file => done.push(file.path),
    });
    expect(f.calls.map(c => c.join())).toEqual(['src/types/t.ts', 'src/App.tsx']);
    expect(started).toEqual(['src/types/t.ts', 'src/App.tsx']);
    expect(done).toEqual(['src/types/t.ts', 'src/App.tsx']);
  });

  it('429 počká podľa Retry-After, zníži súbežnosť a batch zopakuje', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const f = fakeProvider({
      onCall: (files, attempt) => (files.includes('src/components/C0.tsx') && attempt === 1 ? new ProviderError('rate_limited', 5) : null),
    });
    const out = await requestFilesBatched(f.provider, req, plan(components(4)), { maxTokensPerBatch: 4096 });
    expect(out.map(x => x.path).sort()).toEqual(components(4).sort());
    expect(f.calls.filter(c => c.includes('src/components/C0.tsx'))).toHaveLength(2);
  });

  it('zlyhaný batch sa zopakuje raz samostatne a hotové súbory ostanú', async () => {
    const f = fakeProvider({
      onCall: (files, attempt) => (files.includes('src/components/C0.tsx') && attempt === 1 ? new ProviderError('timeout') : null),
    });
    const out = await requestFilesBatched(f.provider, req, plan(components(4)), { maxTokensPerBatch: 4096 });
    expect(out).toHaveLength(4);
    expect(f.calls.filter(c => c.includes('src/components/C2.tsx'))).toHaveLength(1);
    expect(f.calls.filter(c => c.includes('src/components/C0.tsx'))).toHaveLength(2);
  });

  it('trvalé zlyhanie batchu po jednom retry zlyhá celý beh', async () => {
    const f = fakeProvider({ onCall: files => (files.includes('src/components/C0.tsx') ? new ProviderError('timeout') : null) });
    await expect(requestFilesBatched(f.provider, req, plan(components(2)), { maxTokensPerBatch: 4096 })).rejects.toBeInstanceOf(ProviderError);
    expect(f.calls.filter(c => c.includes('src/components/C0.tsx'))).toHaveLength(2);
  });

  it('zrušenie zastaví všetky súbežné volania a nespustí nové', async () => {
    const f = fakeProvider({ delayMs: 1000 });
    const abort = new AbortController();
    const job = requestFilesBatched(f.provider, req, plan(components(10)), { maxTokensPerBatch: 4096, signal: abort.signal });
    await vi.waitFor(() => expect(f.calls).toHaveLength(4));
    abort.abort(new Error('klient zrušil'));
    await expect(job).rejects.toThrow();
    await new Promise(r => setTimeout(r, 60));
    expect(f.calls).toHaveLength(4);
  });
});

describe('Mistral streamované volanie: limit nečinnosti', () => {
  const sseBody = (events: unknown[]) => events.map(e => 'data: ' + JSON.stringify(e) + '\n\n').join('') + 'data: [DONE]\n\n';

  it('zloží text zo streamu, vráti finish_reason a usage', async () => {
    const transport: ProviderTransport = {
      async postChat() {
        return new Response(sseBody([
          { choices: [{ delta: { content: 'ahoj ' } }] },
          { choices: [{ delta: { content: 'svet' } }] },
          { choices: [{ delta: {}, finish_reason: 'stop' }], usage: { prompt_tokens: 3, completion_tokens: 2 } },
        ]), { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
      },
    };
    const p = new MistralProvider({ apiKey: 'k', model: 'mock', timeoutMs: 1000 }, transport);
    const res = await p.complete([{ role: 'user', content: 'x' }], { streamed: true });
    expect(res.text).toBe('ahoj svet');
    expect(res.finishReason).toBe('stop');
    expect(res.usage).toEqual({ promptTokens: 3, completionTokens: 2 });
  });

  it('stream bez nového bajtu dlhšie než limit nečinnosti zlyhá ako timeout', async () => {
    const transport: ProviderTransport = {
      async postChat() { return new Response(new ReadableStream({ start() {} }), { status: 200 }); },
    };
    const p = new MistralProvider({ apiKey: 'k', model: 'mock', timeoutMs: 50 }, transport);
    const started = Date.now();
    await expect(p.complete([{ role: 'user', content: 'x' }], { streamed: true })).rejects.toMatchObject({ kind: 'timeout' });
    expect(Date.now() - started).toBeLessThan(2000);
  });
});

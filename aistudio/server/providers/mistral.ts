import { assertProviderResponse, readJson } from './http';
import type { AIProvider, ChatMessage, CompletionChunk, CompletionResult, ProviderTransport } from './types';
import { safeModel, validUsage } from '../usage/validation';
import { ProviderError } from './errors';

/* Mistral provider — server-only. MISTRAL_API_KEY sa nikdy nedostane do klienta. */

export interface MistralConfig {
  apiKey: string;
  /** Chat-completions model; optional when agentId is used instead. */
  model?: string;
  /** Mistral Agents (console.mistral.ai) — agent id "ag:…". Volanie cez /v1/agents/completions. */
  agentId?: string;
  baseUrl?: string;
  /** Voliteľné reasoning_effort (len chat-completions). Nenastavené = API default. */
  reasoningEffort?: 'none' | 'low' | 'medium' | 'high';
  timeoutMs?: number;
}

/** Agent id z Mistral Console: "ag:" + UUID hex s pomlčkami. */
export const MISTRAL_AGENT_ID_PATTERN = /^ag:[0-9a-fA-F-]{8,64}$/;

/** Jedno čítanie streamu s limitom nečinnosti: bez nového bajtu do ms → timeout (telo sa zruší). */
function readWithIdle(reader: ReadableStreamDefaultReader<Uint8Array>, ms: number): Promise<ReadableStreamReadResult<Uint8Array>> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { reader.cancel().catch(() => {}); reject(new ProviderError('timeout')); }, ms);
    reader.read().then(
      value => { clearTimeout(timer); resolve(value); },
      error => { clearTimeout(timer); reject(error); },
    );
  });
}

function textContent(content: unknown): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .map(block => {
      if (typeof block === 'string') return block;
      if (!block || typeof block !== 'object') return '';
      const value = block as { type?: unknown; text?: unknown; content?: unknown };
      if (typeof value.text === 'string') return value.text;
      if (typeof value.content === 'string') return value.content;
      return '';
    })
    .filter(Boolean)
    .join('');
}

export class MistralProvider implements AIProvider {
  readonly name = 'mistral';
  readonly model: string;
  private readonly agentId?: string;
  private readonly reasoningEffort?: 'none' | 'low' | 'medium' | 'high';
  private readonly cfg: Required<Pick<MistralConfig, 'apiKey' | 'model' | 'baseUrl' | 'timeoutMs'>>;

  constructor(cfg: MistralConfig, private transport: ProviderTransport) {
    if (cfg.agentId) {
      if (!MISTRAL_AGENT_ID_PATTERN.test(cfg.agentId)) throw new Error('invalid_mistral_agent_id');
      this.agentId = cfg.agentId;
      this.model = cfg.agentId;
    } else {
      if (!cfg.model) throw new Error('invalid_provider_configuration');
      this.model = cfg.model;
    }
    this.reasoningEffort = cfg.reasoningEffort;
    this.cfg = {
      apiKey: cfg.apiKey,
      model: this.model,
      baseUrl: cfg.baseUrl ?? 'https://api.mistral.ai/v1',
      timeoutMs: cfg.timeoutMs ?? 45_000,
    };
  }

  private body(messages: ChatMessage[], opts: { maxTokens?: number; temperature?: number; stream: boolean; responseFormat?: 'json' }) {
    return {
      // Agents completion: agent_id určuje model na strane Mistralu; model saposiela len pri chat-completions.
      ...(this.agentId ? { agent_id: this.agentId } : { model: this.cfg.model }),
      messages: messages.map(m => ({ role: m.role, content: m.content })),
      max_tokens: opts.maxTokens ?? 4096,
      temperature: opts.temperature ?? 0.2,
      stream: opts.stream,
      // JSON režim len pre chat-completions (agents endpoint ho nepodporuje).
      ...(opts.responseFormat === 'json' && !this.agentId ? { response_format: { type: 'json_object' } } : {}),
      ...(this.reasoningEffort && !this.agentId ? { reasoning_effort: this.reasoningEffort } : {}),
    };
  }

  async complete(messages: ChatMessage[], opts?: { maxTokens?: number; temperature?: number; signal?: AbortSignal; streamed?: boolean }): Promise<CompletionResult> {
    if (opts?.streamed) return this.completeStreamed(messages, opts);
    const res = await this.transport.postChat(this.body(messages, { ...opts, stream: false }), opts?.signal);
    await assertProviderResponse(res);
    const data = (await readJson(res)) as {
      choices?: Array<{ message?: { content?: unknown }; finish_reason?: string }>;
      usage?: { prompt_tokens?: number; completion_tokens?: number };
      model?: string;
    };
    const text = textContent(data.choices?.[0]?.message?.content);
    if (!text) throw new ProviderError('protocol');
    const usage = { promptTokens: data.usage?.prompt_tokens, completionTokens: data.usage?.completion_tokens };
    return {
      text,
      finishReason: data.choices?.[0]?.finish_reason === 'length' ? 'length' : 'stop',
      usage: validUsage(usage) ? usage : { promptTokens: 0, completionTokens: 0 },
      usageReported: validUsage(usage),
      model: safeModel(data.model) ?? undefined,
    };
  }

  /** Streamovaná completion, zložená do jedného výsledku. Timeout je LIMIT NEČINNOSTI (idleTimeoutMs):
   zrušia ho až 45 s bez nového bajtu; celkový limit behu drží volajúci cez signal. Loguje len metriky. */
  private async completeStreamed(messages: ChatMessage[], opts: { maxTokens?: number; temperature?: number; signal?: AbortSignal }): Promise<CompletionResult> {
    const t0 = Date.now();
    const res = await this.transport.postChat(this.body(messages, { ...opts, stream: true }), opts.signal);
    await assertProviderResponse(res);
    if (!res.body) throw new ProviderError('protocol');
    const reader = (res.body as ReadableStream<Uint8Array>).getReader();
    const decoder = new TextDecoder();
    const onAbort = () => { reader.cancel().catch(() => {}); };
    opts.signal?.addEventListener('abort', onAbort, { once: true });
    let buf = '', text = '', finish: string | undefined, usage: { prompt_tokens?: number; completion_tokens?: number } | undefined, model: string | undefined;
    let ttft: number | null = null, done = false;
    try {
      while (!done) {
        const part = await readWithIdle(reader, this.cfg.timeoutMs);
        if (part.done) break;
        buf += decoder.decode(part.value, { stream: true });
        if (buf.length > 8_000_000) throw new ProviderError('protocol');
        let index: number;
        while ((index = buf.indexOf('\n')) >= 0 && !done) {
          const line = buf.slice(0, index).trim();
          buf = buf.slice(index + 1);
          if (!line.startsWith('data:')) continue;
          const payload = line.slice(5).trim();
          if (payload === '[DONE]') { done = true; break; }
          let j: { model?: string; usage?: { prompt_tokens?: number; completion_tokens?: number }; choices?: Array<{ delta?: { content?: unknown }; finish_reason?: string }> };
          try { j = JSON.parse(payload); } catch { throw new ProviderError('protocol'); }
          const ch = j.choices?.[0];
          const delta = textContent(ch?.delta?.content);
          if (delta) { if (ttft === null) ttft = Date.now() - t0; text += delta; }
          if (validUsage({ promptTokens: j.usage?.prompt_tokens, completionTokens: j.usage?.completion_tokens })) usage = j.usage;
          model = safeModel(j.model) ?? model;
          if (ch?.finish_reason) finish = ch.finish_reason;
        }
      }
    } catch (error) {
      if (opts.signal?.aborted) throw opts.signal.reason ?? error;
      if (error instanceof ProviderError) throw error;
      throw new ProviderError('protocol');
    } finally {
      opts.signal?.removeEventListener('abort', onAbort);
      try { await reader.cancel(); } catch { /* preserve original failure */ }
      reader.releaseLock();
    }
    if (!text || (finish !== 'stop' && finish !== 'length')) throw new ProviderError('protocol');
    const total = Date.now() - t0;
    const outTok = usage?.completion_tokens ?? 0;
    const genMs = Math.max(1, total - (ttft ?? 0));
    console.info(JSON.stringify({ event: 'ai_call', model: this.model, mode: 'stream', ttft_ms: ttft, total_ms: total, in_tok: usage?.prompt_tokens ?? null, out_tok: outTok, tok_per_s: outTok ? Math.round(outTok / (genMs / 1000)) : null, finish }));
    const normalized = { promptTokens: usage?.prompt_tokens ?? 0, completionTokens: outTok };
    return {
      text,
      finishReason: finish === 'length' ? 'length' : 'stop',
      usage: normalized,
      usageReported: validUsage({ promptTokens: usage?.prompt_tokens, completionTokens: usage?.completion_tokens }),
      model: safeModel(model) ?? undefined,
    };
  }

  async *stream(messages: ChatMessage[], opts?: { maxTokens?: number; temperature?: number; signal?: AbortSignal }): AsyncIterable<CompletionChunk> {
    const res = await this.transport.postChat(this.body(messages, { ...opts, stream: true }), opts?.signal);
    await assertProviderResponse(res);
    if (!res.body) throw new Error('mistral: empty stream');
    const reader = (res.body as ReadableStream<Uint8Array>).getReader();
    const decoder = new TextDecoder();
    let buf = '';
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        if (buf.length > 8_000_000) throw new Error('mistral: stream limit');
        const lines = buf.split('\n');
        buf = lines.pop() ?? '';
        for (const line of lines) {
          const s = line.trim();
          if (!s.startsWith('data:')) continue;
          const payload = s.slice(5).trim();
          if (payload === '[DONE]') return;
          let j: { model?: string; usage?: { prompt_tokens?: number; completion_tokens?: number }; choices?: Array<{ delta?: { content?: unknown }; finish_reason?: string }> };
          try { j = JSON.parse(payload); } catch { continue; }
          const ch = j.choices?.[0];
          const usage = { promptTokens: j.usage?.prompt_tokens, completionTokens: j.usage?.completion_tokens };
          const model = safeModel(j.model) ?? undefined;
          if (validUsage(usage)) yield { usage, model };
          const delta = textContent(ch?.delta?.content);
          if (delta) yield { delta, model };
          if (ch?.finish_reason) yield { finishReason: ch.finish_reason === 'stop' ? 'stop' : ch.finish_reason === 'length' ? 'length' : 'error', model };
        }
      }
    } finally {
      try { await reader.cancel(); } catch { /* preserve provider failure */ }
      reader.releaseLock();
    }
  }
}

/** Reálny fetch transport s timeoutom (server-only). */
export function makeFetchTransport(cfg: { apiKey: string; baseUrl: string; timeoutMs: number }): ProviderTransport {
  return {
    async postChat(body: unknown, signal?: AbortSignal): Promise<Response> {
      /* Limit kryje len hlavičky; telo streamu hliadka readWithIdle (limit nečinnosti). */
      const headers = new AbortController();
      const timer = setTimeout(() => headers.abort(), cfg.timeoutMs);
      const merged = signal ? AbortSignal.any([signal, headers.signal]) : headers.signal;
      try {
        return await fetch(cfg.baseUrl + '/chat/completions', {
        method: 'POST',
        redirect: 'error',
        headers: {
          'Authorization': `Bearer ${cfg.apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(body),
        signal: merged,
        });
      } catch (error) {
        if (signal?.aborted) throw signal.reason ?? error;
        throw new ProviderError(headers.signal.aborted ? 'timeout' : 'network');
      } finally {
        clearTimeout(timer);
      }
    },
  };
}

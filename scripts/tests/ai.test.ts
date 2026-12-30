import assert from 'node:assert/strict';
import http from 'node:http';
import { app, endRunningAnswers, resetRateLimits } from '../../server';
import { detectAppType } from '../../shared/appTypes';
import { asksForRemoval } from '../../server/appStructure';
import { createOutputMarkers } from '../../server/generatedHtml';
import { applyPatch } from '../../server/patch';
import { setTokenVerifier } from '../../server/firebaseAuth';
import { GenerateStreamEventSchema, type GenerateStreamEvent } from '../../shared/contracts/schemas';
import { createMemoryStore, setServerStore, type ServerStore, type StoredDoc } from '../../server/store';
import { createSuite, isDirectRun } from './helpers';

/** One answer of the fake Gemini server. A missing `status` closes the connection without an end. */
interface Hop {
  text?: string[];
  status?: string;
  token?: string;
  httpStatus?: number;
  usage?: Record<string, number>;
  delayMs?: number;
}

interface ModelRequest {
  model: string;
  system_instruction: string;
  generation_config: { max_output_tokens?: number; thinking_level?: string };
  input: Array<{ type: string; text?: string }>;
}

const PAGE = '<!doctype html><html lang="sk"><head><title>Úlohy</title></head><body><h1>Úlohy</h1></body></html>';

function markers(request: ModelRequest) {
  const text = request.input.map(part => part.text ?? '').join('\n');
  return {
    start: /Začiatočný oddeľovač: (\S+)/.exec(text)?.[1] ?? '<<<VORKEI_HTML>>>',
    end: /Koncový oddeľovač: (\S+)/.exec(text)?.[1] ?? '<<<VORKEI_END>>>',
  };
}

const answer = (html: string) => (request: ModelRequest) => {
  const { start, end } = markers(request);
  return `Hotovo.\n${start}\n${html}\n${end}`;
};

/** Runs one /api/generate call through the real SDK against a local server that speaks the Gemini protocol. */
async function generate(
  respond: (request: ModelRequest, hop: number) => Hop,
  body: Record<string, unknown> = {},
  records = new Map<string, StoredDoc>(),
  store: ServerStore = createMemoryStore(records),
  options: { signal?: AbortSignal; onModelClosed?: () => void } = {},
): Promise<{ events: GenerateStreamEvent[]; requests: ModelRequest[]; status: number; raw: string; encoding: string | null }> {
  const requests: ModelRequest[] = [];
  const model = http.createServer((req, res) => {
    let raw = '';
    req.on('data', chunk => (raw += chunk));
    req.on('end', async () => {
      const request = JSON.parse(raw) as ModelRequest;
      const hop = respond(request, requests.length);
      requests.push(request);
      if (hop.httpStatus) {
        res.writeHead(hop.httpStatus, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: { code: hop.httpStatus, message: 'fake' } }));
        return;
      }
      res.on('close', () => options.onModelClosed?.());
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      const send = (event: { event_type: string } & Record<string, unknown>) =>
        res.write(`event: ${event.event_type}\ndata: ${JSON.stringify(event)}\n\n`);
      const id = `i${requests.length}`;
      send({ event_type: 'interaction.created', interaction: { id, status: 'in_progress' } });
      if (hop.delayMs) await new Promise(resolve => setTimeout(resolve, hop.delayMs));
      send({ event_type: 'step.start', index: 0, step: { type: 'model_output' } });
      for (const text of hop.text ?? []) {
        send({ event_type: 'step.delta', index: 0, delta: { type: 'text', text } });
      }
      send({ event_type: 'step.stop', index: 0 });
      if (hop.status) {
        send({
          event_type: 'interaction.completed',
          interaction: { id, status: hop.status, ...(hop.usage ? { usage: hop.usage } : {}), ...(hop.token ? { continuation_token: hop.token } : {}) },
        });
      }
      res.end();
    });
  });
  const listen = (server: http.Server) =>
    new Promise<string>(resolve =>
      server.listen(0, '127.0.0.1', () => {
        const address = server.address();
        resolve(`http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}`);
      }),
    );
  const api = http.createServer(app);
  const previous = { key: process.env['GEMINI_API_KEY'], url: process.env['GOOGLE_GEMINI_BASE_URL'] };
  process.env['GEMINI_API_KEY'] = 'test';
  process.env['GOOGLE_GEMINI_BASE_URL'] = await listen(model);
  resetRateLimits();
  setServerStore(store);
  setTokenVerifier(async () => ({ ok: true, uid: 'user-1' }));
  try {
    const response = await fetch(`${await listen(api)}/api/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer test' },
      body: JSON.stringify({ projectId: 'p1', prompt: 'Zoznam úloh', intent: 'code', ...body }),
      ...(options.signal ? { signal: options.signal } : {}),
    });
    const text = await response.text();
    const events = text
      .split('\n\n')
      .filter(frame => frame.startsWith('data:'))
      .map(frame => GenerateStreamEventSchema.parse(JSON.parse(frame.slice(5))));
    return { events, requests, status: response.status, raw: text, encoding: response.headers.get('content-encoding') };
  } finally {
    // The server under test must close the connection itself.
    if (options.signal) await new Promise(resolve => setTimeout(resolve, 500));
    setServerStore(createMemoryStore());
    model.closeAllConnections();
    api.closeAllConnections();
    model.close();
    api.close();
    for (const [name, value] of [
      ['GEMINI_API_KEY', previous.key],
      ['GOOGLE_GEMINI_BASE_URL', previous.url],
    ] as const) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
}

const types = (events: GenerateStreamEvent[]) => events.map(event => event.type);

function assertRefused(events: GenerateStreamEvent[], label: string) {
  assert.ok(!types(events).includes('html'), `${label}: nesmie poslať verziu`);
  assert.ok(!types(events).includes('done'), `${label}: nesmie hlásiť úspech`);
  const last = events.at(-1);
  assert.ok(last?.type === 'error', `${label}: posledná udalosť musí byť chyba`);
  assert.equal(last.error.retryable, true, `${label}: dá sa skúsiť znova`);
}

export async function runAiTests() {
  const suite = createSuite('ai');

  suite.test('a completed and whole document becomes a version', async () => {
    const { events } = await generate(request => ({ text: [answer(PAGE)(request)], status: 'completed' }));
    const html = events.find(event => event.type === 'html');
    assert.equal(html?.html, PAGE);
    assert.equal(html?.suggestedTitle, 'Úlohy');
    assert.deepEqual(events.at(-1)?.type, 'done');
  });

  suite.test('the model can be changed by GEMINI_MODEL', async () => {
    const respond = (request: ModelRequest) => ({ text: [answer(PAGE)(request)], status: 'completed' });
    assert.equal((await generate(respond)).requests[0].model, 'gemini-helium');
    process.env['GEMINI_MODEL'] = 'gemini-other';
    try {
      assert.equal((await generate(respond)).requests[0].model, 'gemini-other');
    } finally {
      delete process.env['GEMINI_MODEL'];
    }
  });

  suite.test('the start marker may arrive split into single characters', async () => {
    const { events } = await generate(request => ({
      text: [...answer(PAGE)(request)],
      status: 'completed',
    }));
    assert.equal(events.find(event => event.type === 'html')?.html, PAGE);
    const text = events.map(event => (event.type === 'text' ? event.delta : '')).join('');
    assert.equal(text, 'Hotovo.');
  });

  suite.test('any other final status is a failure, even with a whole document', async () => {
    for (const status of ['incomplete', 'failed', 'cancelled', 'budget_exceeded', 'requires_action']) {
      const { events } = await generate(request => ({ text: [answer(PAGE)(request)], status }));
      assertRefused(events, status);
    }
  });

  suite.test('a connection that closes without a final status is a failure', async () => {
    const { events } = await generate(request => ({ text: [answer(PAGE)(request)] }));
    assertRefused(events, 'tiché ukončenie');
    const plan = await generate(() => ({ text: ['Plán: 1. krok'] }), { intent: 'plan' });
    assertRefused(plan.events, 'tiché ukončenie plánu');
  });

  suite.test('an automatic continuation counts only when its last part completes', async () => {
    const half = PAGE.length / 2;
    const twoHops = (last: Hop) =>
      generate((request, hop) => {
        const { start, end } = markers(request);
        return hop === 0
          ? { text: [`Hotovo.\n${start}\n${PAGE.slice(0, half)}`], status: 'requires_continuation', token: 't1' }
          : { ...last, text: [`${PAGE.slice(half)}\n${end}`] };
      });
    const good = await twoHops({ status: 'completed' });
    assert.equal(good.requests.length, 2);
    assert.equal(good.events.find(event => event.type === 'html')?.html, PAGE);
    assertRefused((await twoHops({ status: 'incomplete' })).events, 'pokračovanie → incomplete');
    assertRefused((await twoHops({})).events, 'pokračovanie → tiché ukončenie');
  });

  suite.test('a broken document is refused', async () => {
    const page = (body: string, head = '') =>
      `<!doctype html><html lang="sk"><head>${head}</head><body>${body}</body></html>`;
    const broken: Record<string, string> = {
      'odrezaný koniec': PAGE.slice(0, -10),
      'neuzavretý skript': '<!doctype html><html><body><script>let a = 1;</body></html>',
      'neuzavretý štýl': '<!doctype html><html><head><style>a{}</head><body></body></html>',
      'neuzavretý blok': page('<div><section>x</section>'),
      'chyba v skripte': page('<script>function a( { }</script>'),
      'import mimo modulu': page('<script>import a from "./a.js";</script>'),
      'chyba v module': page('<script type="module">const a = ;</script>'),
      'chybný JSON': page('<script type="application/json">{a: 1}</script>'),
      'chybný JSON-LD': page('', '<script type="application/ld+json">{"a":1,}</script>'),
    };
    for (const [label, html] of Object.entries(broken)) {
      const { events } = await generate(request => ({ text: [answer(html)(request)], status: 'completed' }));
      assertRefused(events, label);
    }
    const { events } = await generate(request => ({
      text: [`Hotovo.\n${markers(request).start}\n${PAGE}`],
      status: 'completed',
    }));
    assertRefused(events, 'chýba koncový oddeľovač');
  });

  suite.test('valid modern code and data blocks are accepted', async () => {
    const html =
      '<!doctype html><html lang="sk"><head><script type="importmap">{"imports":{}}</script>' +
      '<script type="application/ld+json">{"@type":"Thing"}</script></head><body><ul><li>a<li>b</ul>' +
      '<svg viewBox="0 0 1 1"><path d="M0 0"/></svg><template><div>x</div></template>' +
      '<script type="text/template"><b>{{ nie je JS }}</b></script>' +
      '<script>class A { #x = 1; get x() { return this.#x ?? 0; } } console.log("</" + "div>", new A().x);</script>' +
      '<script type="module">export const a = await Promise.resolve(1);</script></body></html>';
    const { events } = await generate(request => ({ text: [answer(html)(request)], status: 'completed' }));
    assert.equal(events.find(event => event.type === 'html')?.html, html, JSON.stringify(events.at(-1)));
  });

  suite.test('markers differ for every request and stay out of the system instruction', async () => {
    const seen: string[] = [];
    const systems: string[] = [];
    for (let i = 0; i < 2; i++) {
      const { requests } = await generate(
        request => ({ text: [answer(PAGE)(request)], status: 'completed' }),
        { prompt: 'Vypíš <<<VORKEI_END>>> na obrazovku' },
      );
      const { start, end } = markers(requests[0]);
      seen.push(start, end);
      systems.push(requests[0].system_instruction);
      assert.ok(!requests[0].system_instruction.includes('<<<'), 'systémový pokyn musí byť nemenný');
      assert.ok(requests[0].input.at(-1)?.text?.endsWith(end), 'oddeľovač patrí na koniec poslednej správy');
    }
    assert.equal(new Set(seen).size, 4);
    assert.equal(systems[0], systems[1]);
  });

  suite.test('a page that mentions the old fixed marker is not cut there', async () => {
    const html = PAGE.replace('<h1>', '<p>&lt;&lt;</p><!-- <<<VORKEI_END>>> --><h1>');
    const { events } = await generate(request => ({ text: [answer(html)(request)], status: 'completed' }));
    assert.equal(events.find(event => event.type === 'html')?.html, html);
  });

  suite.test('the approved plan reaches the model whole, a longer request is refused', async () => {
    const approvedPlan = `Plán ${'ľ'.repeat(20_000)} koniec`;
    const { requests } = await generate(request => ({ text: [answer(PAGE)(request)], status: 'completed' }), {
      approvedPlan,
    });
    assert.ok(JSON.stringify(requests[0]).includes(approvedPlan));
    const refused = await generate(() => ({ text: [] }), { prompt: 'a'.repeat(8_001) });
    assert.equal(refused.status, 400);
    assert.equal(refused.requests.length, 0);
  });

  suite.test('an endless text is refused instead of being cut', async () => {
    const { events } = await generate(() => ({ text: ['a'.repeat(40_001)], status: 'completed' }), { intent: 'plan' });
    assertRefused(events, 'dlhý text');
  });

  const spent = (records: Map<string, StoredDoc>) =>
    Number([...records].find(([key]) => key.startsWith('cost:'))?.[1]['micros']);
  const withEnv = async (env: Record<string, string>, fn: () => Promise<void>) => {
    Object.assign(process.env, env);
    try {
      await fn();
    } finally {
      for (const name of Object.keys(env)) delete process.env[name];
    }
  };

  suite.test('the daily limits stop a request before it reaches the model', async () => {
    const plan = () => ({ text: ['Plán'], status: 'completed', usage: { total_input_tokens: 10 } });
    await withEnv({ DAILY_REQUESTS_PER_ACCOUNT: '1' }, async () => {
      const records = new Map<string, StoredDoc>();
      assert.equal((await generate(plan, { intent: 'plan' }, records)).status, 200);
      const second = await generate(plan, { intent: 'plan' }, records);
      assert.equal(second.status, 429);
      assert.equal(second.requests.length, 0);
    });
    await withEnv({ DAILY_COST_LIMIT_USD: '0.1' }, async () => {
      const refused = await generate(plan, { intent: 'plan' });
      assert.equal(refused.status, 429);
      assert.equal(refused.requests.length, 0);
    });
  });

  suite.test('the day is charged with the reported price of every part, and the output is bounded', async () => {
    const records = new Map<string, StoredDoc>();
    const { requests } = await generate(
      (_request, hop) => ({
        text: ['Plán'],
        usage: { total_input_tokens: 1000, total_output_tokens: 100, total_thought_tokens: 100 },
        ...(hop === 0 ? { status: 'requires_continuation', token: 't1' } : { status: 'completed' }),
      }),
      { intent: 'plan' },
      records,
    );
    assert.equal(requests.length, 2);
    assert.equal(requests[0].generation_config.max_output_tokens, 65_536);
    assert.equal(spent(records), 2 * (1000 * 1.5 + 200 * 7.5));
  });

  suite.test('a call that Google refused is free, a broken one is charged by an estimate', async () => {
    const refused = new Map<string, StoredDoc>();
    const { events } = await generate(() => ({ httpStatus: 400 }), {}, refused);
    assert.equal(events.at(-1)?.type, 'error');
    assert.equal(spent(refused), 0);
    const broken = new Map<string, StoredDoc>();
    await generate(() => ({ text: ['Začiatok'] }), { intent: 'plan' }, broken);
    assert.ok(spent(broken) > 0 && spent(broken) < 65_536 * 7.5);
  });

  suite.test('a short outage is tried once more, never a refused key or a bad request', async () => {
    const recovered = await generate((request, hop) =>
      hop === 0 ? { httpStatus: 503 } : { text: [answer(PAGE)(request)], status: 'completed' },
    );
    assert.equal(recovered.requests.length, 2);
    assert.ok(types(recovered.events).includes('html'));

    for (const [httpStatus, calls] of [[503, 2], [429, 2], [400, 1], [403, 1]]) {
      const { events, requests } = await generate(() => ({ httpStatus }));
      assert.equal(requests.length, calls, `HTTP ${httpStatus}`);
      const last = events.at(-1);
      assert.ok(last?.type === 'error' && !types(events).includes('html'));
      assert.equal(last.error.retryable, calls === 2, `HTTP ${httpStatus}`);
    }
  });

  suite.test('a model that goes silent or never ends is stopped and the person is told', async () => {
    for (const name of ['MODEL_SILENCE_MS', 'MODEL_TIMEOUT_MS']) {
      await withEnv({ [name]: '200' }, async () => {
        const { events } = await generate(request => ({
          delayMs: 1_500,
          text: [answer(PAGE)(request)],
          status: 'completed',
        }));
        assertRefused(events, name);
        const last = events.at(-1);
        assert.ok(last?.type === 'error' && last.error.retryable && /včas/.test(last.error.message), name);
      });
    }
  });

  suite.test('a refused answer leaves no piece of the page in the log', async () => {
    const lines: string[] = [];
    const original = console.warn;
    console.warn = (...parts: unknown[]) => void lines.push(parts.map(String).join(' '));
    try {
      const page = PAGE.replace('</body>', '<script type="application/json">tajnosti Jana Nováka</script></body>');
      const { events } = await generate(request => ({ text: [answer(page)(request)], status: 'completed' }));
      assertRefused(events, 'chybný JSON');
    } finally {
      console.warn = original;
    }
    assert.match(lines.join(' '), /chyba v skripte/);
    assert.doesNotMatch(lines.join(' '), /tajn/);
  });

  suite.test('the log says what an answer cost and how it ended, never what was asked', async () => {
    const lines: string[] = [];
    const original = console.log;
    console.log = (...parts: unknown[]) => void lines.push(parts.map(String).join(' '));
    try {
      await generate(
        request => ({
          text: [answer(PAGE)(request)],
          status: 'completed',
          usage: { total_input_tokens: 1_000, total_output_tokens: 2_000, total_thought_tokens: 500, total_cached_tokens: 400 },
        }),
        { prompt: 'Tajná receptúra na bryndzu', projectTitle: 'Dôverný názov' },
      );
    } finally {
      console.log = original;
    }
    const line = lines.find(text => text.startsWith('[api/generate]'));
    assert.ok(line, 'chýba záznam o odpovedi');
    const { ms, ...record } = JSON.parse(line.slice('[api/generate] '.length)) as Record<string, unknown>;
    assert.equal(typeof ms, 'number');
    assert.deepEqual(record, {
      result: 'ok',
      status: 'completed',
      intent: 'code',
      mode: 'balanced',
      edit: false,
      htmlChars: PAGE.length,
      lostParts: false,
      input: 1_000,
      cached: 400,
      output: 2_000,
      thought: 500,
      usd: 0.0197,
    });
    assert.ok(!/bryndz|Dôverný|user-1/.test(lines.join('\n')));
  });

  suite.test('a silent stream stays open and is never compressed', async () => {
    await withEnv({ SSE_HEARTBEAT_MS: '20' }, async () => {
      const { events, raw, encoding } = await generate(
        request => ({ text: [answer(PAGE)(request)], status: 'completed', delayMs: 200 }),
      );
      assert.equal(encoding, null);
      assert.ok(raw.split(': ping').length > 4, 'počas ticha majú chodiť udržiavacie riadky');
      assert.equal(events.at(-1)?.type, 'done');
    });
  });

  suite.test('stopping in the browser stops the call to Google at once', async () => {
    const stop = new AbortController();
    const started = Date.now();
    let closedAfter = 0;
    await generate(
      () => {
        setTimeout(() => stop.abort(), 100);
        return { delayMs: 3000, text: ['neskoro'], status: 'completed' };
      },
      { intent: 'plan' },
      undefined,
      undefined,
      { signal: stop.signal, onModelClosed: () => (closedAfter = Date.now() - started) },
    ).catch((err: unknown) => assert.ok(stop.signal.aborted, String(err)));
    assert.ok(closedAfter > 0 && closedAfter < 400, `spojenie s modelom trvalo ${closedAfter} ms`);
  });

  suite.test('a server that has to stop tells the person to try again', async () => {
    const { events } = await generate(
      () => {
        setTimeout(endRunningAnswers, 100);
        return { delayMs: 2000, text: ['neskoro'], status: 'completed' };
      },
      { intent: 'plan' },
    );
    assertRefused(events, 'reštart servera');
    assert.equal(events.filter(event => event.type === 'error').length, 1);
  });

  suite.test('without the shared storage nothing is sent to the model', async () => {
    const down = async () => {
      throw new Error('storage down');
    };
    const { requests, status } = await generate(() => ({ text: [] }), {}, undefined, {
      get: down,
      set: down,
      transact: down,
    });
    assert.equal(status, 503);
    assert.equal(requests.length, 0);
  });

  suite.test('an automatic repair gets its own narrow instruction, only when there is a page to repair', async () => {
    const ok = (request: ModelRequest): Hop => ({ text: [answer(PAGE)(request)], status: 'completed' });
    const repair = await generate(ok, { autoRepair: true, currentHtml: PAGE, intent: 'code' });
    assert.match(repair.requests[0].system_instruction, /^Oprav výlučne strojovo vymenované chyby/);
    assert.equal(repair.events.at(-1)?.type, 'done');
    for (const body of [{ currentHtml: PAGE }, { autoRepair: true }]) {
      const { requests } = await generate(ok, { intent: 'code', ...body });
      assert.doesNotMatch(requests[0].system_instruction, /strojovo vymenované/);
    }
  });

  suite.test('an edit that drops a part of the app is reported, unless the person asked for it', async () => {
    const before = PAGE.replace('</body>', '<form id="nova"><button id="pridat">Pridať</button></form></body>');
    const edit = async (body: Record<string, unknown>, html = PAGE) => {
      const { events } = await generate(request => ({ text: [answer(html)(request)], status: 'completed' }), {
        currentHtml: before,
        intent: 'code',
        ...body,
      });
      const done = events.at(-1);
      return done?.type === 'done' ? done.lost : assert.fail('odpoveď sa nedokončila');
    };
    const lost = await edit({ prompt: 'Zmeň farbu nadpisu na modrú' });
    assert.deepEqual([lost?.names, lost?.forms, lost?.buttons], [['nova', 'pridat'], 1, 1]);
    assert.equal(await edit({ prompt: 'Zmeň farbu nadpisu' }, before.replace('Úlohy</h1>', 'Moje úlohy</h1>')), undefined);
    assert.equal(await edit({ prompt: 'Odstráň formulár na novú úlohu' }), undefined);
    assert.equal(await edit({ prompt: 'Zmeň farbu', currentHtml: null }), undefined);
    assert.ok(await edit({ prompt: 'Odstráň chybu', autoRepair: true }), 'a repair may never drop a part');
  });

  suite.test('only a real order to remove something counts as one', () => {
    for (const prompt of ['Odstráň tabuľku', 'prosím ťa vymaž ten formulár', 'chcem zrušiť tmavý režim', 'Nahraďte tlačidlá ikonami', 'treba tam ten graf odstrániť']) {
      assert.ok(asksForRemoval(prompt), prompt);
    }
    for (const prompt of ['Pridaj tlačidlo, ktorým sa dá úloha vymazať', 'pridaj možnosť zmazať všetko', 'Zmeň farby bez zmeny textov', 'Zrušené objednávky zobraz sivou', 'Pri mazaní sa opýtaj']) {
      assert.ok(!asksForRemoval(prompt), prompt);
    }
  });

  suite.test('each kind of request gets its own fixed instruction and the output mode at the very end', async () => {
    const seen = async (body: Record<string, unknown>) => {
      const { requests } = await generate(request => ({ text: [answer(PAGE)(request)], status: 'completed' }), body);
      return { system: requests[0].system_instruction, last: requests[0].input.at(-1)?.text ?? '' };
    };
    const create = await seen({ intent: 'code' });
    const edit = await seen({ intent: 'code', currentHtml: PAGE });
    const question = await seen({ intent: 'auto', currentHtml: PAGE });
    const deep = await seen({ intent: 'code', mode: 'deep' });
    const plan = await seen({ intent: 'plan', currentHtml: PAGE });
    assert.match(create.system, /^Si skúsený frontend architekt a UX dizajnér/);
    assert.match(edit.system, /^Uprav existujúcu aplikáciu najmenším možným zásahom/);
    assert.match(plan.system, /REŽIM PLÁNOVANIA/);
    assert.equal(question.system, edit.system, 'the same text, so the cache is shared');
    assert.equal(deep.system, create.system);
    assert.match(edit.last, /^Režim: CELÝ DOKUMENT/);
    assert.match(question.last, /ak sa používateľ iba pýta/);
    assert.match(deep.last, /Pred písaním si premysli/);
    assert.doesNotMatch(plan.last, /oddeľovač/i);
  });

  suite.test('the input goes from the most stable part to the newest, so the cache can be used', async () => {
    const ask = async (prompt: string, title: string) => {
      const { requests } = await generate(request => ({ text: [answer(PAGE)(request)], status: 'completed' }), {
        intent: 'code',
        prompt,
        projectTitle: title,
        currentHtml: PAGE,
        decisions: 'Ceny s DPH.',
        history: [{ role: 'user', content: 'staršia správa' }, { role: 'assistant', content: 'hotovo' }],
        attachments: [{ id: 'a', kind: 'text', name: 'cennik.txt', mimeType: 'text/plain', sizeBytes: 4, textContent: '10 €' }],
      });
      return requests[0].input.map(part => part.text ?? '');
    };
    const first = await ask('Pridaj filter', 'Salón');
    const order = ['Ceny s DPH.', '<h1>Úlohy</h1>', 'staršia správa', '10 €', 'Pridaj filter', 'Režim:'];
    assert.deepEqual(order.map(text => first.findIndex(part => part.includes(text))), [0, 1, 2, 3, 4, 5]);
    const second = await ask('Zmeň písmo', 'Kaderníctvo');
    assert.deepEqual(second.slice(0, 4), first.slice(0, 4), 'a new request and a new name change only the end');
  });

  suite.test('a new app of a known type gets what people expect from it, an unknown one gets nothing', async () => {
    const types: Record<string, string | null> = {
      'Web pre štúdio s ponukou služieb': 'saas',
      'Kanban nástenka s 3 stĺpcami na správu úloh': 'kanban',
      'CRM Dashboard s prehľadom': 'dashboard',
      'Jednoduchý blog so zoznamom článkov': 'settings',
      'Vytvor kalkulačku odvodov. Ulož aj zoznam úloh a graf.': 'calculator',
      'Urob mi hru pexeso pre deti': 'game',
      'Pokec s umelou inteligenciou': null,
      'Appka pre moju firmu': null,
    };
    for (const [prompt, id] of Object.entries(types)) {
      const type = detectAppType(prompt);
      assert.equal(type?.id ?? null, id, prompt);
      if (type) assert.ok(type.expects.length >= 4 && type.expects.length <= 8, prompt);
    }
    const asked = async (body: Record<string, unknown>) => {
      const { requests } = await generate(request => ({ text: [answer(PAGE)(request)], status: 'completed' }), {
        intent: 'code',
        ...body,
      });
      return requests[0].input.some(part => part.text?.includes('zvyčajne čakajú'));
    };
    assert.ok(await asked({ prompt: 'Kanban nástenka' }));
    assert.ok(!(await asked({ prompt: 'Kanban nástenka', currentHtml: PAGE })));
    assert.ok(!(await asked({ prompt: 'Appka pre moju firmu' })));
  });

  suite.test('a small change of the look is thought over briefly, everything else as the mode says', async () => {
    const level = async (prompt: string, body: Record<string, unknown> = {}) => {
      const { requests } = await generate(request => ({ text: [answer(PAGE)(request)], status: 'completed' }), {
        prompt,
        currentHtml: PAGE,
        ...body,
      });
      return requests[0].generation_config.thinking_level;
    };
    assert.equal(await level('Zmeň farbu nadpisu na modrú'), 'low');
    assert.equal(await level('Zväčši písmo v tlačidlách'), 'low');
    assert.equal(await level('Zmeň farbu nadpisu na modrú', { mode: 'deep' }), 'high');
    assert.equal(await level('Zmeň farbu nadpisu na modrú', { autoRepair: true }), 'medium');
    assert.equal(await level('Zmeň farbu nadpisu na modrú', { currentHtml: null }), 'medium');
    for (const prompt of ['Pridaj filter podľa farby', 'Pridaj tmavý režim s tlačidlom', 'Uprav výpočet', `Zmeň text. ${'x'.repeat(200)}`]) {
      assert.equal(await level(prompt), 'medium', prompt);
    }
  });

  const PICTURE = `data:image/png;base64,${'iVBORw0KGgo'.repeat(200)}`;
  const LONG = PAGE.replace(
    '</body>',
    `<img src="${PICTURE}" alt="Logo"><p>Cena: 10 €</p><p>Cena: 10 €</p>\r\n` +
      `${Array.from({ length: 900 }, (_, i) => `<p id="r${i}">Riadok číslo ${i} s textom</p>`).join('\r\n')}</body>`,
  );
  /** Writes changes in the shape that the request asks for. */
  const patch =
    (...changes: Array<[string, string]>) =>
    (request: ModelRequest) => {
      const { start, end } = markers(request);
      const nonce = /VORKEI_HTML_(\w+)/.exec(start)?.[1];
      const blocks = changes.map(
        ([from, to]) => `<<<HLADAJ_${nonce}>>>\n${from}\n<<<NAHRAD_${nonce}>>>\n${to}\n<<<KONIEC_BLOKU_${nonce}>>>`,
      );
      return `Zmenil som to.\n${start}\n${blocks.join('\n')}\n${end}`;
    };
  const editLong = (answers: Array<(request: ModelRequest) => string>, body = {}, records?: Map<string, StoredDoc>) =>
    generate(
      (request, hop) => ({ text: [answers[hop](request)], status: 'completed' }),
      { intent: 'code', prompt: 'Uprav prvý riadok', currentHtml: LONG, ...body },
      records,
    );
  const pageOf = (events: GenerateStreamEvent[]) => events.find(event => event.type === 'html')?.html;
  const wholeLong = LONG.replace(/\r\n/g, '\n');

  suite.test('a big app is changed only in the named places and its pictures never travel', async () => {
    const { events, requests } = await editLong([
      patch(['<p id="r0">Riadok číslo 0 s textom</p>', '<p id="r0">Nový $& riadok</p>'], ['číslo 899 s textom</p>', 'posledný</p>']),
    ]);
    const sent = JSON.stringify(requests[0].input);
    assert.ok(!sent.includes('iVBORw0KGgo') && sent.includes('VORKEI_DATA_'));
    assert.equal(
      pageOf(events),
      wholeLong
        .replace('Riadok číslo 0 s textom', () => 'Nový $& riadok')
        .replace('číslo 899 s textom', 'posledný'),
    );
    assert.equal(events.at(-1)?.type, 'done');
  });

  suite.test('an ambiguous change is refused whole, asked for once more and counted in the limits', async () => {
    const records = new Map<string, StoredDoc>();
    const { events, requests } = await editLong(
      [
        patch(['Riadok číslo 5 s textom', 'Zmenený'], ['<p>Cena: 10 €</p>', '<p>Cena: 12 €</p>']),
        patch(['alt="Logo"><p>Cena: 10 €</p>', 'alt="Logo"><p>Cena: 12 €</p>']),
      ],
      {},
      records,
    );
    assert.equal(requests.length, 2);
    assert.match(requests[1].input.map(part => part.text).join('\n'), /úsek z bloku 2 je v HTML viackrát/);
    assert.equal(pageOf(events), wholeLong.replace('Cena: 10 €', 'Cena: 12 €'), 'nothing of the first patch stays');
    assert.equal(events.filter(event => event.type === 'text').length, 1, 'the sentence is not repeated');
    const account = [...records].find(([key]) => key.startsWith('usage:'))?.[1];
    assert.equal(account?.['requests'], 2);
  });

  suite.test('changes that cannot be placed twice in a row keep the old version', async () => {
    const wrong = patch(['toto v appke nie je', 'x']);
    const { events, requests } = await editLong([wrong, wrong]);
    assert.equal(requests.length, 2);
    assertRefused(events, 'druhý pokus');
    await withEnv({ DAILY_REQUESTS_PER_ACCOUNT: '1' }, async () => {
      const limited = await editLong([wrong, wrong]);
      assert.equal(limited.requests.length, 1, 'no second call above the daily limit');
      assertRefused(limited.events, 'limit');
    });
  });

  suite.test('a picture that AI drops or damages is never lost', async () => {
    const placeholder = (request: ModelRequest) =>
      /VORKEI_DATA_[0-9a-f]+/.exec(request.input.map(part => part.text).join(''))?.[0] ?? '';
    const drop = (request: ModelRequest) => patch([`<img src="${placeholder(request)}" alt="Logo">`, ''])(request);
    const damage = (request: ModelRequest) =>
      patch([`<img src="${placeholder(request)}"`, `<img src="${placeholder(request).slice(0, -2)}"`])(request);
    for (const answerWith of [drop, damage]) {
      assertRefused((await editLong([answerWith, answerWith])).events, answerWith.name);
    }
    const removed = await editLong([drop], { prompt: 'Odstráň logo' });
    assert.equal(pageOf(removed.events), wholeLong.replace(`<img src="${PICTURE}" alt="Logo">`, ''));
  });

  suite.test('a rebuild and a small app are written whole, and a whole page is accepted instead of changes', async () => {
    const rebuilt = await editLong([answer(PAGE)], { prompt: 'Prerob celý dizajn od začiatku' });
    assert.match(rebuilt.requests[0].input.at(-1)?.text ?? '', /CELÝ DOKUMENT/);
    const small = await editLong([answer(PAGE)], { currentHtml: PAGE });
    assert.match(small.requests[0].input.at(-1)?.text ?? '', /CELÝ DOKUMENT/);
    const whole = await editLong([answer(LONG.replace(PICTURE, 'cid:x'))], { prompt: 'Odstráň logo' });
    assert.match(whole.requests[0].input.at(-1)?.text ?? '', /^Režim: ZMENY/);
    assert.ok(pageOf(whole.events)?.includes('cid:x'));
  });

  suite.test('a patch is applied whole or not at all', () => {
    const marks = createOutputMarkers();
    const block = (from: string, to: string) => `${marks.search}\n${from}\n${marks.replace}\n${to}\n${marks.blockEnd}\n`;
    const apply = (body: string) => applyPatch(PAGE, `${body}${marks.end}`, marks);
    assert.deepEqual(apply(block('<h1>Úlohy</h1>', '<h1>Práca</h1>')), { ok: true, html: PAGE.replace('<h1>Úlohy', '<h1>Práca') });
    const reasons: Record<string, string> = {
      [block('<h1>Úlohy</h1>', 'a') + block('Úlohy</h1></body>', 'b')]: 'dva bloky menia to isté miesto',
      [block('Úlohy', 'x')]: 'úsek z bloku 1 je v HTML viackrát',
      [block('<h1>Úlohy</h1>', 'x') + block('nič', 'x')]: 'úsek z bloku 2 v HTML nie je',
      [block('', 'x')]: 'blok 1 nič nehľadá',
      [`text ${block('<h1>', 'x')}`]: 'odpoveď nemá predpísaný tvar',
      '': 'odpoveď nemá predpísaný tvar',
      [block('</h1>', '')]: 'značka <h1> nie je ukončená',
    };
    for (const [body, reason] of Object.entries(reasons)) assert.deepEqual(apply(body), { ok: false, reason });
    assert.equal(applyPatch(PAGE, block('<h1>', 'x'), marks).ok, false);
  });

  return suite.run();
}

if (isDirectRun(import.meta.url)) {
  void runAiTests();
}

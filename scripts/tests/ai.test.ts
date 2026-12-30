import assert from 'node:assert/strict';
import http from 'node:http';
import { app, resetRateLimits } from '../../server';
import { setTokenVerifier } from '../../server/firebaseAuth';
import { GenerateStreamEventSchema, type GenerateStreamEvent } from '../../shared/contracts/schemas';
import { createSuite, isDirectRun } from './helpers';

/** One answer of the fake Gemini server. A missing `status` closes the connection without an end. */
interface Hop {
  text?: string[];
  status?: string;
  token?: string;
  httpStatus?: number;
}

interface ModelRequest {
  system_instruction: string;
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
): Promise<{ events: GenerateStreamEvent[]; requests: ModelRequest[]; status: number }> {
  const requests: ModelRequest[] = [];
  const model = http.createServer((req, res) => {
    let raw = '';
    req.on('data', chunk => (raw += chunk));
    req.on('end', () => {
      const request = JSON.parse(raw) as ModelRequest;
      const hop = respond(request, requests.length);
      requests.push(request);
      if (hop.httpStatus) {
        res.writeHead(hop.httpStatus, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: { code: hop.httpStatus, message: 'fake' } }));
        return;
      }
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      const send = (event: { event_type: string } & Record<string, unknown>) =>
        res.write(`event: ${event.event_type}\ndata: ${JSON.stringify(event)}\n\n`);
      const id = `i${requests.length}`;
      send({ event_type: 'interaction.created', interaction: { id, status: 'in_progress' } });
      send({ event_type: 'step.start', index: 0, step: { type: 'model_output' } });
      for (const text of hop.text ?? []) {
        send({ event_type: 'step.delta', index: 0, delta: { type: 'text', text } });
      }
      send({ event_type: 'step.stop', index: 0 });
      if (hop.status) {
        send({
          event_type: 'interaction.completed',
          interaction: { id, status: hop.status, ...(hop.token ? { continuation_token: hop.token } : {}) },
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
  setTokenVerifier(async () => ({ ok: true, uid: 'user-1' }));
  try {
    const response = await fetch(`${await listen(api)}/api/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer test' },
      body: JSON.stringify({ projectId: 'p1', prompt: 'Zoznam úloh', intent: 'code', ...body }),
    });
    const text = await response.text();
    const events = text
      .split('\n\n')
      .filter(frame => frame.startsWith('data:'))
      .map(frame => GenerateStreamEventSchema.parse(JSON.parse(frame.slice(5))));
    return { events, requests, status: response.status };
  } finally {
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

  return suite.run();
}

if (isDirectRun(import.meta.url)) {
  void runAiTests();
}

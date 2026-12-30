import http from 'node:http';

/** One answer of the fake Gemini server. A missing `status` closes the connection without an end. */
export interface Hop {
  text?: string[];
  status?: string;
  token?: string;
  httpStatus?: number;
  /** What Google writes when it refuses the call. */
  message?: string;
  usage?: Record<string, number>;
  delayMs?: number;
}

export interface ModelRequest {
  model: string;
  system_instruction: string;
  generation_config: { max_output_tokens?: number; thinking_level?: string };
  input: Array<{ type: string; text?: string }>;
}

export function markers(request: ModelRequest) {
  const text = request.input.map(part => part.text ?? '').join('\n');
  return {
    start: /Začiatočný oddeľovač: (\S+)/.exec(text)?.[1] ?? '<<<VORKEI_HTML>>>',
    end: /Koncový oddeľovač: (\S+)/.exec(text)?.[1] ?? '<<<VORKEI_END>>>',
  };
}

/** A whole page between the markers that the request asked for. */
export const answer = (html: string) => (request: ModelRequest) => {
  const { start, end } = markers(request);
  return `Hotovo.\n${start}\n${html}\n${end}`;
};

/** A local server that speaks the Gemini protocol, so tests use the real SDK and never the real model. */
export function createFakeGemini(respond: (request: ModelRequest, hop: number) => Hop, onClosed?: () => void) {
  const requests: ModelRequest[] = [];
  const server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', chunk => (raw += chunk));
    req.on('end', async () => {
      const request = JSON.parse(raw) as ModelRequest;
      const hop = respond(request, requests.length);
      requests.push(request);
      if (hop.httpStatus) {
        res.writeHead(hop.httpStatus, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: { code: hop.httpStatus, message: hop.message ?? 'fake' } }));
        return;
      }
      res.on('close', () => onClosed?.());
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
  return { server, requests };
}

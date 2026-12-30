import http from 'node:http';
import type { AddressInfo } from 'node:net';

export interface Answer {
  status: number;
  headers: http.OutgoingHttpHeaders;
  body: Buffer;
}
/** Changes the answer to a request, or returns nothing to leave it as it is. */
export type Spoil = (req: { method: string; path: string; headers: http.IncomingHttpHeaders }, answer: Answer) => Partial<Answer> | void;

/** Stands in front of a working app and damages its answers the way a bad deployment would. */
export async function startSpoilingProxy(upstream: () => string) {
  let spoil: Spoil = () => {};
  const seen: Array<{ method: string; path: string; headers: http.IncomingHttpHeaders }> = [];
  const server = http.createServer((req, res) => {
    const asked = { method: req.method ?? 'GET', path: req.url ?? '/', headers: req.headers };
    seen.push(asked);
    const onward = http.request(upstream() + asked.path, { method: asked.method, headers: { ...req.headers, ...(asked.path === '/' ? { 'accept-encoding': 'identity' } : {}) } }, incoming => {
      const chunks: Buffer[] = [];
      incoming.on('data', chunk => chunks.push(chunk));
      incoming.on('end', () => {
        const { 'transfer-encoding': _chunked, 'content-length': _length, ...headers } = incoming.headers;
        const answer: Answer = { status: incoming.statusCode ?? 0, headers, body: Buffer.concat(chunks) };
        const { status, headers: sent, body } = { ...answer, ...spoil(asked, answer) };
        res.writeHead(status, sent).end(body);
      });
    });
    onward.on('error', () => res.destroy());
    req.pipe(onward);
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  return {
    origin: `http://localhost:${(server.address() as AddressInfo).port}`,
    seen,
    spoilWith(next: Spoil) {
      spoil = next;
    },
    close() {
      server.closeAllConnections();
      server.close();
    },
  };
}

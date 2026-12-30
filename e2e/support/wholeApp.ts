import type { AddressInfo } from 'node:net';
import { decodeJwt } from 'jose';
import { app as api, resetRateLimits } from '../../server.ts';
import { setTokenVerifier } from '../../server/firebaseAuth.ts';
import { createMemoryStore, setServerStore, type StoredDoc } from '../../server/store.ts';
import { createFakeGemini, type Hop, type ModelRequest } from '../../scripts/tests/fakeGemini.ts';
import { serveBuiltApp } from './built.ts';

/**
 * The built app with the real server. Only the far ends are replaced: Gemini by a local server that
 * speaks its protocol, Firebase by the emulators. The emulator does not sign its tokens.
 */
export async function serveWholeApp() {
  let respond: (request: ModelRequest, n: number) => Hop = () => ({ httpStatus: 500 });
  const records = new Map<string, StoredDoc>();
  const gemini = createFakeGemini((request, n) => respond(request, n));
  await new Promise<void>(resolve => gemini.server.listen(0, '127.0.0.1', resolve));
  Object.assign(process.env, {
    GEMINI_API_KEY: 'test',
    GOOGLE_GEMINI_BASE_URL: `http://127.0.0.1:${(gemini.server.address() as AddressInfo).port}`,
  });
  setServerStore(createMemoryStore(records));
  setTokenVerifier(async token => {
    const { sub, aud, email_verified: verified } = decodeJwt(token);
    if (!sub || aud !== 'demo-vorkei') return { ok: false, reason: 'invalid' };
    return verified ? { ok: true, uid: sub } : { ok: false, reason: 'unverified_email' };
  });
  const site = await serveBuiltApp(api);
  return {
    url: site.url,
    /** What the model was asked, in order. */
    asked: gemini.requests,
    /** Starts a test: a new day for the limits and the answers of the model. */
    begin(next: typeof respond) {
      respond = next;
      gemini.requests.length = 0;
      records.clear();
      resetRateLimits();
    },
    async close() {
      gemini.server.closeAllConnections();
      gemini.server.close();
      await site.close();
    },
  };
}

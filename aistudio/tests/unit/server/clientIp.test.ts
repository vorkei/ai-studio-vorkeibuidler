// @vitest-environment node
/* P0 regresné testy pre server/security/clientIp.ts (trusted-proxy client IP)
   a jeho použitie v share routeri. Scenáre z forenzného nálezu: spoločný
   bucket za proxy + spoofing X-Forwarded-For pri TRUST_PROXY=1. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Hono } from 'hono';
import { clientIp } from '../../../server/security/clientIp';
import { shareRouter } from '../../../server/share/routes';

function stubContext(peer: string | undefined, xff?: string) {
  return {
    env: peer ? { incoming: { socket: { remoteAddress: peer } } } : undefined,
    req: { header: (name: string) => (name.toLowerCase() === 'x-forwarded-for' ? xff : undefined) }
  } as unknown as Parameters<typeof clientIp>[0];
}

afterEach(() => vi.unstubAllEnvs());

describe('clientIp trusted-proxy resolution', () => {
  it('bez TRUSTED_PROXIES ignoruje sfalšovanú hlavičku a vráti peer IP', () => {
    vi.stubEnv('TRUSTED_PROXIES', '');
    expect(clientIp(stubContext('203.0.113.7', '1.2.3.4'))).toBe('203.0.113.7');
  });

  it('dôveryhodná proxy: z XFF sa berie prvý nedôveryhodný záznam sprava (spoof naľavo neprejde)', () => {
    vi.stubEnv('TRUSTED_PROXIES', '10.0.0.5');
    expect(clientIp(stubContext('10.0.0.5', '6.6.6.6, 198.51.100.23'))).toBe('198.51.100.23');
  });

  it('preskakuje viac dôveryhodných proxy v reťazci', () => {
    vi.stubEnv('TRUSTED_PROXIES', '10.0.0.5, 10.0.0.6');
    expect(clientIp(stubContext('10.0.0.6', '198.51.100.23, 10.0.0.5'))).toBe('198.51.100.23');
  });

  it('celý reťazec tvoria dôveryhodné proxy → kľúč podľa peera', () => {
    vi.stubEnv('TRUSTED_PROXIES', '10.0.0.5');
    expect(clientIp(stubContext('10.0.0.5', '10.0.0.5'))).toBe('10.0.0.5');
  });

  it('dôveryhodná proxy bez XFF hlavičky → peer IP', () => {
    vi.stubEnv('TRUSTED_PROXIES', '10.0.0.5');
    expect(clientIp(stubContext('10.0.0.5'))).toBe('10.0.0.5');
  });

  it('normalizuje IPv6-mapped IPv4 adresy', () => {
    vi.stubEnv('TRUSTED_PROXIES', '10.0.0.5');
    expect(clientIp(stubContext('::ffff:10.0.0.5', '::ffff:198.51.100.23'))).toBe('198.51.100.23');
  });

  it('žiadny peer → unknown', () => {
    vi.stubEnv('TRUSTED_PROXIES', '');
    expect(clientIp(stubContext(undefined))).toBe('unknown');
  });
});

describe('share router kľúčuje read/page limity cez clientIp', () => {
  const buildApp = (peer: string, keys: string[]) => {
    const app = new Hono();
    app.use('*', async (c, next) => {
      (c as unknown as { env: unknown }).env = { incoming: { socket: { remoteAddress: peer } } };
      await next();
    });
    app.route('/', shareRouter(null, k => { keys.push(k); return true; }, { enabled: true }));
    return app;
  };

  it('za dôveryhodnou proxy majú rôzni klienti vlastné buckety (žiadny spoločný 429)', async () => {
    vi.stubEnv('TRUSTED_PROXIES', '10.0.0.5');
    const keys: string[] = [];
    const app = buildApp('10.0.0.5', keys);
    await app.request('/p/sh_aaaaaaaaaa', { headers: { 'X-Forwarded-For': '198.51.100.1' } });
    await app.request('/p/sh_aaaaaaaaaa', { headers: { 'X-Forwarded-For': '198.51.100.2' } });
    expect(keys).toContain('share_page:198.51.100.1');
    expect(keys).toContain('share_page:198.51.100.2');
  });

  it('bez TRUSTED_PROXIES sa XFF ignoruje — spoofing neprejde (spoločný bucket proxy)', async () => {
    vi.stubEnv('TRUSTED_PROXIES', '');
    const keys: string[] = [];
    const app = buildApp('10.0.0.5', keys);
    await app.request('/p/sh_aaaaaaaaaa', { headers: { 'X-Forwarded-For': '198.51.100.1' } });
    expect(keys).toContain('share_page:10.0.0.5');
    expect(keys.some(k => k.includes('198.51.100.1'))).toBe(false);
  });
});

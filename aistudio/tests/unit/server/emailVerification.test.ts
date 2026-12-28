// @vitest-environment node
/* P0 (R1 F-03) regresné testy: verifikácia e-mailu + Google auto-link iba na
   verifikované účty. Obsahuje end-to-end scenár predregistračného útoku.
   Vzor: pg-mem + applyMigrations (ako shareSecurity.test.ts). */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import { newDb } from 'pg-mem';
import { Hono } from 'hono';
import { dbFromPool, type DbLike } from '../../../server/db/pool';
import { applyMigrations } from '../../../server/db/migrate';
import { authRouter } from '../../../server/auth/routes';
import { googleAuthRouter } from '../../../server/auth/google';

const jwtSecret = 'email-verification-test-secret-012345678901';
const CLIENT_ID = '123456-qa.apps.googleusercontent.com';
const APP_URL = 'https://builder.example.test/';
const CALLBACK = 'https://builder.example.test/api/auth/google/callback';
const GOOGLE_ISSUER = 'https://accounts.google.com';

const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

const googleEnv = {
  GOOGLE_CLIENT_ID: CLIENT_ID,
  GOOGLE_CLIENT_SECRET: 'qa-secret-value',
  GOOGLE_CALLBACK_URL: CALLBACK,
  LOV_APP_URL: APP_URL
};

function mockGoogleFetch(email: string, sub = 'google-sub-1') {
  return vi.fn(async (input: unknown) => {
    const url = String((input as { url?: string })?.url ?? input);
    if (url.includes('/tokeninfo')) {
      return { ok: true, json: async () => ({ sub, email, email_verified: true, aud: CLIENT_ID }) } as unknown as Response;
    }
    if (url.includes('oauth2.googleapis.com/token')) {
      return { ok: true, json: async () => ({ access_token: 'ya29.test', token_type: 'Bearer', scope: 'openid email profile' }) } as unknown as Response;
    }
    if (url.includes('openidconnect.googleapis.com/v1/userinfo')) {
      return { ok: true, json: async () => ({ sub, email, email_verified: true, name: 'Test User' }) } as unknown as Response;
    }
    throw new Error('unexpected fetch: ' + url);
  });
}

describe('P0 email verification + Google link hardening', () => {
  let db: DbLike;
  let close: () => Promise<void>;
  let authApp: Hono;
  let googleApp: Hono;

  const quotaStub = {
    usage: async () => ({ used: 0, limit: 10, remaining: 10, plan: 'free' as const }),
    consume: async () => ({ ok: true, snapshot: { used: 1, limit: 10, remaining: 9, plan: 'free' as const } })
  };

  const register = (email: string, password: string) =>
    authApp.request('/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password })
    });

  /** Prejde celým Google callback flow so stubnutým Google fetch. */
  const googleCallback = async (email: string) => {
    vi.stubGlobal('fetch', mockGoogleFetch(email));
    const start = await googleApp.request('/api/auth/google');
    expect(start.status).toBe(302);
    const setCookie = start.headers.get('set-cookie') ?? '';
    const state = /lov_google_oauth_state=([a-f0-9]+)/.exec(setCookie)?.[1];
    expect(state).toBeTruthy();
    return googleApp.request(`/api/auth/google/callback?code=abc123&state=${state}`, {
      headers: { Cookie: `lov_google_oauth_state=${state}` }
    });
  };

  beforeEach(async () => {
    vi.stubEnv('LOV_APP_URL', APP_URL);
    vi.stubEnv('RESEND_API_KEY', '');
    const mem = newDb();
    const pool = new (mem.adapters.createPg().Pool)();
    db = dbFromPool(pool);
    close = () => pool.end();
    await applyMigrations(db);
    const deps = { db, jwtSecret, quota: quotaStub };
    authApp = new Hono();
    authApp.route('/', authRouter(deps));
    googleApp = new Hono();
    googleApp.route('/', googleAuthRouter({ db, jwtSecret }, googleEnv));
  });

  afterEach(async () => {
    await close();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it('registrácia vytvorí NEVERIFIKOVANÝ účet a bez RESEND nevytvorí token', async () => {
    const res = await register('new@example.test', 'password123');
    expect(res.status).toBe(200);
    const user = await db.query('SELECT email_verified_at FROM users WHERE email=$1', ['new@example.test']);
    expect(user.rows[0].email_verified_at).toBeNull();
    const tokens = await db.query('SELECT COUNT(*) AS n FROM email_verification_tokens');
    expect(Number(tokens.rows[0].n)).toBe(0);
  });

  it('registrácia s RESEND pošle verifikačný e-mail s tokenom (token sa neloguje)', async () => {
    vi.stubEnv('RESEND_API_KEY', 're_test_key');
    const sent: string[] = [];
    const infoSpy = vi.spyOn(console, 'info').mockImplementation(() => {});
    vi.stubGlobal('fetch', vi.fn(async (input: unknown, init?: { body?: string }) => {
      const url = String((input as { url?: string })?.url ?? input);
      if (url.includes('api.resend.com/emails')) {
        sent.push(String(init?.body ?? ''));
        return { ok: true, json: async () => ({ id: 'email_1' }) } as unknown as Response;
      }
      throw new Error('unexpected fetch: ' + url);
    }));
    const res = await register('mail@example.test', 'password123');
    expect(res.status).toBe(200);
    expect(sent.length).toBe(1);
    expect(sent[0]).toContain('verify_token=');
    const tokens = await db.query('SELECT COUNT(*) AS n FROM email_verification_tokens');
    expect(Number(tokens.rows[0].n)).toBe(1);
    // Token ani e-mail sa nesmú objaviť v logoch.
    const logged = infoSpy.mock.calls.flat().join(' ');
    expect(logged).not.toContain('verify_token');
    expect(logged).not.toContain('mail@example.test');
  });

  const verify = (raw: string, cookie?: string) => authApp.request('/api/auth/verify-email', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) },
    body: JSON.stringify({ token: raw })
  });
  const sessionOf = (res: Response) => 'lov_token=' + /lov_token=([^;]+)/.exec(res.headers.get('set-cookie') ?? '')![1];
  const addVerifyToken = async (email: string, raw: string) => {
    const id = (await db.query('SELECT id FROM users WHERE email=$1', [email])).rows[0].id;
    await db.query('INSERT INTO email_verification_tokens (id,user_id,token_hash,expires_at) VALUES ($1,$2,$3,$4)',
      ['t-' + raw[0], id, sha256(raw), new Date(Date.now() + 3600_000).toISOString()]);
  };
  const verifiedAt = async (email: string) => (await db.query('SELECT email_verified_at FROM users WHERE email=$1', [email])).rows[0].email_verified_at;

  it('verify-email potvrdí účet jednorazovým tokenom; opakované použitie zlyhá', async () => {
    const cookie = sessionOf(await register('u1@example.test', 'password123'));
    const raw = 'a'.repeat(64);
    await addVerifyToken('u1@example.test', raw);
    expect((await verify(raw, cookie)).status).toBe(200);
    expect(await verifiedAt('u1@example.test')).not.toBeNull();
    expect((await verify(raw, cookie)).status).toBe(400);
  });

  it('opätovné odoslanie: zlyhanie prizná a nechá starý odkaz platný, úspech ho nahradí', async () => {
    const cookie = sessionOf(await register('again@example.test', 'password123'));
    const resend = (session?: string) => authApp.request('/api/auth/resend-verification', {
      method: 'POST', headers: { 'Content-Type': 'application/json', ...(session ? { Cookie: session } : {}) }, body: '{}'
    });
    const me = async () => (await authApp.request('/api/auth/me', { headers: { Cookie: cookie } })).json();
    const active = async () => (await db.query('SELECT token_hash FROM email_verification_tokens WHERE used_at IS NULL')).rows.map(r => r.token_hash);
    const old = 'f'.repeat(64);
    await addVerifyToken('again@example.test', old);
    expect(await me()).toMatchObject({ emailVerified: false });
    expect((await resend()).status).toBe(401);

    vi.stubEnv('RESEND_API_KEY', 'test-mail-key');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 403 })));
    const failed = await resend(cookie);
    warn.mockRestore();
    expect(failed.status).toBe(503);
    expect(await failed.json()).toEqual({ error: 'email_send_failed' });
    expect(await active()).toContain(sha256(old));

    const mailer = vi.fn(async (_url: unknown, _init?: { body?: string }) => new Response('{}', { status: 200 }));
    vi.stubGlobal('fetch', mailer);
    expect((await resend(cookie)).status).toBe(200);
    const raw = /verify_token=([a-f0-9]{64})/.exec(String(mailer.mock.calls[0]?.[1]?.body))![1];
    expect(await active()).toEqual([sha256(raw)]);
    expect((await verify(old, cookie)).status).toBe(400);
    expect((await verify(raw, cookie)).status).toBe(200);
    expect(await me()).toMatchObject({ emailVerified: true });
    expect(await (await resend(cookie)).json()).toEqual({ ok: true, alreadyVerified: true });
    expect(mailer).toHaveBeenCalledTimes(1);
  });

  it('klik obete na overovací odkaz neoverí účet, ktorý na jej adresu založil útočník', async () => {
    await register('victim@example.test', 'attackerPass123');
    const other = sessionOf(await register('other@example.test', 'password123'));
    const raw = 'd'.repeat(64);
    await addVerifyToken('victim@example.test', raw);
    expect((await verify(raw)).status).toBe(401);
    expect((await verify(raw, other)).status).toBe(400);
    expect(await verifiedAt('victim@example.test')).toBeNull();
    expect((await googleCallback('victim@example.test')).headers.get('location')).toContain('error=google_email_not_verified');
  });

  it('reset hesla zneplatní staré prihlásenia a token použije najviac raz', async () => {
    const old = sessionOf(await register('s@example.test', 'password123'));
    const me = (cookie: string) => authApp.request('/api/auth/me', { headers: { Cookie: cookie } });
    expect((await me(old)).status).toBe(200);
    const id = (await db.query('SELECT id FROM users WHERE email=$1', ['s@example.test'])).rows[0].id;
    const raw = 'e'.repeat(64);
    await db.query('INSERT INTO password_reset_tokens (id,user_id,token_hash,expires_at) VALUES ($1,$2,$3,$4)',
      ['rt-e', id, sha256(raw), new Date(Date.now() + 3600_000).toISOString()]);
    const reset = () => authApp.request('/api/auth/reset-password', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token: raw, password: 'brandNew123' })
    });
    expect((await reset()).status).toBe(200);
    expect((await reset()).status).toBe(400);
    expect((await me(old)).status).toBe(401);
    const login = await authApp.request('/api/auth/login', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 's@example.test', password: 'brandNew123' })
    });
    expect((await me(sessionOf(login))).status).toBe(200);
  });

  it('Google callback na NEVERIFIKOVANÝ existujúci účet odmietne link aj session', async () => {
    await db.query('INSERT INTO users (id,email,password_hash) VALUES ($1,$2,$3)', ['victim', 'victim@example.test', 'x']);
    const res = await googleCallback('victim@example.test');
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toContain('error=google_email_not_verified');
    expect(res.headers.get('set-cookie') ?? '').not.toContain('lov_token=');
    const links = await db.query('SELECT COUNT(*) AS n FROM identity_links');
    expect(Number(links.rows[0].n)).toBe(0);
  });

  it('Google callback na VERIFIKOVANÝ účet prepojí identitu a vydá session', async () => {
    await db.query(
      'INSERT INTO users (id,email,password_hash,email_verified_at) VALUES ($1,$2,$3,now())',
      ['verified', 'verified@example.test', 'x']
    );
    const res = await googleCallback('verified@example.test');
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).not.toContain('error=');
    expect(res.headers.get('set-cookie') ?? '').toContain('lov_token=');
    const links = await db.query('SELECT user_id FROM identity_links WHERE issuer=$1', [GOOGLE_ISSUER]);
    expect(links.rows[0]?.user_id).toBe('verified');
  });

  it('Google callback s novým e-mailom vytvorí rovno VERIFIKOVANÝ účet', async () => {
    const res = await googleCallback('fresh@example.test');
    expect(res.headers.get('set-cookie') ?? '').toContain('lov_token=');
    const user = await db.query('SELECT email_verified_at FROM users WHERE email=$1', ['fresh@example.test']);
    expect(user.rows[0].email_verified_at).not.toBeNull();
  });

  it('Google credential endpoint na neverifikovaný účet vráti 403', async () => {
    await db.query('INSERT INTO users (id,email,password_hash) VALUES ($1,$2,$3)', ['victim2', 'victim2@example.test', 'x']);
    vi.stubGlobal('fetch', mockGoogleFetch('victim2@example.test'));
    const res = await googleApp.request('/api/auth/google/credential', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ credential: 'id-token-abc' })
    });
    expect(res.status).toBe(403);
    expect((await res.json()).error).toBe('google_email_not_verified');
  });

  it('reset hesla označí účet ako verifikovaný (dôkaz vlastníctva e-mailu)', async () => {
    await db.query('INSERT INTO users (id,email,password_hash) VALUES ($1,$2,$3)', ['u2', 'u2@example.test', 'x']);
    const raw = 'b'.repeat(64);
    await db.query(
      'INSERT INTO password_reset_tokens (id,user_id,token_hash,expires_at) VALUES ($1,$2,$3,$4)',
      ['rt1', 'u2', sha256(raw), new Date(Date.now() + 3600_000).toISOString()]
    );
    const res = await authApp.request('/api/auth/reset-password', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: raw, password: 'newpassword123' })
    });
    expect(res.status).toBe(200);
    const user = await db.query('SELECT email_verified_at FROM users WHERE id=$1', ['u2']);
    expect(user.rows[0].email_verified_at).not.toBeNull();
  });

  const forgot = (email: string) => authApp.request('/api/auth/forgot-password', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email })
  });

  it('forgot-password bez RESEND: rovnaká 503 pre každú adresu a žiadny token', async () => {
    await db.query('INSERT INTO users (id,email,password_hash) VALUES ($1,$2,$3)', ['u4', 'u4@example.test', 'x']);
    for (const email of ['u4@example.test', 'ghost@example.test']) {
      const res = await forgot(email);
      expect(res.status).toBe(503);
      expect(await res.json()).toEqual({ error: 'email_not_configured' });
    }
    expect((await db.query('SELECT id FROM password_reset_tokens')).rows).toHaveLength(0);
  });

  it.each([
    ['odmietnutý', async () => new Response('{"message":"secret-detail"}', { status: 403 }), 'HTTP 403'],
    ['nedostupný', async () => { throw new Error('secret-detail'); }, 'sieťová chyba']
  ])('Resend %s: zlyhanie je v logu bez adresy, odkazu a kľúča', async (_name, reply, reason) => {
    vi.stubEnv('RESEND_API_KEY', 'test-mail-key');
    vi.stubGlobal('fetch', vi.fn(reply));
    await db.query('INSERT INTO users (id,email,password_hash) VALUES ($1,$2,$3)', ['u5', 'u5@example.test', 'x']);
    const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map(level => vi.spyOn(console, level).mockImplementation(() => {}));
    const logged = () => JSON.stringify(spies.flatMap(spy => spy.mock.calls));
    try {
      // Odpoveď ostáva rovnaká ako pre neznámu adresu, aby neprezradila existenciu účtu.
      expect((await forgot('u5@example.test')).status).toBe(200);
      await vi.waitFor(() => expect(logged()).toContain(reason));
      expect(logged()).not.toMatch(/reset_token|u5@example\.test|test-mail-key|secret-detail/);
    } finally {
      spies.forEach(spy => spy.mockRestore());
    }
  });

  it('forgot-password neloguje reset odkaz ani e-mail (P0)', async () => {
    vi.stubEnv('RESEND_API_KEY', 'test-mail-key');
    const mailer = vi.fn(async (_input: unknown, _init?: { body?: string }) => new Response('{}', { status: 200 }));
    vi.stubGlobal('fetch', mailer);
    await db.query('INSERT INTO users (id,email,password_hash) VALUES ($1,$2,$3)', ['u3', 'u3@example.test', 'x']);
    const infoSpy = vi.spyOn(console, 'info').mockImplementation(() => {});
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    const res = await authApp.request('/api/auth/forgot-password', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'u3@example.test' })
    });
    expect(res.status).toBe(200);
    expect(String(mailer.mock.calls[0]?.[1]?.body)).toContain('reset_token=');
    const logged = [...infoSpy.mock.calls, ...logSpy.mock.calls].flat().join(' ');
    expect(logged).not.toContain('reset_token');
    expect(logged).not.toContain('u3@example.test');
  });

  it('END-TO-END predregistračný útok: útočník neprevezme účet, obeť sa dostane resetom', async () => {
    // 1. Útočník predregistruje obeťin e-mail s vlastným heslom.
    const attackerReg = await register('victim@example.test', 'attackerPass123');
    expect(attackerReg.status).toBe(200);

    // 2. Obeť sa prihlási Googlom → odmietnuté (účet neverifikovaný), žiadna session.
    const denied = await googleCallback('victim@example.test');
    expect(denied.headers.get('location')).toContain('error=google_email_not_verified');
    expect(denied.headers.get('set-cookie') ?? '').not.toContain('lov_token=');

    // 3. Obeť (skutočná vlastníčka e-mailu) resetne heslo cez e-mail.
    const raw = 'c'.repeat(64);
    const userId = (await db.query('SELECT id FROM users WHERE email=$1', ['victim@example.test'])).rows[0].id;
    await db.query(
      'INSERT INTO password_reset_tokens (id,user_id,token_hash,expires_at) VALUES ($1,$2,$3,$4)',
      ['rt-attack', userId, sha256(raw), new Date(Date.now() + 3600_000).toISOString()]
    );
    const reset = await authApp.request('/api/auth/reset-password', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: raw, password: 'victimNewPass123' })
    });
    expect(reset.status).toBe(200);

    // 4. Útočníkove staré heslo už nefunguje; obetino nové áno.
    const oldLogin = await authApp.request('/api/auth/login', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'victim@example.test', password: 'attackerPass123' })
    });
    expect(oldLogin.status).toBe(401);
    const newLogin = await authApp.request('/api/auth/login', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'victim@example.test', password: 'victimNewPass123' })
    });
    expect(newLogin.status).toBe(200);

    // 5. Obeť sa teraz prihlási Googlom → link uspeje (účet je verifikovaný resetom).
    const allowed = await googleCallback('victim@example.test');
    expect(allowed.headers.get('location')).not.toContain('error=');
    expect(allowed.headers.get('set-cookie') ?? '').toContain('lov_token=');
  });
});

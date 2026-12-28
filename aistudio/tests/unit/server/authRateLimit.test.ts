// @vitest-environment node
/* P0 regresné testy rate limitov na /api/auth/* (predtým bez limitov).
   Buckety: IP cez clientIp (trusted proxy) + per-e-mail/per-user bucket. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { newDb } from 'pg-mem';
import { Hono } from 'hono';
import { dbFromPool, type DbLike } from '../../../server/db/pool';
import { applyMigrations } from '../../../server/db/migrate';
import { authRouter } from '../../../server/auth/routes';
import { googleAuthRouter } from '../../../server/auth/google';
import { hashPassword } from '../../../server/auth/passwords';
import { signToken } from '../../../server/auth/tokens';

const jwtSecret = 'auth-rate-limit-test-secret-01234567890';

describe('P0 rate limity na /api/auth/*', () => {
  let db: DbLike;
  let close: () => Promise<void>;
  let authApp: Hono;
  let passwordHash: string;

  const post = (app: Hono, path: string, body: unknown, headers: Record<string, string> = {}) =>
    app.request(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify(body)
    });

  beforeEach(async () => {
    vi.stubEnv('TRUSTED_PROXIES', '');
    vi.stubEnv('RESEND_API_KEY', '');
    const mem = newDb();
    const pool = new (mem.adapters.createPg().Pool)();
    db = dbFromPool(pool);
    close = () => pool.end();
    await applyMigrations(db);
    passwordHash = await hashPassword('correctPass123');
    await db.query('INSERT INTO users (id,email,password_hash) VALUES ($1,$2,$3)', ['u1', 'u1@example.test', passwordHash]);
    const quotaStub = {
      usage: async () => ({ used: 0, limit: 10, remaining: 10, plan: 'free' as const }),
      consume: async () => ({ ok: true, snapshot: { used: 1, limit: 10, remaining: 9, plan: 'free' as const } })
    };
    authApp = new Hono();
    authApp.route('/', authRouter({ db, jwtSecret, quota: quotaStub }));
  });

  afterEach(async () => {
    await close();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it('login: bucket na účet zastaví brute-force hesla už po 5 pokusoch', async () => {
    for (let i = 0; i < 5; i++) {
      const res = await post(authApp, '/api/auth/login', { email: 'u1@example.test', password: 'wrongPass999' });
      expect(res.status).toBe(401);
    }
    const sixth = await post(authApp, '/api/auth/login', { email: 'u1@example.test', password: 'wrongPass999' });
    expect(sixth.status).toBe(429);
    expect((await sixth.json()).error).toBe('rate_limit');
  });

  it('login: IP bucket zastaví pokusy s rôznymi e-mailmi po 10', async () => {
    for (let i = 0; i < 10; i++) {
      const res = await post(authApp, '/api/auth/login', { email: `nobody${i}@example.test`, password: 'wrongPass999' });
      expect(res.status).toBe(401);
    }
    const eleventh = await post(authApp, '/api/auth/login', { email: 'nobody10@example.test', password: 'wrongPass999' });
    expect(eleventh.status).toBe(429);
  });

  it('login: sfalšovaná X-Forwarded-For hlavička bez TRUSTED_PROXIES bucket neobíde', async () => {
    for (let i = 0; i < 10; i++) {
      const res = await post(authApp, '/api/auth/login', { email: `spoof${i}@example.test`, password: 'wrongPass999' },
        { 'X-Forwarded-For': `10.1.2.${i}` });
      expect(res.status).toBe(401);
    }
    const eleventh = await post(authApp, '/api/auth/login', { email: 'spoof10@example.test', password: 'wrongPass999' },
      { 'X-Forwarded-For': '10.9.9.9' });
    expect(eleventh.status).toBe(429);
  });

  it('register: 6. registrácia z rovnakej IP je odmietnutá', async () => {
    for (let i = 0; i < 5; i++) {
      const res = await post(authApp, '/api/auth/register', { email: `new${i}@example.test`, password: 'password123' });
      expect(res.status).toBe(200);
    }
    const sixth = await post(authApp, '/api/auth/register', { email: 'new5@example.test', password: 'password123' });
    expect(sixth.status).toBe(429);
  });

  it('forgot-password: per-e-mail limit 3/min a žiadna enumerácia účtov', async () => {
    vi.stubEnv('RESEND_API_KEY', 'test-mail-key');
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 200 })));
    // Neexistujúci e-mail vracia rovnaké ok:true (žiadna enumerácia).
    for (let i = 0; i < 3; i++) {
      const res = await post(authApp, '/api/auth/forgot-password', { email: 'ghost@example.test' });
      expect(res.status).toBe(200);
      expect((await res.json()).ok).toBe(true);
    }
    const fourth = await post(authApp, '/api/auth/forgot-password', { email: 'ghost@example.test' });
    expect(fourth.status).toBe(429);
  });

  it('reset-password: 11. pokus s platným formátom tokenu je odmietnutý', async () => {
    for (let i = 0; i < 10; i++) {
      const res = await post(authApp, '/api/auth/reset-password', { token: 'a'.repeat(64), password: 'newpassword123' });
      expect(res.status).toBe(400);
    }
    const eleventh = await post(authApp, '/api/auth/reset-password', { token: 'a'.repeat(64), password: 'newpassword123' });
    expect(eleventh.status).toBe(429);
  });

  it('verify-email: 11. pokus s platným formátom tokenu je odmietnutý', async () => {
    for (let i = 0; i < 10; i++) {
      const res = await post(authApp, '/api/auth/verify-email', { token: 'b'.repeat(64) });
      expect(res.status).toBe(401);
    }
    const eleventh = await post(authApp, '/api/auth/verify-email', { token: 'b'.repeat(64) });
    expect(eleventh.status).toBe(429);
  });

  it('resend-verification: per-user limit 3/min (aj keď e-mail nie je nakonfigurovaný)', async () => {
    const token = await signToken({ sub: 'u1', email: 'u1@example.test', plan: 'free' }, jwtSecret);
    const headers = { Cookie: `lov_token=${token}` };
    for (let i = 0; i < 3; i++) {
      const res = await post(authApp, '/api/auth/resend-verification', {}, headers);
      expect(res.status).toBe(503); // email_not_configured, ale budget sa čerpá
    }
    const fourth = await post(authApp, '/api/auth/resend-verification', {}, headers);
    expect(fourth.status).toBe(429);
  });

  it('google start: 11. presmerovanie z rovnakej IP je odmietnuté', async () => {
    const app = new Hono();
    app.route('/', googleAuthRouter({ db, jwtSecret }, {
      GOOGLE_CLIENT_ID: '123456-qa.apps.googleusercontent.com',
      GOOGLE_CLIENT_SECRET: 'qa-secret-value',
      GOOGLE_CALLBACK_URL: 'https://builder.example.test/api/auth/google/callback'
    }));
    for (let i = 0; i < 10; i++) {
      const res = await app.request('/api/auth/google');
      expect(res.status).toBe(302);
    }
    const eleventh = await app.request('/api/auth/google');
    expect(eleventh.status).toBe(429);
  });

  it('google credential: 11. požiadavka z rovnakej IP je odmietnutá', async () => {
    const app = new Hono();
    app.route('/', googleAuthRouter({ db, jwtSecret }, {})); // nenakonfigurované → 503, budget sa čerpá
    for (let i = 0; i < 10; i++) {
      const res = await post(app, '/api/auth/google/credential', { credential: 'abc' });
      expect(res.status).toBe(503);
    }
    const eleventh = await post(app, '/api/auth/google/credential', { credential: 'abc' });
    expect(eleventh.status).toBe(429);
  });
});

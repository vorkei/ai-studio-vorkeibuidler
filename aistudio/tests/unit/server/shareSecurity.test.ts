// @vitest-environment node
/* P0 regresné testy pre hardening server/share/routes.ts (forenzné nálezy
   F-01/F-02/F-03/F-07/F-10/F-11/F-13/F-17). Vzor: pg-mem + applyMigrations +
   reálny makeAuthMiddleware (rovnako ako tests/unit/server/publish.test.ts). */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { newDb } from 'pg-mem';
import { Hono } from 'hono';
import { dbFromPool, type DbLike } from '../../../server/db/pool';
import { applyMigrations } from '../../../server/db/migrate';
import { registerProjectByteLength } from '../../helpers/projectMemoryDb';
import { makeAuthMiddleware } from '../../../server/auth/middleware';
import { signToken } from '../../../server/auth/tokens';
import { deleteExpiredShares, shareRouter } from '../../../server/share/routes';

const secret = 'share-security-test-secret-0123456789012345';
const csrf = 'share-csrf-token';

describe('P0 share router hardening', () => {
  let db: DbLike;
  let close: () => Promise<void>;
  let aliceToken: string;
  let bobToken: string;

  const buildApp = (allow: (k: string) => boolean = () => true, enabled = true) => {
    const app = new Hono();
    app.use('/api/*', makeAuthMiddleware(secret, undefined, undefined, db));
    app.route('/', shareRouter(db, allow, { enabled }));
    return app;
  };

  const createShare = (app: Hono, token: string | null, body: unknown, extraHeaders: Record<string, string> = {}) =>
    app.request('/api/share/create', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Cookie: `lov_token=${token}; lov_csrf=${csrf}`, 'X-CSRF-Token': csrf } : {}),
        ...extraHeaders
      },
      body: JSON.stringify(body)
    });

  beforeEach(async () => {
    vi.stubEnv('LOV_APP_URL', 'https://app.example.test');
    const mem = newDb();
    registerProjectByteLength(mem); // pg-mem nemá octet_length (rovnako ako publish.test.ts)
    const pool = new (mem.adapters.createPg().Pool)();
    db = dbFromPool(pool);
    close = () => pool.end();
    await applyMigrations(db);
    for (const id of ['alice', 'bob']) {
      await db.query('INSERT INTO users(id,email,password_hash) VALUES($1,$2,$3)', [id, `${id}@example.test`, 'not-a-login-hash']);
    }
    aliceToken = await signToken({ sub: 'alice', email: 'alice@example.test', plan: 'free' }, secret);
    bobToken = await signToken({ sub: 'bob', email: 'bob@example.test', plan: 'free' }, secret);
  });

  afterEach(async () => {
    await close();
    vi.unstubAllEnvs();
  });

  it('vypnutý router (enabled=false) odpovedá 404 na create aj na /p/', async () => {
    const app = buildApp(() => true, false);
    const create = await createShare(app, aliceToken, { projectId: 'p1', html: '<p>x</p>' });
    expect(create.status).toBe(404);
    expect((await create.json()).error).toBe('share_disabled');
    const page = await app.request('/p/sh_abcdefghij');
    expect(page.status).toBe(404);
  });

  it('create bez prihlásenia vráti 401', async () => {
    const app = buildApp();
    const res = await createShare(app, null, { projectId: 'p1', html: '<p>x</p>' });
    expect(res.status).toBe(401);
  });

  it('create s cookie ale bez CSRF hlavičky vráti 403', async () => {
    const app = buildApp();
    const res = await app.request('/api/share/create', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: `lov_token=${aliceToken}; lov_csrf=${csrf}` },
      body: JSON.stringify({ projectId: 'p1', html: '<p>x</p>' })
    });
    expect(res.status).toBe(403);
    expect((await res.json()).error).toBe('csrf_required');
  });

  it('prihlásený vlastník vytvorí share s owner_id, expiráciou a URL z konfigurácie', async () => {
    const app = buildApp();
    const res = await createShare(app, aliceToken, { projectId: 'proj-1', title: 'T', html: '<p>ahoj</p>' });
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.ok).toBe(true);
    expect(data.shareId).toMatch(/^sh_[a-z0-9]{10}$/);
    expect(data.shareUrl).toBe(`https://app.example.test/p/${data.shareId}`);
    const row = await db.query('SELECT owner_id, expires_at FROM public_instant_shares WHERE share_id=$1', [data.shareId]);
    expect(row.rows[0].owner_id).toBe('alice');
    expect(new Date(row.rows[0].expires_at).getTime()).toBeGreaterThan(Date.now());
  });

  it('XSS payload sa v /p/ stránke neutralizuje a iframe/CSP sú tvrdené', async () => {
    const app = buildApp();
    const payload = '<div>ok</div></script><script>alert(1)</script>';
    const create = await createShare(app, aliceToken, { projectId: 'proj-xss', html: payload });
    const { shareId } = await create.json();

    const page = await app.request(`/p/${shareId}`);
    expect(page.status).toBe(200);
    const csp = page.headers.get('content-security-policy') ?? '';
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain('connect-src https://esm.sh');

    const text = await page.text();
    expect(text).toContain('sandbox="allow-scripts allow-forms"');
    expect(csp).toContain("form-action 'none'");
    expect(text).not.toContain('allow-same-origin');
    // Embed riadok nesmie obsahovať surový </script> z payloadu.
    const embedLine = text.split('\n').find(l => l.includes('var rawHtml')) ?? '';
    expect(embedLine).not.toContain('</script>');
    expect(embedLine).toContain('\\u003c/script>');
    expect(text).not.toContain('</script><script>alert(1)');
  });

  it('cudzí projectId neprepíše share iného vlastníka (IDOR)', async () => {
    const app = buildApp();
    const a = await createShare(app, aliceToken, { projectId: 'proj-shared', html: '<p>alice</p>' });
    const shareIdA = (await a.json()).shareId;

    const b = await createShare(app, bobToken, { projectId: 'proj-shared', html: '<p>bob</p>' });
    expect(b.status).toBe(200);
    const shareIdB = (await b.json()).shareId;
    expect(shareIdB).not.toBe(shareIdA);

    const aliceRow = await db.query('SELECT html FROM public_instant_shares WHERE share_id=$1', [shareIdA]);
    expect(aliceRow.rows[0].html).toBe('<p>alice</p>');
  });

  it('vlastný update zachová shareId a prepíše iba vlastný obsah', async () => {
    const app = buildApp();
    const first = await createShare(app, aliceToken, { projectId: 'proj-own', html: '<p>v1</p>' });
    const shareId = (await first.json()).shareId;
    const second = await createShare(app, aliceToken, { projectId: 'proj-own', html: '<p>v2</p>' });
    expect(second.status).toBe(200);
    expect((await second.json()).shareId).toBe(shareId);
    const rows = await db.query('SELECT html FROM public_instant_shares WHERE owner_id=$1', ['alice']);
    expect(rows.rows.length).toBe(1);
    expect(rows.rows[0].html).toBe('<p>v2</p>');
  });

  it('expirovaný share sa nevráti na /p/ ani v API', async () => {
    const app = buildApp();
    const create = await createShare(app, aliceToken, { projectId: 'proj-exp', html: '<p>x</p>' });
    const { shareId } = await create.json();
    await db.query('UPDATE public_instant_shares SET expires_at=$2 WHERE share_id=$1', [shareId, new Date(Date.now() - 3_600_000).toISOString()]);

    expect((await app.request(`/p/${shareId}`)).status).toBe(404);
    const api = await app.request(`/api/share/${shareId}`, { headers: { Cookie: `lov_token=${aliceToken}; lov_csrf=${csrf}` } });
    expect(api.status).toBe(404);
  });

  it('legacy riadok bez owner_id a expires_at sa nevráti', async () => {
    await db.query(
      'INSERT INTO public_instant_shares (share_id, project_id, title, html) VALUES ($1,$2,$3,$4)',
      ['sh_legacy123', 'p-legacy', 'Legacy', '<p>stary</p>']
    );
    const app = buildApp();
    expect((await app.request('/p/sh_legacy123')).status).toBe(404);
  });

  it('?raw=1 režim je odstránený (404)', async () => {
    const app = buildApp();
    const create = await createShare(app, aliceToken, { projectId: 'proj-raw', html: '<p>x</p>' });
    const { shareId } = await create.json();
    expect((await app.request(`/p/${shareId}?raw=1`)).status).toBe(404);
  });

  it('kvóta: 21. aktívny share vlastníka je odmietnutý', async () => {
    const app = buildApp();
    for (let i = 0; i < 20; i++) {
      const res = await createShare(app, aliceToken, { projectId: `proj-q${i}`, html: `<p>${i}</p>` });
      expect(res.status).toBe(200);
    }
    const over = await createShare(app, aliceToken, { projectId: 'proj-q20', html: '<p>21</p>' });
    expect(over.status).toBe(429);
    expect((await over.json()).error).toBe('share_quota_exceeded');
  });

  const revoke = (app: Hono, token: string, id: string) => app.request(`/api/share/${id}/revoke`, {
    method: 'POST', headers: { Cookie: `lov_token=${token}; lov_csrf=${csrf}`, 'X-CSRF-Token': csrf }
  });

  it('odkaz zruší iba vlastník; obsah sa hneď zmaže', async () => {
    const app = buildApp();
    const { shareId } = await (await createShare(app, aliceToken, { projectId: 'proj-rev', html: '<p>x</p>' })).json();
    expect((await revoke(app, bobToken, shareId)).status).toBe(404);
    expect((await app.request(`/p/${shareId}`)).status).toBe(200);
    expect((await revoke(app, aliceToken, shareId)).status).toBe(200);
    expect((await app.request(`/p/${shareId}`)).status).toBe(404);
    expect((await db.query('SELECT share_id FROM public_instant_shares')).rows).toEqual([]);
  });

  it('projectId vráti iba vlastníkovi', async () => {
    const app = buildApp();
    const { shareId } = await (await createShare(app, aliceToken, { projectId: 'proj-id', html: '<p>x</p>' })).json();
    const read = async (token: string) => (await app.request(`/api/share/${shareId}`, { headers: { Cookie: `lov_token=${token}` } })).json();
    expect((await read(aliceToken)).projectId).toBe('proj-id');
    expect(await read(bobToken)).not.toHaveProperty('projectId');
  });

  it('upratovanie zmaže expirované shares a ponechá aktívne aj legacy riadky', async () => {
    const app = buildApp();
    const old = await (await createShare(app, aliceToken, { projectId: 'old', html: '<p>x</p>' })).json();
    const live = await (await createShare(app, aliceToken, { projectId: 'live', html: '<p>x</p>' })).json();
    await db.query('INSERT INTO public_instant_shares (share_id, project_id, title, html) VALUES ($1,$2,$3,$4)', ['sh_legacy', 'p', 't', 'h']);
    await db.query('UPDATE public_instant_shares SET expires_at=$2 WHERE share_id=$1', [old.shareId, new Date(Date.now() - 1000).toISOString()]);
    expect(await deleteExpiredShares(db)).toBe(1);
    const left = (await db.query('SELECT share_id FROM public_instant_shares')).rows.map(r => r.share_id).sort();
    expect(left).toEqual([live.shareId, 'sh_legacy'].sort());
  });

  it('chyba databázy vráti 503 namiesto falošného úspechu', async () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    const app = new Hono();
    app.use('/api/*', makeAuthMiddleware(secret, undefined, undefined, db));
    const broken: DbLike = { query: async () => { throw new Error('down'); }, transaction: async () => { throw new Error('down'); } };
    app.route('/', shareRouter(broken, () => true, { enabled: true }));
    expect((await createShare(app, aliceToken, { projectId: 'p', html: '<p>x</p>' })).status).toBe(503);
    expect((await app.request('/p/sh_abcdefghij')).status).toBe(503);
    quiet.mockRestore();
  });

  it('rate-limit kľúč je user id, nie client X-Forwarded-For hlavička', async () => {
    const keys: string[] = [];
    const app = buildApp(k => { keys.push(k); return true; });
    const res = await createShare(app, aliceToken, { projectId: 'proj-rl', html: '<p>x</p>' }, { 'X-Forwarded-For': '1.2.3.4' });
    expect(res.status).toBe(200);
    expect(keys).toContain('share_create:alice');
    expect(keys.some(k => k.includes('1.2.3.4'))).toBe(false);
  });
});

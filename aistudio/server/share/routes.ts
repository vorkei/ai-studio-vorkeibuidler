import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import crypto from 'node:crypto';
import type { DbLike } from '../db/pool';
import { getUserFromContext } from '../auth/middleware';
import { clientIp } from '../security/clientIp';

/* P0 hardening (forenzná diagnostika F-01/F-02/F-03/F-07/F-10/F-11/F-13/F-17):
   - create vyžaduje prihláseného vlastníka; projectId od klienta sa NIKDY
     nepoužije na výber cudzieho záznamu (update filtruje owner_id),
   - embed HTML do <script> escapuje '<' (JSON.stringify neescapuje </script>),
   - /p/ stránka: iframe sandbox bez allow-same-origin, CSP s frame-ancestors 'none',
     connect-src len na esm.sh; ?raw=1 režim je odstránený,
   - shareId z CSPRNG, expirácia, kvóty na vlastníka, rate limit nie z client hlavičiek,
   - kill-switch SHARE_ENABLED (predvolene VYPNUTÉ); legacy riadky bez
     owner_id/expires_at sa nevrátia (zámerne — neowned obsah bez expiráace). */

export interface InstantShareRow {
  share_id: string;
  project_id: string;
  owner_id: string | null;
  title: string;
  html: string;
  expires_at: Date | null;
  created_at: Date;
  updated_at: Date;
  views_count: number;
}

const MAX_HTML_BYTES = 3_000_000;   // zhodné s publish maxArtifactBytes
const MAX_SHARES_PER_OWNER = 20;    // zhodné s publish maxArtifacts
const MAX_OWNER_BYTES = 30_000_000; // zhodné s publish maxOwnerBytes
const SHARE_TTL_MS = 30 * 86_400_000; // 30 dní
const SHARE_ID_RE = /^[a-zA-Z0-9_-]{3,64}$/;
const PROJECT_ID_RE = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,199}$/;
const encoder = new TextEncoder();
const byteLen = (s: string): number => encoder.encode(s).byteLength;

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

/** CSPRNG shareId — capability URL nesmie byť z Math.random(). */
function generateShareId(): string {
  const chars = 'abcdefghjkmnpqrstuvwxyz23456789';
  let out = 'sh_';
  for (let i = 0; i < 10; i++) out += chars[crypto.randomInt(chars.length)];
  return out;
}

/** Bezpečný embed reťazca do inline <script>: JSON.stringify neescapuje </script>,
 *  preto sa '<' (a oddeľovače riadkov) prepíšu na unicode úniky. */
function embedJson(value: string): string {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

/** Verejná URL podľa konfigurácie, nie podľa client Host hlavičky. */
function shareUrlFor(shareId: string): string {
  const base = (process.env.LOV_APP_URL || '').trim().replace(/\/+$/, '');
  return base ? `${base}/p/${shareId}` : `/p/${shareId}`;
}

/* Rate-limit kľúč pre čítanie: clientIp() z trusted-proxy helpera
   (server/security/clientIp.ts) — viď komentár tam. */
function isActive(row: InstantShareRow, now: Date): boolean {
  return row.expires_at !== null && row.expires_at.getTime() > now.getTime();
}

const memoryShares = new Map<string, InstantShareRow>();

/** DB je jediný zdroj pravdy, keď je nakonfigurovaná; jej chyba sa neschováva za pamäť. */
async function readShare(db: DbLike | null | undefined, shareId: string, now: Date): Promise<InstantShareRow | null> {
  if (db) {
    // expires_at > now() zámerne vylučuje aj NULL (legacy neowned riadky).
    const res = await db.query(
      'SELECT share_id, project_id, owner_id, title, html, expires_at, created_at, updated_at, views_count FROM public_instant_shares WHERE share_id = $1 AND expires_at > now()',
      [shareId]
    );
    if (!res.rows.length) return null;
    db.query('UPDATE public_instant_shares SET views_count = views_count + 1 WHERE share_id = $1', [shareId]).catch(() => {});
    return res.rows[0] as InstantShareRow;
  }
  const row = memoryShares.get(shareId);
  if (row && isActive(row, now)) {
    row.views_count++;
    return row;
  }
  return null;
}

/** Zmaže jednu dávku expirovaných shares. Legacy riadky bez expirácie necháva na operátora. */
export async function deleteExpiredShares(db: DbLike, limit = 500): Promise<number> {
  const result = await db.query(
    'DELETE FROM public_instant_shares WHERE share_id IN (SELECT share_id FROM public_instant_shares WHERE expires_at <= now() ORDER BY expires_at LIMIT $1)',
    [limit]
  );
  return result.rowCount ?? 0;
}

/** Hodinové upratovanie; beží aj pri vypnutom share, aby staré dáta neostali v DB. */
export function startShareCleanup(db: DbLike, intervalMs = 3_600_000): () => void {
  const run = () => { deleteExpiredShares(db).catch(() => console.error('[ShareRouter] cleanup expirovaných shares zlyhal')); };
  run();
  const timer = setInterval(run, intervalMs);
  timer.unref?.();
  return () => clearInterval(timer);
}

export interface ShareRouterOptions {
  /** Kill-switch; predvolene sa číta z SHARE_ENABLED (predvolene vypnuté). */
  enabled?: boolean;
  now?: () => Date;
}

export function shareRouter(
  db?: DbLike | null,
  allow: (key: string) => boolean = () => true,
  options: ShareRouterOptions = {}
) {
  const enabled = options.enabled ?? (process.env.SHARE_ENABLED === '1');
  const now = options.now ?? (() => new Date());
  const router = new Hono();
  router.onError((_error, c) => c.json({ error: 'share_unavailable' }, 503));

  /* Kill-switch: vypnutý router odpovedá 404 na všetko (ani neprezrádza existenciu). */
  router.use('/api/share/*', async (c, next) => {
    if (!enabled) return c.json({ error: 'share_disabled' }, 404);
    await next();
  });
  router.use('/p/*', async (c, next) => {
    if (!enabled) return c.notFound();
    await next();
  });

  router.use('/api/share/*', async (c, next) => {
    c.header('Cache-Control', 'no-store');
    c.header('X-Content-Type-Options', 'nosniff');
    await next();
  });
  router.use('/p/*', async (c, next) => {
    c.header('Cache-Control', 'no-store');
    c.header('X-Content-Type-Options', 'nosniff');
    c.header('Referrer-Policy', 'no-referrer');
    await next();
  });

  // Limit tela: 3 MB HTML + JSON obal (skutočný limit sa kontroluje po parsovaní).
  router.use('/api/share/*', bodyLimit({ maxSize: 4_500_000, onError: c => c.json({ error: 'payload_too_large' }, 413) }));

  // 1. POST /api/share/create — vytvorenie alebo update VLASTNÉHO share
  router.post('/api/share/create', async c => {
    const user = getUserFromContext(c);
    if (!user) return c.json({ error: 'unauthenticated' }, 401);
    // Limit per používateľ (nie per client-IP hlavička — tá sa dá falzifikovať).
    if (!allow('share_create:' + user.id)) return c.json({ error: 'rate_limit' }, 429);

    let body: { projectId?: string; title?: string; html?: string };
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: 'invalid_json' }, 400);
    }

    const html = (body.html || '').trim();
    if (!html) return c.json({ error: 'html_required' }, 400);
    const htmlBytes = byteLen(html);
    if (htmlBytes > MAX_HTML_BYTES) {
      return c.json({ error: 'html_too_large' }, 413);
    }

    const projectId = (body.projectId || '').trim();
    if (!PROJECT_ID_RE.test(projectId)) return c.json({ error: 'invalid_project_id' }, 400);
    const title = (body.title || '').trim().slice(0, 200) || 'VORKEI Aplikácia';
    const expiresAt = new Date(now().getTime() + SHARE_TTL_MS);

    if (db) {
      if (!db.transaction) return c.json({ error: 'share_unavailable' }, 503);
      try {
        const saved = await db.transaction(async tx => {
          // Zámok na riadku vlastníka serializuje súbežné create, takže kvótu nemožno obísť pretekom.
          if (!(await tx.query('SELECT id FROM users WHERE id = $1 FOR UPDATE', [user.id])).rows.length) return null;
          const existing = (await tx.query(
            'SELECT share_id FROM public_instant_shares WHERE project_id = $1 AND owner_id = $2 AND expires_at > now()',
            [projectId, user.id]
          )).rows[0]?.share_id as string | undefined;
          const usage = (await tx.query(
            'SELECT COUNT(*) AS n, COALESCE(SUM(octet_length(html)),0) AS bytes FROM public_instant_shares WHERE owner_id = $1 AND expires_at > now() AND share_id <> $2',
            [user.id, existing ?? '']
          )).rows[0];
          if (Number(usage?.n ?? 0) >= MAX_SHARES_PER_OWNER || Number(usage?.bytes ?? 0) + htmlBytes > MAX_OWNER_BYTES)
            return 'quota' as const;
          if (existing) {
            await tx.query(
              'UPDATE public_instant_shares SET title=$1, html=$2, expires_at=$3, updated_at=now() WHERE share_id=$4 AND owner_id=$5',
              [title, html, expiresAt.toISOString(), existing, user.id]
            );
            return { shareId: existing };
          }
          const shareId = generateShareId();
          await tx.query(
            'INSERT INTO public_instant_shares (share_id, project_id, owner_id, title, html, expires_at, created_at, updated_at, views_count) VALUES ($1,$2,$3,$4,$5,$6,now(),now(),0)',
            [shareId, projectId, user.id, title, html, expiresAt.toISOString()]
          );
          return { shareId };
        });
        if (saved === null) return c.json({ error: 'unauthenticated' }, 401);
        if (saved === 'quota') return c.json({ error: 'share_quota_exceeded' }, 429);
        return c.json({ ok: true, shareId: saved.shareId, shareUrl: shareUrlFor(saved.shareId), title });
      } catch {
        // Žiadny tichý zápis do pamäte: odkaz by po reštarte zmizol, hoci klient dostal úspech.
        console.error('[ShareRouter] zápis share zlyhal');
        return c.json({ error: 'share_unavailable' }, 503);
      }
    }

    // Pamäť sa používa iba bez nakonfigurovanej DB (testy) — rovnaké pravidlá owner/expirácia/kvóta.
    const mine = [...memoryShares.values()].filter(r => r.owner_id === user.id && isActive(r, now()));
    const existingEntry = mine.find(r => r.project_id === projectId);
    if (existingEntry) {
      const otherBytes = mine.filter(r => r.share_id !== existingEntry.share_id).reduce((s, r) => s + byteLen(r.html), 0);
      if (otherBytes + htmlBytes > MAX_OWNER_BYTES) return c.json({ error: 'share_quota_exceeded' }, 429);
      memoryShares.set(existingEntry.share_id, { ...existingEntry, title, html, expires_at: expiresAt, updated_at: now() });
      return c.json({ ok: true, shareId: existingEntry.share_id, shareUrl: shareUrlFor(existingEntry.share_id), title });
    }
    if (mine.length >= MAX_SHARES_PER_OWNER) return c.json({ error: 'share_quota_exceeded' }, 429);
    if (mine.reduce((s, r) => s + byteLen(r.html), 0) + htmlBytes > MAX_OWNER_BYTES) {
      return c.json({ error: 'share_quota_exceeded' }, 429);
    }
    const shareId = generateShareId();
    memoryShares.set(shareId, {
      share_id: shareId,
      project_id: projectId,
      owner_id: user.id,
      title,
      html,
      expires_at: expiresAt,
      created_at: now(),
      updated_at: now(),
      views_count: 0
    });
    return c.json({ ok: true, shareId, shareUrl: shareUrlFor(shareId), title });
  });

  // 1b. POST /api/share/:shareId/revoke — vlastník okamžite zruší verejný odkaz (obsah sa zmaže)
  router.post('/api/share/:shareId/revoke', async c => {
    const user = getUserFromContext(c);
    if (!user) return c.json({ error: 'unauthenticated' }, 401);
    if (!allow('share_revoke:' + user.id)) return c.json({ error: 'rate_limit' }, 429);
    const shareId = c.req.param('shareId');
    if (!SHARE_ID_RE.test(shareId)) return c.json({ error: 'invalid_share_id' }, 400);
    if (db) {
      try {
        const removed = await db.query('DELETE FROM public_instant_shares WHERE share_id = $1 AND owner_id = $2 RETURNING share_id', [shareId, user.id]);
        return removed.rows.length ? c.json({ ok: true }) : c.json({ error: 'share_not_found' }, 404);
      } catch {
        return c.json({ error: 'share_unavailable' }, 503);
      }
    }
    if (memoryShares.get(shareId)?.owner_id !== user.id) return c.json({ error: 'share_not_found' }, 404);
    memoryShares.delete(shareId);
    return c.json({ ok: true });
  });

  // 2. GET /api/share/:shareId — detail (v auth režime chráni middleware; dáta sú rovnaké ako verejná /p/ stránka)
  router.get('/api/share/:shareId', async c => {
    const shareId = c.req.param('shareId');
    if (!shareId || !SHARE_ID_RE.test(shareId)) {
      return c.json({ error: 'invalid_share_id' }, 400);
    }
    if (!allow('share_read:' + clientIp(c))) return c.json({ error: 'rate_limit' }, 429);

    const row = await readShare(db, shareId, now());
    if (!row) return c.json({ error: 'share_not_found' }, 404);

    return c.json({
      ok: true,
      shareId: row.share_id,
      // projectId je interný identifikátor vlastníka, cudziemu čitateľovi sa nevracia.
      ...(getUserFromContext(c)?.id === row.owner_id ? { projectId: row.project_id } : {}),
      title: row.title,
      html: row.html,
      createdAt: row.created_at,
      expiresAt: row.expires_at,
      viewsCount: Number(row.views_count)
    });
  });

  // 3. GET /p/:shareId — verejný standalone náhľad. Žiadne query stringy (raw režim odstránený).
  router.get('/p/:shareId', async c => {
    if (new URL(c.req.url).search) return c.notFound();
    const shareId = c.req.param('shareId');
    if (!shareId || !SHARE_ID_RE.test(shareId)) {
      return c.text('Neplatný formát odkazu.', 400);
    }
    if (!allow('share_page:' + clientIp(c))) return c.json({ error: 'rate_limit' }, 429);

    const row = await readShare(db, shareId, now());
    if (!row) {
      c.header('Content-Security-Policy', "frame-ancestors 'none'; base-uri 'none'; form-action 'none'");
      return c.html(`<!DOCTYPE html>
<html lang="sk">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Odkaz nenájdený · VORKEI</title>
  <style>
    body { background: #0c0d10; color: #f4f4f5; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif; display: flex; align-items: center; justify-content: center; height: 100vh; margin: 0; }
    .card { background: #18181b; border: 1px solid rgba(255,255,255,0.1); border-radius: 16px; padding: 32px; max-width: 440px; text-align: center; }
    h2 { color: #fb7185; }
    p { color: #a1a1aa; line-height: 1.6; }
    a { display: inline-block; margin-top: 16px; background: #27272a; color: #fff; text-decoration: none; padding: 10px 18px; border-radius: 10px; font-size: 14px; }
  </style>
</head>
<body>
  <div class="card">
    <h2>404 · Náhľad nenájdený</h2>
    <p>Tento verejný odkaz na projekt buď neexistuje, vypršal, alebo bol nahradený novou verziou.</p>
    <a href="/">Prejsť do VORKEI Builder</a>
  </div>
</body>
</html>`, 404);
    }

    const escapedTitle = escapeHtml(row.title);
    const appBase = (process.env.LOV_APP_URL || '').trim().replace(/\/+$/, '');
    const homeUrl = appBase || '/';

    /* CSP wrapperu: frame-ancestors 'none' (anti-clickjacking), connect-src len esm.sh
       (img-src https: však stále dovoľuje odchádzajúce požiadavky na obrázky), object/base/form zakázané. srcdoc iframe dedí
       túto politiku; samotný obsah má vlastnú meta CSP z kompilátora. allow-forms iba spustí submit handlery appky;
       skutočné odoslanie formulára blokuje form-action 'none'. */
    c.header(
      'Content-Security-Policy',
      "script-src 'unsafe-inline' https://esm.sh; style-src 'unsafe-inline' https://esm.sh; img-src data: blob: https:; font-src data: https://esm.sh; connect-src https://esm.sh; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"
    );

    const pageHtml = `<!DOCTYPE html>
<html lang="sk">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no, viewport-fit=cover">
  <title>${escapedTitle} · VORKEI Client Preview</title>
  <style>
    *, *::before, *::after { box-sizing: border-box; }
    html, body {
      margin: 0;
      padding: 0;
      width: 100%;
      height: 100%;
      overflow: hidden;
      background: #090a0f;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
    }
    #frame-container {
      width: 100%;
      height: 100%;
      display: flex;
      align-items: center;
      justify-content: center;
      background: #090a0f;
    }
    #client-preview-frame {
      width: 100%;
      height: 100%;
      border: none;
      display: block;
      background: #ffffff;
      transition: width 0.25s cubic-bezier(0.16, 1, 0.3, 1), box-shadow 0.25s cubic-bezier(0.16, 1, 0.3, 1);
    }
    #client-preview-frame.mode-mobile {
      width: 390px;
      max-width: 100%;
      height: min(844px, calc(100vh - 60px));
      border-radius: 28px;
      border: 8px solid #1f2028;
      box-shadow: 0 25px 50px -12px rgba(0, 0, 0, 0.85), 0 0 30px rgba(74, 222, 128, 0.15);
    }
    #client-preview-frame.mode-tablet {
      width: 768px;
      max-width: 100%;
      height: min(1024px, calc(100vh - 60px));
      border-radius: 20px;
      border: 6px solid #1f2028;
      box-shadow: 0 25px 50px -12px rgba(0, 0, 0, 0.85);
    }
    #vorkei-watermark {
      position: fixed;
      bottom: 12px;
      left: 50%;
      transform: translateX(-50%);
      z-index: 2147483647;
      display: flex;
      align-items: center;
      gap: 12px;
      padding: 6px 16px;
      background: rgba(18, 18, 24, 0.88);
      border: 1px solid rgba(255, 255, 255, 0.12);
      backdrop-filter: blur(14px);
      -webkit-backdrop-filter: blur(14px);
      border-radius: 999px;
      box-shadow: 0 4px 24px rgba(0, 0, 0, 0.6), 0 0 20px rgba(74, 222, 128, 0.12);
      color: #fafafa;
      font-size: 12px;
      user-select: none;
    }
    .watermark-link {
      display: flex;
      align-items: center;
      gap: 6px;
      color: #e4e4e7;
      text-decoration: none;
      font-size: 12px;
    }
    .watermark-link:hover { color: #4ade80; }
    .bolt { color: #4ade80; font-weight: 700; }
    .vp-toggles { display: flex; align-items: center; gap: 4px; border-left: 1px solid rgba(255,255,255,0.15); padding-left: 8px; }
    .vp-btn {
      background: transparent;
      border: 1px solid rgba(255,255,255,0.12);
      color: #a1a1aa;
      border-radius: 6px;
      padding: 3px 8px;
      font-size: 11px;
      cursor: pointer;
    }
    .vp-btn.active, .vp-btn:hover { color: #ffffff; border-color: #4ade80; background: rgba(74, 222, 128, 0.12); }
    @media (max-width: 600px) {
      #vorkei-watermark { bottom: 8px; padding: 6px 12px; }
      .vp-toggles { display: none; }
    }
  </style>
</head>
<body>
  <div id="frame-container">
    <iframe id="client-preview-frame" sandbox="allow-scripts allow-forms" title="${escapedTitle}"></iframe>
  </div>

  <div id="vorkei-watermark">
    <a class="watermark-link" href="${escapeHtml(homeUrl)}" target="_blank" rel="noopener noreferrer">
      <span class="bolt">⚡</span> Built with <strong>VORKEI AI</strong> · Postav si vlastnú appku →
    </a>
    <div class="vp-toggles">
      <button type="button" class="vp-btn active" id="btn-desktop" onclick="setVp('desktop')">Desktop</button>
      <button type="button" class="vp-btn" id="btn-tablet" onclick="setVp('tablet')">Tablet</button>
      <button type="button" class="vp-btn" id="btn-mobile" onclick="setVp('mobile')">Mobile</button>
    </div>
  </div>

  <script>
    var rawHtml = ${embedJson(row.html)};
    var iframe = document.getElementById('client-preview-frame');
    iframe.srcdoc = rawHtml;

    function setVp(mode) {
      iframe.className = mode === 'desktop' ? '' : 'mode-' + mode;
      document.getElementById('btn-desktop').classList.toggle('active', mode === 'desktop');
      document.getElementById('btn-tablet').classList.toggle('active', mode === 'tablet');
      document.getElementById('btn-mobile').classList.toggle('active', mode === 'mobile');
    }
  </script>
</body>
</html>`;

    return c.html(pageHtml);
  });

  return router;
}

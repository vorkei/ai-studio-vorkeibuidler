import crypto from 'node:crypto';
import firebaseConfig from '../../firebase-applet-config.json' with { type: 'json' };

/** Something worth a look that does not mean that the app is broken. */
export class Warn extends Error {}
/** The check could not find out the answer. */
export class Unknown extends Error {}

export type State = 'ok' | 'fail' | 'warn' | 'unknown';
export interface Result {
  id: string;
  name: string;
  state: State;
  detail?: string;
}

export interface Target {
  /** The origin of the deployed app, without a slash at the end. */
  origin: string;
  /** Allows the build that browser tests use. Never for the real app. */
  testBuild?: boolean;
  /** Where Firebase answers; only the tests of these checks change it. */
  firebaseApi?: string;
}

interface Check {
  id: string;
  name: string;
  run: (target: Target) => Promise<void>;
}

// The first request may wait for Cloud Run to start a server.
const TIMEOUT_MS = 30_000;
const IS_LOCAL = /^http:\/\/(localhost|127\.0\.0\.1)(:|$)/;

export function must(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

const load = (target: Target, path: string, init: RequestInit = {}) =>
  fetch(target.origin + path, { redirect: 'manual', signal: AbortSignal.timeout(TIMEOUT_MS), ...init });

async function mustAnswer(target: Target, path: string, status: number, init?: RequestInit): Promise<Response> {
  const res = await load(target, path, init);
  must(res.status === status, `${init?.method ?? 'GET'} ${path} odpovedal ${res.status}, má byť ${status}.`);
  return res;
}

const isApp = (html: string) => /<title>VORKEI/.test(html) && html.includes('id="root"');

async function loadPage(target: Target): Promise<{ res: Response; html: string }> {
  const res = await mustAnswer(target, '/', 200);
  const html = await res.text();
  must(isApp(html), 'Na adrese nie je VORKEI.');
  return { res, html };
}

/** Every script of the app: those named by the page and those that the scripts load later. */
async function loadScripts(target: Target): Promise<string> {
  const { html } = await loadPage(target);
  const queue = [...html.matchAll(/(?:src|href)="(\/assets\/[^"]+\.js)"/g)].map(([, path]) => path);
  must(queue.length > 0, 'Stránka nemá žiadny skript.');
  const seen = new Set(queue);
  let all = '';
  for (let path = queue.shift(); path; path = queue.shift()) {
    const code = await (await mustAnswer(target, path, 200)).text();
    all += code;
    for (const [, name] of code.matchAll(/["'`/]([\w-]+-[\w-]{8}\.js)["'`]/g)) {
      const next = `/assets/${name}`;
      if (!seen.has(next)) queue.push(next);
      seen.add(next);
    }
  }
  return all;
}

const JSON_POST = { method: 'POST', headers: { 'Content-Type': 'application/json' } };

/** Looks like a token of this project, but nobody signed it. */
function forgedToken(): string {
  const now = Math.floor(Date.now() / 1000);
  const part = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const header = { alg: 'RS256', kid: 'smoke' };
  const claims = {
    iss: `https://securetoken.google.com/${firebaseConfig.projectId}`,
    aud: firebaseConfig.projectId,
    sub: 'smoke',
    email_verified: true,
    iat: now - 60,
    exp: now + 600,
  };
  return `${part(header)}.${part(claims)}.${crypto.randomBytes(256).toString('base64url')}`;
}

export const CHECKS: Check[] = [
  {
    id: 'health',
    name: 'Server beží',
    async run(target) {
      const res = await mustAnswer(target, '/health', 200);
      must(((await res.json()) as { ok?: unknown }).ok === true, '/health nehlási ok.');
    },
  },
  {
    id: 'page',
    name: 'Appka sa otvorí aj na adrese projektu a po oprave sa neukáže stará',
    async run(target) {
      const { res } = await loadPage(target);
      must(/no-cache/.test(res.headers.get('cache-control') ?? ''), 'Úvodná stránka sa smie držať v pamäti, nová verzia by sa neukázala.');
      must(isApp(await (await mustAnswer(target, '/project/smoke', 200)).text()), '/project/… neotvorí appku.');
    },
  },
  {
    id: 'app-url',
    name: 'APP_URL sedí s adresou',
    async run(target) {
      const { html } = await loadPage(target);
      const picture = /property="og:image" content="([^"]*)"/.exec(html)?.[1] ?? '';
      must(/^https?:\/\//.test(picture), 'APP_URL nie je nastavené, pripojenie GitHubu ani obrázok odkazu nebudú fungovať.');
      const origin = new URL(picture).origin;
      if (origin !== target.origin) {
        throw new Warn(`APP_URL je ${origin}. Pri skúške kandidáta je to správne, pri ostrej adrese ho oprav.`);
      }
    },
  },
  {
    id: 'files',
    name: 'Súbory appky existujú, sú zmenšené a chýbajúci súbor je 404',
    async run(target) {
      const { html } = await loadPage(target);
      const paths = new Set([...html.matchAll(/(?:src|href)="(\/[^"]+\.\w+)"/g)].map(([, path]) => path));
      for (const path of paths) {
        const res = await mustAnswer(target, path, 200);
        must(!/text\/html/.test(res.headers.get('content-type') ?? ''), `${path} vrátil stránku namiesto súboru.`);
        if (!/\.(js|css)$/.test(path)) continue;
        must(/gzip|br|zstd/.test(res.headers.get('content-encoding') ?? ''), `${path} nie je zmenšený.`);
        must(/immutable/.test(res.headers.get('cache-control') ?? ''), `${path} sa nedrží v pamäti prehliadača.`);
      }
      await mustAnswer(target, '/assets/smoke-neexistuje.js', 404);
    },
  },
  {
    id: 'build',
    name: 'Zostavenie je ostré a patrí k tomuto Firebase projektu',
    async run(target) {
      const code = await loadScripts(target);
      must(code.includes(firebaseConfig.projectId), 'V appke je iný Firebase projekt než v repozitári.');
      if (!target.testBuild) {
        must(!code.includes('127.0.0.1:9099'), 'Appka je zostavená s VITE_E2E a pripája sa na testovaciu databázu.');
      }
    },
  },
  {
    id: 'headers',
    name: 'Bezpečnostné hlavičky',
    async run(target) {
      const { headers } = await mustAnswer(target, '/', 200);
      for (const [name, pattern] of [
        ['strict-transport-security', /max-age=\d{7,}/],
        ['x-content-type-options', /^nosniff$/],
        ['referrer-policy', /strict-origin-when-cross-origin/],
        ['content-security-policy', /frame-ancestors 'self'/],
      ] as const) {
        must(pattern.test(headers.get(name) ?? ''), `Chýba alebo je zlá hlavička ${name}.`);
      }
      must(!headers.has('x-powered-by'), 'Server prezrádza, na čom beží (x-powered-by).');
    },
  },
  {
    id: 'pwa',
    name: 'Inštalácia: manifest, ikony a service worker',
    async run(target) {
      const res = await mustAnswer(target, '/manifest.webmanifest', 200);
      const manifest = (await res.json()) as { name?: string; icons?: Array<{ src: string }> };
      must(manifest.name === 'VORKEI', 'Manifest nie je od VORKEI.');
      must(manifest.icons?.length, 'Manifest nemá ikony.');
      for (const { src } of manifest.icons) {
        const icon = Buffer.from(await (await mustAnswer(target, src, 200)).arrayBuffer());
        must(icon.subarray(1, 4).toString() === 'PNG', `${src} nie je obrázok PNG.`);
      }
      const worker = await mustAnswer(target, '/sw.js', 200);
      must(/javascript/.test(worker.headers.get('content-type') ?? ''), '/sw.js nie je skript.');
      must(/no-cache/.test(worker.headers.get('cache-control') ?? ''), '/sw.js sa smie držať v pamäti, nová verzia by neprišla.');
    },
  },
  {
    id: 'private',
    name: 'Zdrojové súbory a nastavenia servera sa nedajú stiahnuť',
    async run(target) {
      for (const path of ['/.env', '/server.ts', '/package.json', '/firestore.rules', '/firebase-applet-config.json', '/.git/config']) {
        const res = await load(target, path);
        must(res.status === 404 || isApp(await res.text()), `${path} je verejne dostupný.`);
      }
    },
  },
  {
    id: 'sign-in',
    name: 'Bez prihlásenia server nič neurobí a AI sa nespustí',
    async run(target) {
      for (const path of ['/api/usage', '/api/github/status', '/api/github/repos']) await mustAnswer(target, path, 401);
      await mustAnswer(target, '/api/generate', 401, { ...JSON_POST, body: '{}' });
      await mustAnswer(target, '/api/generate', 403, {
        ...JSON_POST,
        headers: { ...JSON_POST.headers, Origin: 'https://cudzia-stranka.example' },
        body: '{}',
      });
      const unknown = await mustAnswer(target, '/api/smoke-neexistuje', 404);
      must(/json/.test(unknown.headers.get('content-type') ?? ''), 'Neznáma adresa API nevracia JSON.');
    },
  },
  {
    id: 'google-keys',
    name: 'Server vie overiť prihlásenie a falošný token odmietne',
    async run(target) {
      const res = await load(target, '/api/usage', { headers: { Authorization: `Bearer ${forgedToken()}` } });
      must(res.status !== 503, 'Server sa nedostal ku kľúčom Googlu, nikoho neprihlási.');
      must(res.status === 401, `Falošný token dostal odpoveď ${res.status}, má byť 401.`);
    },
  },
  {
    id: 'storage',
    name: 'Server má prístup k databáze (limity AI a GitHub)',
    async run(target) {
      // An unfinished GitHub sign-in that nobody started: the server has to look for it in its storage.
      const random = () => crypto.randomBytes(32).toString('hex');
      const res = await load(target, `/auth/callback?code=smoke&state=${random()}`, {
        headers: { Cookie: `oauth_state_nonce=${random()}` },
      }).catch(() => null);
      must(res && res.status !== 500, 'Server nemá prístup k Firestore. Pridaj jeho účtu rolu roles/datastore.user.');
      must(res.status === 400, `/auth/callback odpovedal ${res.status}, má byť 400.`);
    },
  },
  {
    id: 'google-domain',
    name: 'Adresa je povolená na prihlásenie cez Google',
    async run(target) {
      if (IS_LOCAL.test(target.origin) && !target.firebaseApi) throw new Unknown('Na počítači sa nekontroluje.');
      // The public web key, the same request that the sign-in button makes. Nobody is signed in.
      const api = target.firebaseApi ?? 'https://identitytoolkit.googleapis.com';
      const res = await fetch(`${api}/v1/projects?key=${encodeURIComponent(firebaseConfig.apiKey)}`, {
        headers: { Referer: `${target.origin}/` },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      }).catch(() => null);
      if (!res?.ok) throw new Unknown('Firebase neodpovedal, over to prihlásením.');
      const { authorizedDomains = [] } = (await res.json()) as { authorizedDomains?: string[] };
      const { hostname } = new URL(target.origin);
      must(
        authorizedDomains.some(domain => hostname === domain || hostname.endsWith(`.${domain}`)),
        `Firebase nepozná ${hostname}. Pridaj ju v Authentication, Settings, Authorized domains.`,
      );
    },
  },
];

export async function runCheck({ id, name, run }: Check, target: Target): Promise<Result> {
  try {
    await run(target);
    return { id, name, state: 'ok' };
  } catch (err) {
    const state = err instanceof Warn ? 'warn' : err instanceof Unknown ? 'unknown' : 'fail';
    const message = err instanceof Error ? err.message : String(err);
    const detail = err instanceof TypeError || (err as Error).name === 'TimeoutError' ? `Server neodpovedal (${message}).` : message;
    return { id, name, state, detail };
  }
}

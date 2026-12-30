import crypto from 'node:crypto';
import { log } from './log.ts';
import { getServerStore } from './store.ts';
import { decryptSecret, encryptSecret } from './tokenCrypto.ts';

const STATE_TTL_MS = 10 * 60 * 1000; // 10 minutes
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

export interface GitHubSessionUser {
  login: string;
  name?: string | null;
  avatarUrl?: string;
}

export interface GitHubSession {
  accessToken: string;
  user: GitHubSessionUser;
}

const globalStore = globalThis as typeof globalThis & {
  __vorkeiEphemeralSessionSecret?: string;
  __vorkeiSessionSecretWarned?: boolean;
};

export const STATE_COOKIE_NAME = 'oauth_state_nonce';
export const SESSION_COOKIE_NAME = 'oauth_session';

function getSessionSigningSecret(): string {
  const configured = process.env['SESSION_SECRET']?.trim();
  if (configured) return configured;
  if (process.env['NODE_ENV'] === 'production' && !globalStore.__vorkeiSessionSecretWarned) {
    globalStore.__vorkeiSessionSecretWarned = true;
    log(
      'WARNING',
      '[oauth] SESSION_SECRET nie je nastavený v produkcii — používam dočasný podpisovací kľúč v RAM, takže reštart servera odhlási aktívne GitHub relácie.',
    );
  }
  if (!globalStore.__vorkeiEphemeralSessionSecret) {
    globalStore.__vorkeiEphemeralSessionSecret = crypto.randomBytes(32).toString('hex');
  }
  return globalStore.__vorkeiEphemeralSessionSecret;
}

export function getAppUrl(): string {
  const raw = process.env['APP_URL']?.trim() || 'http://localhost:3000';
  return raw.replace(/\/+$/, '');
}

export function getExpectedOrigin(): string {
  return new URL(getAppUrl()).origin;
}

export function isAllowedRequestOrigin(originHeader: string | undefined): boolean {
  if (!originHeader) return false;
  return originHeader === getExpectedOrigin();
}

export function isAllowedGenerateOrigin(
  originHeader: string | undefined,
  hostHeader: string | undefined,
  secFetchSite?: string | undefined,
): boolean {
  if (secFetchSite && secFetchSite.toLowerCase() === 'cross-site') {
    return false;
  }
  if (!originHeader) {
    return true;
  }
  const normalized = originHeader.trim();
  if (!normalized || normalized.toLowerCase() === 'null') {
    return false;
  }
  try {
    const parsed = new URL(normalized);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return false;
    }
    if (parsed.origin === getExpectedOrigin()) {
      return true;
    }
    if (hostHeader && parsed.host.toLowerCase() === hostHeader.trim().toLowerCase()) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

export function getRedirectUri(callbackPath = '/auth/callback'): string {
  return `${getAppUrl()}${callbackPath}`;
}

export function isGitHubOAuthConfigured(): boolean {
  const clientId = process.env['GITHUB_CLIENT_ID']?.trim();
  const clientSecret = process.env['GITHUB_CLIENT_SECRET']?.trim();
  return Boolean(clientId && clientSecret);
}

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

function hmacSign(sessionId: string): string {
  return crypto
    .createHmac('sha256', getSessionSigningSecret())
    .update(sessionId, 'utf8')
    .digest('hex');
}

export function signSessionCookieValue(sessionId: string): string {
  return `${sessionId}.${hmacSign(sessionId)}`;
}

export function verifySessionCookieValue(cookieValue: string | undefined): string | null {
  if (!cookieValue || typeof cookieValue !== 'string') return null;
  const dotIdx = cookieValue.lastIndexOf('.');
  if (dotIdx <= 0 || dotIdx >= cookieValue.length - 1) return null;
  const sessionId = cookieValue.slice(0, dotIdx);
  const sig = cookieValue.slice(dotIdx + 1);
  if (!/^[a-f0-9]{64}$/.test(sessionId) || !/^[a-f0-9]{64}$/.test(sig)) return null;

  const expectedBuf = Buffer.from(hmacSign(sessionId), 'utf8');
  const actualBuf = Buffer.from(sig, 'utf8');
  if (expectedBuf.length !== actualBuf.length) return null;
  if (!crypto.timingSafeEqual(expectedBuf, actualBuf)) return null;
  return sessionId;
}

const stateKey = (state: string) => `githubState:${sha256Hex(state)}`;
const sessionKey = (sessionId: string) => `githubSession:${sha256Hex(sessionId)}`;

/** Starts a GitHub sign-in for one account. The state works once and only with the browser's nonce. */
export async function createOAuthState(uid: string): Promise<{ state: string; nonce: string }> {
  const state = crypto.randomBytes(32).toString('hex');
  const nonce = crypto.randomBytes(32).toString('hex');
  await getServerStore().set(stateKey(state), {
    uid,
    nonceHash: sha256Hex(nonce),
    expiresAt: Date.now() + STATE_TTL_MS,
  });
  return { state, nonce };
}

/** Returns the account that started the sign-in, or null when the attempt is not valid. */
export async function consumeOAuthState(
  incomingState: string | undefined,
  cookieNonce: string | undefined,
): Promise<string | null> {
  if (!incomingState || !cookieNonce) return null;
  const key = stateKey(incomingState);
  // Reading and deleting in one transaction lets only one of two parallel callbacks through.
  const entry = await getServerStore().transact([key], ([doc]) => ({
    result: doc,
    writes: { [key]: null },
  }));
  if (!entry || typeof entry['uid'] !== 'string') return null;

  const expectedBuf = Buffer.from(String(entry['nonceHash']), 'utf8');
  const actualBuf = Buffer.from(sha256Hex(cookieNonce), 'utf8');
  const matches =
    expectedBuf.length === actualBuf.length && crypto.timingSafeEqual(expectedBuf, actualBuf);
  return matches ? entry['uid'] : null;
}

/** Stores the encrypted GitHub token for the account and returns the signed cookie value. */
export async function saveGitHubSession(
  uid: string,
  accessToken: string,
  user: GitHubSessionUser,
): Promise<string> {
  const sessionId = crypto.randomBytes(32).toString('hex');
  const key = sessionKey(sessionId);
  await getServerStore().set(key, {
    uid,
    token: encryptSecret(accessToken, getSessionSigningSecret(), `${uid}|${key}`),
    login: user.login,
    name: user.name ?? null,
    avatarUrl: user.avatarUrl ?? null,
    expiresAt: Date.now() + SESSION_TTL_MS,
  });
  return signSessionCookieValue(sessionId);
}

/** `foreign` means that the cookie in this browser belongs to another VORKEI account. */
export async function getGitHubSession(
  cookieValue: string | undefined,
  uid: string,
): Promise<GitHubSession | 'none' | 'foreign'> {
  const sessionId = verifySessionCookieValue(cookieValue);
  if (!sessionId) return 'none';
  const key = sessionKey(sessionId);
  const entry = await getServerStore().get(key);
  if (!entry) return 'none';
  if (entry['uid'] !== uid) return 'foreign';
  const accessToken = decryptSecret(String(entry['token']), getSessionSigningSecret(), `${uid}|${key}`);
  if (!accessToken) return 'none';
  return {
    accessToken,
    user: {
      login: String(entry['login']),
      name: typeof entry['name'] === 'string' ? entry['name'] : null,
      ...(typeof entry['avatarUrl'] === 'string' ? { avatarUrl: entry['avatarUrl'] } : {}),
    },
  };
}

export async function deleteGitHubSession(cookieValue: string | undefined): Promise<void> {
  const sessionId = verifySessionCookieValue(cookieValue);
  if (sessionId) await getServerStore().set(sessionKey(sessionId), null);
}

export function renderOAuthCallbackHtml(
  success: boolean,
  errorMessage?: string,
): string {
  const payload = success
    ? { type: 'OAUTH_AUTH_SUCCESS' }
    : { type: 'OAUTH_AUTH_ERROR', error: errorMessage || 'Overenie cez GitHub zlyhalo.' };
  const safeJson = JSON.stringify(payload).replace(/</g, '\\u003c');
  const statusText = success
    ? 'GitHub účet bol úspešne pripojený. Toto okno sa automaticky zatvorí.'
    : 'Pripojenie ku GitHubu zlyhalo. Toto okno môžeš zatvoriť a skúsiť to znova.';

  return `<!doctype html>
<html lang="sk">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>VORKEI · GitHub OAuth</title>
    <style>
      body { font-family: system-ui, -apple-system, sans-serif; background: #070708; color: #f5f5f7; display: flex; min-height: 100dvh; margin: 0; align-items: center; justify-content: center; padding: 24px; text-align: center; }
      p { max-width: 360px; line-height: 1.5; color: #8e8e93; font-size: 14px; }
    </style>
  </head>
  <body>
    <script>
      (function () {
        var msg = ${safeJson};
        if (window.opener) {
          window.opener.postMessage(msg, window.location.origin);
          window.close();
        } else {
          window.location.href = '/';
        }
      })();
    </script>
    <p>${statusText}</p>
  </body>
</html>`;
}

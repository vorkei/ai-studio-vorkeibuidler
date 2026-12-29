import crypto from 'node:crypto';

const STATE_TTL_MS = 10 * 60 * 1000; // 10 minutes
const MAX_PENDING_STATES = 1000;
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
const MAX_SESSIONS = 5000;

export interface GitHubSessionUser {
  login: string;
  name?: string | null;
  avatarUrl?: string;
}

interface PendingStateEntry {
  nonceHash: string;
  expiresAt: number;
}

export interface GitHubSessionEntry {
  accessToken: string;
  user: GitHubSessionUser;
  expiresAt: number;
}

const globalStore = globalThis as typeof globalThis & {
  __vorkeiOAuthPendingStates?: Map<string, PendingStateEntry>;
  __vorkeiOAuthSessions?: Map<string, GitHubSessionEntry>;
  __vorkeiEphemeralSessionSecret?: string;
  __vorkeiSessionSecretWarned?: boolean;
};

const pendingStates = (globalStore.__vorkeiOAuthPendingStates ??= new Map());
const sessions = (globalStore.__vorkeiOAuthSessions ??= new Map());

export const STATE_COOKIE_NAME = 'oauth_state_nonce';
export const SESSION_COOKIE_NAME = 'oauth_session';

function getSessionSigningSecret(): string {
  const configured = process.env['SESSION_SECRET']?.trim();
  if (configured) return configured;
  if (process.env['NODE_ENV'] === 'production' && !globalStore.__vorkeiSessionSecretWarned) {
    globalStore.__vorkeiSessionSecretWarned = true;
    console.warn(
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

export function createOAuthState(): { state: string; nonce: string } {
  const now = Date.now();
  for (const [key, entry] of pendingStates.entries()) {
    if (entry.expiresAt <= now) pendingStates.delete(key);
  }
  while (pendingStates.size >= MAX_PENDING_STATES) {
    const oldestKey = pendingStates.keys().next().value;
    if (!oldestKey) break;
    pendingStates.delete(oldestKey);
  }
  const state = crypto.randomBytes(32).toString('hex');
  const nonce = crypto.randomBytes(32).toString('hex');
  pendingStates.set(state, {
    nonceHash: sha256Hex(nonce),
    expiresAt: now + STATE_TTL_MS,
  });
  return { state, nonce };
}

export function consumeOAuthState(
  incomingState: string | undefined,
  cookieNonce: string | undefined,
): boolean {
  if (!incomingState || !cookieNonce) return false;
  const entry = pendingStates.get(incomingState);
  if (!entry) return false;
  pendingStates.delete(incomingState); // Single-use
  if (entry.expiresAt <= Date.now()) return false;

  const expectedBuf = Buffer.from(entry.nonceHash, 'utf8');
  const actualBuf = Buffer.from(sha256Hex(cookieNonce), 'utf8');
  return (
    expectedBuf.length === actualBuf.length &&
    crypto.timingSafeEqual(expectedBuf, actualBuf)
  );
}

export function saveGitHubSession(
  sessionId: string,
  accessToken: string,
  user: GitHubSessionUser,
): void {
  const now = Date.now();
  for (const [key, entry] of sessions.entries()) {
    if (entry.expiresAt <= now) sessions.delete(key);
  }
  while (sessions.size >= MAX_SESSIONS) {
    const oldestKey = sessions.keys().next().value;
    if (!oldestKey) break;
    sessions.delete(oldestKey);
  }
  sessions.set(sessionId, {
    accessToken,
    user,
    expiresAt: now + SESSION_TTL_MS,
  });
}

export function getGitHubSession(cookieValue: string | undefined): GitHubSessionEntry | null {
  const sessionId = verifySessionCookieValue(cookieValue);
  if (!sessionId) return null;
  const entry = sessions.get(sessionId);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    sessions.delete(sessionId);
    return null;
  }
  return entry;
}

export function deleteGitHubSession(cookieValue: string | undefined): void {
  const sessionId = verifySessionCookieValue(cookieValue);
  if (sessionId) {
    sessions.delete(sessionId);
  }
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

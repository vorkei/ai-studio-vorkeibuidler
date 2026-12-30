import type { Express, Request, Response } from 'express';
import {
  GitHubPushRequestSchema,
  type GitHubPushResult,
  type GitHubRepo,
  type GitHubStatus,
} from '../shared/contracts/schemas.ts';
import { logError, makeError, readJsonBody, requireUser } from './http.ts';
import {
  SESSION_COOKIE_NAME,
  STATE_COOKIE_NAME,
  consumeOAuthState,
  createOAuthState,
  deleteGitHubSession,
  getGitHubSession,
  getRedirectUri,
  isAllowedRequestOrigin,
  isGitHubOAuthConfigured,
  renderOAuthCallbackHtml,
  saveGitHubSession,
  type GitHubSession,
} from './oauthHelpers.ts';

const GITHUB_AUTHORIZE_URL = 'https://github.com/login/oauth/authorize';
const GITHUB_TOKEN_URL = 'https://github.com/login/oauth/access_token';
const GITHUB_API_BASE = 'https://api.github.com';
const GITHUB_SCOPE = 'repo read:user';
/** The whole exported project in one request. */
const MAX_PUSH_BODY_BYTES = 12 * 1024 * 1024;

const BASE_COOKIE_OPTIONS = {
  httpOnly: true,
  secure: true,
  sameSite: 'none' as const,
  partitioned: true,
  path: '/',
};

const STATE_COOKIE_BASE = {
  httpOnly: true,
  secure: true,
  sameSite: 'none' as const,
  partitioned: true,
  path: '/auth/callback',
};

function encodeBranchRef(branch: string): string {
  return branch.split('/').map(encodeURIComponent).join('/');
}

async function githubRequest<T>(
  token: string,
  apiPath: string,
  init?: RequestInit,
): Promise<{ ok: boolean; status: number; data: T | null; errorText: string }> {
  const response = await fetch(`${GITHUB_API_BASE}${apiPath}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'VORKEI-App',
      ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
      ...init?.headers,
    },
  });

  if (response.status === 204) {
    return { ok: true, status: 204, data: null, errorText: '' };
  }

  const rawText = await response.text();
  let parsed: T | null = null;
  if (rawText) {
    try {
      parsed = JSON.parse(rawText) as T;
    } catch {
      parsed = null;
    }
  }

  if (!response.ok) {
    const apiMsg =
      parsed && typeof parsed === 'object' && 'message' in parsed && typeof (parsed as { message?: unknown }).message === 'string'
        ? (parsed as { message: string }).message
        : rawText.slice(0, 200);
    return { ok: false, status: response.status, data: parsed, errorText: apiMsg };
  }

  return { ok: true, status: response.status, data: parsed, errorText: '' };
}

/** Cancels the token at GitHub, so that a copy of it is useless. The local record is deleted either way. */
async function revokeGitHubToken(accessToken: string): Promise<void> {
  const clientId = process.env['GITHUB_CLIENT_ID']?.trim() ?? '';
  const clientSecret = process.env['GITHUB_CLIENT_SECRET']?.trim() ?? '';
  try {
    const response = await fetch(`${GITHUB_API_BASE}/applications/${encodeURIComponent(clientId)}/token`, {
      method: 'DELETE',
      headers: {
        Authorization: `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString('base64')}`,
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
        'User-Agent': 'VORKEI-App',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ access_token: accessToken }),
      signal: AbortSignal.timeout(5_000),
    });
    if (!response.ok && response.status !== 404) {
      console.warn(`[github] Token sa nepodarilo zrušiť na GitHube (stav ${response.status}).`);
    }
  } catch (err) {
    logError('[github] Token sa nepodarilo zrušiť na GitHube', err);
  }
}

const sessionCookie = (req: Request) => req.cookies?.[SESSION_COOKIE_NAME] as string | undefined;

const storageError = () =>
  makeError('INTERNAL_ERROR', 'Pripojenie ku GitHubu sa teraz nedá overiť. Skús to o chvíľu znova.', true);

type SignedInHandler = (req: Request, res: Response, uid: string) => Promise<void>;

/** Every GitHub route works only for a signed-in account; state-changing ones also check the origin. */
const signedIn = (handler: SignedInHandler) => async (req: Request, res: Response) => {
  if (req.method !== 'GET' && !isAllowedRequestOrigin(req.headers.origin)) {
    res.status(403).json(makeError('UNAUTHORIZED', 'Neplatný pôvod požiadavky (Origin).', false));
    return;
  }
  const uid = await requireUser(req, res, 'Najprv sa prihlás do VORKEI.');
  if (!uid) return;
  try {
    await handler(req, res, uid);
  } catch (err) {
    logError(`[${req.path}]`, err);
    if (!res.headersSent) res.status(503).json(storageError());
  }
};

/** Answers the request itself and returns null when this account has no GitHub connection here. */
async function requireGitHub(req: Request, res: Response, uid: string): Promise<GitHubSession | null> {
  const session = await getGitHubSession(sessionCookie(req), uid);
  if (session === 'foreign') {
    res.status(403).json(
      makeError('UNAUTHORIZED', 'Tento GitHub účet pripojil iný používateľ. Pripoj svoj vlastný.', false),
    );
    return null;
  }
  if (session === 'none') {
    res.status(401).json(makeError('UNAUTHORIZED', 'Najprv pripoj svoj GitHub účet.', false));
    return null;
  }
  return session;
}

export function registerGitHubRoutes(app: Express): void {
  // 1. OAuth configuration & session status (never leaks tokens or secrets)
  app.get('/api/github/status', signedIn(async (req, res, uid) => {
    const configured = isGitHubOAuthConfigured();
    const session = await getGitHubSession(sessionCookie(req), uid);
    const connected = configured && typeof session === 'object';
    const status: GitHubStatus = {
      configured,
      connected,
      callbackUrl: getRedirectUri('/auth/callback'),
      ...(connected ? { user: session.user } : {}),
    };
    res.json(status);
  }));

  // 2. Mint single-use CSRF state + browser-bound nonce cookie and return GitHub authorize URL
  const handleAuthUrl = signedIn(async (_req, res, uid) => {
    const clientId = process.env['GITHUB_CLIENT_ID']?.trim();
    if (!isGitHubOAuthConfigured() || !clientId) {
      res.status(500).json(
        makeError(
          'INTERNAL_ERROR',
          'GitHub OAuth nie je nastavený. Doplň GITHUB_CLIENT_ID a GITHUB_CLIENT_SECRET v Settings > Secrets.',
          false,
        ),
      );
      return;
    }

    const { state, nonce } = await createOAuthState(uid);
    res.cookie(STATE_COOKIE_NAME, nonce, {
      ...STATE_COOKIE_BASE,
      maxAge: 10 * 60 * 1000,
    });

    const params = new URLSearchParams({
      client_id: clientId,
      redirect_uri: getRedirectUri('/auth/callback'),
      scope: GITHUB_SCOPE,
      state,
    });
    res.json({ url: `${GITHUB_AUTHORIZE_URL}?${params.toString()}` });
  });
  app.get('/api/github/url', handleAuthUrl);
  app.get('/api/auth/url', handleAuthUrl);

  // 3. OAuth callback handler — registered both with and without trailing slash
  app.get(['/auth/callback', '/auth/callback/'], async (req: Request, res: Response) => {
    const error = typeof req.query['error'] === 'string' ? req.query['error'] : undefined;
    const code = typeof req.query['code'] === 'string' ? req.query['code'] : undefined;
    const state = typeof req.query['state'] === 'string' ? req.query['state'] : undefined;
    const stateNonce = req.cookies?.[STATE_COOKIE_NAME] as string | undefined;

    res.clearCookie(STATE_COOKIE_NAME, STATE_COOKIE_BASE);

    let uid: string | null = null;
    try {
      uid = error || !code ? null : await consumeOAuthState(state, stateNonce);
    } catch (err) {
      logError('[auth/callback]', err);
      res.status(500).type('html').send(renderOAuthCallbackHtml(false, storageError().message));
      return;
    }
    if (!uid || !code) {
      res
        .status(400)
        .type('html')
        .send(
          renderOAuthCallbackHtml(
            false,
            error === 'access_denied'
              ? 'Prístup ku GitHubu bol zrušený.'
              : 'Neplatný alebo expirovaný OAuth stav. Skús sa pripojiť znova.',
          ),
        );
      return;
    }

    try {
      const tokenResp = await fetch(GITHUB_TOKEN_URL, {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/x-www-form-urlencoded',
          'User-Agent': 'VORKEI-App',
        },
        body: new URLSearchParams({
          client_id: process.env['GITHUB_CLIENT_ID']?.trim() || '',
          client_secret: process.env['GITHUB_CLIENT_SECRET']?.trim() || '',
          code,
          redirect_uri: getRedirectUri('/auth/callback'),
        }),
      });

      const tokenText = await tokenResp.text();
      let tokenData: { access_token?: string; error?: string; error_description?: string } = {};
      try {
        tokenData = JSON.parse(tokenText) as typeof tokenData;
      } catch {
        throw new Error('GitHub vrátil nečitateľnú odpoveď pri výmene tokenu.');
      }

      if (!tokenResp.ok || !tokenData.access_token) {
        throw new Error(tokenData.error_description || tokenData.error || 'Výmena tokenu zlyhala.');
      }

      const userResp = await githubRequest<{
        login: string;
        name?: string | null;
        avatar_url?: string;
      }>(tokenData.access_token, '/user');

      if (!userResp.ok || !userResp.data?.login) {
        throw new Error('Nepodarilo sa načítať profil prihláseného GitHub účtu.');
      }

      const cookieValue = await saveGitHubSession(uid, tokenData.access_token, {
        login: userResp.data.login,
        name: userResp.data.name ?? null,
        avatarUrl: userResp.data.avatar_url,
      });

      res.cookie(SESSION_COOKIE_NAME, cookieValue, {
        ...BASE_COOKIE_OPTIONS,
        maxAge: 7 * 24 * 60 * 60 * 1000,
      });
      res.type('html').send(renderOAuthCallbackHtml(true));
    } catch (err) {
      logError('[auth/callback]', err);
      // Avoid 502/503/504 because the reverse proxy intercepts them with warmup.html.
      res
        .status(500)
        .type('html')
        .send(
          renderOAuthCallbackHtml(
            false,
            'Nepodarilo sa dokončiť pripojenie ku GitHubu. Skús to znova.',
          ),
        );
    }
  });

  // 4. List repositories accessible to the connected GitHub account
  app.get('/api/github/repos', signedIn(async (req, res, uid) => {
    const session = await requireGitHub(req, res, uid);
    if (!session) return;

    try {
      const reposResp = await githubRequest<
        Array<{
          id: number;
          name: string;
          full_name: string;
          owner: { login: string };
          default_branch: string;
          private: boolean;
          html_url: string;
          updated_at: string;
        }>
      >(session.accessToken, '/user/repos?sort=updated&per_page=50&affiliation=owner,collaborator');

      if (!reposResp.ok || !Array.isArray(reposResp.data)) {
        if (reposResp.status === 401) {
          await deleteGitHubSession(sessionCookie(req));
          res.clearCookie(SESSION_COOKIE_NAME, BASE_COOKIE_OPTIONS);
          res.status(401).json(
            makeError('UNAUTHORIZED', 'GitHub session vypršala. Pripoj účet znova.', false),
          );
          return;
        }
        res.status(500).json(
          makeError('INTERNAL_ERROR', 'Nepodarilo sa načítať zoznam GitHub repozitárov.', true),
        );
        return;
      }

      const repos: GitHubRepo[] = reposResp.data.map(repo => ({
        id: repo.id,
        name: repo.name,
        fullName: repo.full_name,
        owner: repo.owner.login,
        defaultBranch: repo.default_branch || 'main',
        isPrivate: Boolean(repo.private),
        htmlUrl: repo.html_url,
        updatedAt: repo.updated_at,
      }));
      res.json({ ok: true, data: repos });
    } catch (err) {
      logError('[api/github/repos]', err);
      res.status(500).json(
        makeError('INTERNAL_ERROR', 'Chyba spojenia s GitHub API.', true),
      );
    }
  }));

  // 5. Disconnect & clear HttpOnly session cookie (strict Origin CSRF validation)
  app.post('/api/github/disconnect', signedIn(async (req, res, uid) => {
    const session = await getGitHubSession(sessionCookie(req), uid);
    if (session === 'foreign') {
      await requireGitHub(req, res, uid);
      return;
    }
    await deleteGitHubSession(sessionCookie(req));
    res.clearCookie(SESSION_COOKIE_NAME, BASE_COOKIE_OPTIONS);
    if (session !== 'none') await revokeGitHubToken(session.accessToken);
    res.json({ ok: true });
  }));

  // 6. Create optional new repository and commit all cleaned VFS files in a single Git commit
  app.post('/api/github/push', signedIn(async (req, res, uid) => {
    const session = await requireGitHub(req, res, uid);
    if (!session) return;
    if (!(await readJsonBody(req, res, MAX_PUSH_BODY_BYTES))) return;

    const parsed = GitHubPushRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      const fieldErrors: Record<string, string> = {};
      for (const issue of parsed.error.issues) {
        const key = issue.path.length > 0 ? issue.path.map(String).join('.') : 'root';
        if (!fieldErrors[key]) fieldErrors[key] = issue.message;
      }
      res.status(400).json(
        makeError(
          'VALIDATION_ERROR',
          parsed.error.issues[0]?.message || 'Neplatné údaje pre nahratie na GitHub.',
          false,
          fieldErrors,
        ),
      );
      return;
    }

    const payload = parsed.data;
    const token = session.accessToken;
    let owner = payload.mode === 'existing' ? payload.owner! : session.user.login;
    const repoName = payload.repo;
    let repoUrl = `https://github.com/${encodeURIComponent(owner)}/${encodeURIComponent(repoName)}`;
    let defaultBranch = payload.branch;
    let createdRepo = false;

    try {
      if (payload.mode === 'new') {
        const createResp = await githubRequest<{
          name: string;
          full_name: string;
          owner: { login: string };
          html_url: string;
          default_branch?: string;
        }>(token, '/user/repos', {
          method: 'POST',
          body: JSON.stringify({
            name: repoName,
            private: payload.isPrivate,
            description: payload.description || 'Projekt exportovaný z VORKEI',
            auto_init: false,
          }),
        });

        if (!createResp.ok || !createResp.data) {
          if (createResp.status === 422) {
            res.status(409).json(
              makeError(
                'VALIDATION_ERROR',
                `Repozitár „${repoName}“ už v tomto účte existuje. Vyber iný názov alebo prepni na existujúci repozitár.`,
                false,
              ),
            );
            return;
          }
          res.status(createResp.status === 401 ? 401 : 500).json(
            makeError(
              createResp.status === 401 ? 'UNAUTHORIZED' : 'INTERNAL_ERROR',
              'Nepodarilo sa vytvoriť nový GitHub repozitár.',
              createResp.status !== 401,
            ),
          );
          return;
        }
        owner = createResp.data.owner.login;
        repoUrl = createResp.data.html_url;
        defaultBranch = createResp.data.default_branch || payload.branch;
        createdRepo = true;
      } else {
        const infoResp = await githubRequest<{
          html_url: string;
          default_branch: string;
        }>(token, `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repoName)}`);

        if (!infoResp.ok || !infoResp.data) {
          res.status(infoResp.status === 404 ? 404 : 500).json(
            makeError(
              infoResp.status === 404 ? 'VALIDATION_ERROR' : 'INTERNAL_ERROR',
              infoResp.status === 404
                ? `Repozitár ${owner}/${repoName} sa nenašiel alebo k nemu nemáš prístup.`
                : 'Nepodarilo sa overiť cieľový GitHub repozitár.',
              infoResp.status !== 404,
            ),
          );
          return;
        }
        repoUrl = infoResp.data.html_url;
        defaultBranch = infoResp.data.default_branch || 'main';
      }

      const repoPrefix = `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repoName)}`;
      const encodedBranch = encodeBranchRef(payload.branch);

      let branchExists = false;
      let parentCommitSha: string | null = null;
      let baseTreeSha: string | null = null;

      const refResp = await githubRequest<{ object: { sha: string } }>(
        token,
        `${repoPrefix}/git/ref/heads/${encodedBranch}`,
      );

      if (refResp.ok && refResp.data?.object?.sha) {
        branchExists = true;
        parentCommitSha = refResp.data.object.sha;
      } else if (refResp.status === 404) {
        // Check whether default branch exists so we can branch off it cleanly.
        const defaultRefResp = await githubRequest<{ object: { sha: string } }>(
          token,
          `${repoPrefix}/git/ref/heads/${encodeBranchRef(defaultBranch)}`,
        );
        if (defaultRefResp.ok && defaultRefResp.data?.object?.sha) {
          parentCommitSha = defaultRefResp.data.object.sha;
        }
      }

      // Brand-new or completely empty repo: seed via Contents API so Git Data API has a valid HEAD.
      if (!parentCommitSha) {
        const seedFile =
          payload.files.find(f => f.path.toLowerCase() === 'readme.md') ?? payload.files[0];
        const seedResp = await githubRequest<{ commit: { sha: string } }>(
          token,
          `${repoPrefix}/contents/${seedFile.path.split('/').map(encodeURIComponent).join('/')}`,
          {
            method: 'PUT',
            body: JSON.stringify({
              message: payload.commitMessage,
              content: Buffer.from(seedFile.content, 'utf8').toString('base64'),
              branch: payload.branch,
            }),
          },
        );
        if (!seedResp.ok || !seedResp.data?.commit?.sha) {
          res.status(500).json(
            makeError(
              'INTERNAL_ERROR',
              'Nepodarilo sa inicializovať prázdny GitHub repozitár.',
              true,
            ),
          );
          return;
        }
        parentCommitSha = seedResp.data.commit.sha;
        branchExists = true;
      }

      const baseCommitResp = await githubRequest<{ tree: { sha: string } }>(
        token,
        `${repoPrefix}/git/commits/${encodeURIComponent(parentCommitSha)}`,
      );
      if (baseCommitResp.ok && baseCommitResp.data?.tree?.sha) {
        baseTreeSha = baseCommitResp.data.tree.sha;
      }

      // Upload every cleaned VFS file as a UTF-8 blob.
      const treeEntries: Array<{
        path: string;
        mode: '100644';
        type: 'blob';
        sha: string;
      }> = [];

      for (const file of payload.files) {
        const blobResp = await githubRequest<{ sha: string }>(token, `${repoPrefix}/git/blobs`, {
          method: 'POST',
          body: JSON.stringify({
            content: Buffer.from(file.content, 'utf8').toString('base64'),
            encoding: 'base64',
          }),
        });
        if (!blobResp.ok || !blobResp.data?.sha) {
          res.status(500).json(
            makeError(
              'INTERNAL_ERROR',
              `Nepodarilo sa nahrať súbor „${file.path}“ na GitHub.`,
              true,
            ),
          );
          return;
        }
        treeEntries.push({
          path: file.path,
          mode: '100644',
          type: 'blob',
          sha: blobResp.data.sha,
        });
      }

      const treeResp = await githubRequest<{ sha: string }>(token, `${repoPrefix}/git/trees`, {
        method: 'POST',
        body: JSON.stringify({
          ...(baseTreeSha ? { base_tree: baseTreeSha } : {}),
          tree: treeEntries,
        }),
      });
      if (!treeResp.ok || !treeResp.data?.sha) {
        res.status(500).json(
          makeError('INTERNAL_ERROR', 'Nepodarilo sa vytvoriť Git strom na GitHube.', true),
        );
        return;
      }

      const commitResp = await githubRequest<{ sha: string; html_url: string }>(
        token,
        `${repoPrefix}/git/commits`,
        {
          method: 'POST',
          body: JSON.stringify({
            message: payload.commitMessage,
            tree: treeResp.data.sha,
            parents: [parentCommitSha],
          }),
        },
      );
      if (!commitResp.ok || !commitResp.data?.sha) {
        res.status(500).json(
          makeError('INTERNAL_ERROR', 'Nepodarilo sa vytvoriť commit na GitHube.', true),
        );
        return;
      }

      const refUpdateResp = branchExists
        ? await githubRequest(token, `${repoPrefix}/git/refs/heads/${encodedBranch}`, {
            method: 'PATCH',
            body: JSON.stringify({
              sha: commitResp.data.sha,
              force: false,
            }),
          })
        : await githubRequest(token, `${repoPrefix}/git/refs`, {
            method: 'POST',
            body: JSON.stringify({
              ref: `refs/heads/${payload.branch}`,
              sha: commitResp.data.sha,
            }),
          });

      if (!refUpdateResp.ok) {
        res.status(500).json(
          makeError(
            'INTERNAL_ERROR',
            `Commit bol vytvorený, ale vetvu „${payload.branch}“ sa nepodarilo aktualizovať.`,
            true,
          ),
        );
        return;
      }

      const result: GitHubPushResult = {
        repoFullName: `${owner}/${repoName}`,
        repoUrl,
        branch: payload.branch,
        commitSha: commitResp.data.sha,
        commitUrl: commitResp.data.html_url || `${repoUrl}/commit/${commitResp.data.sha}`,
        createdRepo,
        fileCount: payload.files.length,
      };
      res.json({ ok: true, data: result });
    } catch (err) {
      logError('[api/github/push]', err);
      res.status(500).json(
        makeError('INTERNAL_ERROR', 'Nahrávanie projektu na GitHub zlyhalo.', true),
      );
    }
  }));
}

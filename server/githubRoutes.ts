import type { Express, Request, Response } from 'express';
import {
  GitHubPushRequestSchema,
  type GitHubPreview,
  type GitHubPushRequest,
  type GitHubPushResult,
  type GitHubRepo,
  type GitHubStatus,
} from '../shared/contracts/schemas.ts';
import { encodeBranchRef, GITHUB_API_BASE, GitHubAccessLost, githubRequest } from './githubApi.ts';
import { exportChanges, ExportRefused, planExport, readRepo } from './githubExport.ts';
import { makeError, readJsonBody, requireUser } from './http.ts';
import { log, logError } from './log.ts';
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
      log('WARNING', '[github] Token sa nepodarilo zrušiť na GitHube', { status: response.status });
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
    if (err instanceof GitHubAccessLost && !res.headersSent) {
      // Trying again would never help, so the useless token goes and the person can connect again.
      await deleteGitHubSession(sessionCookie(req)).catch(error => logError(`[${req.path}]`, error));
      res.clearCookie(SESSION_COOKIE_NAME, BASE_COOKIE_OPTIONS);
      res.status(401).json(makeError('UNAUTHORIZED', 'GitHub už tento prístup neprijíma. Pripoj účet znova.', false));
      return;
    }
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

/** Answers the request itself and returns null when GitHub is not connected or the export is not valid. */
async function readExport(
  req: Request,
  res: Response,
  uid: string,
): Promise<{ session: GitHubSession; payload: GitHubPushRequest } | null> {
  const session = await requireGitHub(req, res, uid);
  if (!session) return null;
  if (!(await readJsonBody(req, res, MAX_PUSH_BODY_BYTES))) return null;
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
    return null;
  }
  return { session, payload: parsed.data };
}

function answerExportError(res: Response, route: string, err: unknown): void {
  if (err instanceof GitHubAccessLost) throw err;
  if (err instanceof ExportRefused) {
    res.status(err.status).json(makeError('VALIDATION_ERROR', err.message, false));
    return;
  }
  logError(route, err);
  res.status(500).json(makeError('INTERNAL_ERROR', 'Spojenie s GitHubom zlyhalo. Skús to znova.', true));
}

const repoApi = (owner: string, repo: string) => `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;

async function readTarget(token: string, owner: string, repo: string): Promise<{ url: string; defaultBranch: string }> {
  const info = await githubRequest<{ html_url: string; default_branch: string }>(token, repoApi(owner, repo));
  if (info.status === 404) {
    throw new ExportRefused(404, `Repozitár ${owner}/${repo} sa nenašiel alebo k nemu nemáš prístup.`);
  }
  if (!info.ok || !info.data) throw new Error(`GitHub read failed (${info.status})`);
  return { url: info.data.html_url, defaultBranch: info.data.default_branch || 'main' };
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
      if (err instanceof GitHubAccessLost) throw err;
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

  // 6. What an export would change in an existing repository
  app.post('/api/github/preview', signedIn(async (req, res, uid) => {
    const asked = await readExport(req, res, uid);
    if (!asked) return;
    const { session, payload } = asked;
    try {
      const owner = payload.owner ?? session.user.login;
      const { defaultBranch } = await readTarget(session.accessToken, owner, payload.repo);
      const repo = await readRepo(session.accessToken, repoApi(owner, payload.repo), payload.branch, defaultBranch);
      const data: GitHubPreview = planExport(repo, payload.files);
      res.json({ ok: true, data });
    } catch (err) {
      answerExportError(res, '[api/github/preview]', err);
    }
  }));

  // 7. Create optional new repository and commit all cleaned VFS files in a single Git commit
  app.post('/api/github/push', signedIn(async (req, res, uid) => {
    const asked = await readExport(req, res, uid);
    if (!asked) return;
    const { session, payload } = asked;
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
          res.status(500).json(makeError('INTERNAL_ERROR', 'Nepodarilo sa vytvoriť nový GitHub repozitár.', true));
          return;
        }
        owner = createResp.data.owner.login;
        repoUrl = createResp.data.html_url;
        defaultBranch = createResp.data.default_branch || payload.branch;
        createdRepo = true;
      } else {
        const target = await readTarget(token, owner, repoName);
        repoUrl = target.url;
        defaultBranch = target.defaultBranch;
      }

      const repoPrefix = repoApi(owner, repoName);
      const encodedBranch = encodeBranchRef(payload.branch);

      let target = await readRepo(token, repoPrefix, payload.branch, defaultBranch);
      if (payload.mode === 'existing' && payload.expectedHead !== target.head) {
        throw new ExportRefused(
          409,
          payload.expectedHead === undefined
            ? 'Pred nahratím do existujúceho repozitára si treba pozrieť prehľad zmien. Obnov appku a skús to znova.'
            : 'Repozitár sa medzitým zmenil. Pozri si nový prehľad zmien.',
        );
      }
      planExport(target, payload.files);

      // Brand-new or completely empty repo: seed via Contents API so Git Data API has a valid HEAD.
      let seeded: string | undefined;
      if (!target.head) {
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
        seeded = seedFile.path;
        target = await readRepo(token, repoPrefix, payload.branch, defaultBranch);
      }

      const changes = exportChanges(target, payload.files, payload.deletions ?? [], seeded);
      if (changes.length === 0) {
        throw new ExportRefused(409, 'V repozitári je už presne táto verzia, niet čo nahrať.');
      }

      // Every changed file is uploaded as its own blob.
      const treeEntries: Array<{ path: string; mode: string; type: 'blob'; sha: string | null }> = [];
      for (const change of changes) {
        if ('sha' in change) {
          treeEntries.push(change);
          continue;
        }
        const { content, ...entry } = change;
        const blobResp = await githubRequest<{ sha: string }>(token, `${repoPrefix}/git/blobs`, {
          method: 'POST',
          body: JSON.stringify({ content: Buffer.from(content, 'utf8').toString('base64'), encoding: 'base64' }),
        });
        if (!blobResp.ok || !blobResp.data?.sha) {
          res.status(500).json(
            makeError('INTERNAL_ERROR', `Nepodarilo sa nahrať súbor „${entry.path}“ na GitHub.`, true),
          );
          return;
        }
        treeEntries.push({ ...entry, sha: blobResp.data.sha });
      }

      const treeResp = await githubRequest<{ sha: string }>(token, `${repoPrefix}/git/trees`, {
        method: 'POST',
        body: JSON.stringify({
          ...(target.tree ? { base_tree: target.tree } : {}),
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
            parents: target.head ? [target.head] : [],
          }),
        },
      );
      if (!commitResp.ok || !commitResp.data?.sha) {
        res.status(500).json(
          makeError('INTERNAL_ERROR', 'Nepodarilo sa vytvoriť commit na GitHube.', true),
        );
        return;
      }

      const refUpdateResp = target.branchExists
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
      answerExportError(res, '[api/github/push]', err);
    }
  }));
}

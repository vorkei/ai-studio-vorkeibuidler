export const GITHUB_API_BASE = 'https://api.github.com';

export function encodeBranchRef(branch: string): string {
  return branch.split('/').map(encodeURIComponent).join('/');
}

/** GitHub no longer accepts the token: the person took the access away or it expired. */
export class GitHubAccessLost extends Error {}

export async function githubRequest<T>(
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

  if (response.status === 401) throw new GitHubAccessLost('GitHub token refused');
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

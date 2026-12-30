import { createHash } from 'node:crypto';
import {
  GITHUB_MANIFEST_PATH,
  GitHubPathSchema,
  MAX_GITHUB_DELETIONS,
  type GitHubFileContract,
  type GitHubPreview,
} from '../shared/contracts/schemas.ts';
import { encodeBranchRef, githubRequest } from './githubApi.ts';

/**
 * What an export does to a repository. VORKEI notes the files it created in `.vorkei-manifest.json`
 * and offers to delete only those, and only while nobody else has edited them.
 */

const MAX_MANIFEST_BYTES = 1_000_000;

/** The export stopped before it changed anything; the message is for the person. */
export class ExportRefused extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

interface RepoEntry {
  path: string;
  mode: string;
  type: 'blob' | 'tree' | 'commit';
  sha: string;
}

export interface RepoState {
  /** Null in an empty repository. */
  head: string | null;
  branchExists: boolean;
  tree: string | null;
  entries: Map<string, RepoEntry>;
  /** Files created by VORKEI, with the content it gave them. */
  own: Map<string, string>;
}

export type TreeChange = { path: string; mode: string; type: 'blob' } & (
  | { sha: string | null }
  | { content: string }
);

/** The name git gives to a content, so that nothing has to be downloaded to compare it. */
function blobSha(content: string): string {
  const bytes = Buffer.from(content, 'utf8');
  return createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex');
}

/** The file is in the repository, so anybody could have edited it. */
function parseManifest(text: string): Map<string, string> {
  const own = new Map<string, string>();
  try {
    const { files } = JSON.parse(text) as { files?: unknown };
    if (typeof files !== 'object' || files === null || Array.isArray(files)) return own;
    for (const [path, sha] of Object.entries(files)) {
      if (GitHubPathSchema.safeParse(path).success && typeof sha === 'string') own.set(path, sha);
    }
  } catch {
    /* A damaged list only means that nothing is offered for deletion. */
  }
  return own;
}

async function read<T>(token: string, path: string): Promise<T> {
  const response = await githubRequest<T>(token, path);
  if (!response.ok || !response.data) throw new Error(`GitHub read failed (${response.status})`);
  return response.data;
}

/** The last commit of a branch, or null when the branch or the whole repository does not exist yet. */
async function readHead(token: string, repo: string, branch: string): Promise<string | null> {
  const response = await githubRequest<{ object: { sha: string } }>(
    token,
    `${repo}/git/ref/heads/${encodeBranchRef(branch)}`,
  );
  if (response.ok && response.data?.object?.sha) return response.data.object.sha;
  // GitHub answers 409 for an empty repository. Any other failure must not look like one.
  if (response.status === 404 || response.status === 409) return null;
  throw new Error(`GitHub read failed (${response.status})`);
}

export async function readRepo(
  token: string,
  repo: string,
  branch: string,
  defaultBranch: string,
): Promise<RepoState> {
  const branchHead = await readHead(token, repo, branch);
  const head = branchHead ?? (await readHead(token, repo, defaultBranch));
  const state: RepoState = {
    head,
    branchExists: branchHead !== null,
    tree: null,
    entries: new Map(),
    own: new Map(),
  };
  if (!head) return state;

  const commit = await read<{ tree: { sha: string } }>(token, `${repo}/git/commits/${encodeURIComponent(head)}`);
  state.tree = commit.tree.sha;
  const listing = await read<{ truncated?: boolean; tree: RepoEntry[] }>(
    token,
    `${repo}/git/trees/${encodeURIComponent(state.tree)}?recursive=1`,
  );
  if (listing.truncated) {
    throw new ExportRefused(409, 'Repozitár má priveľa súborov, zmeny sa v ňom nedajú bezpečne porovnať. Vyber iný.');
  }
  for (const entry of listing.tree) state.entries.set(entry.path, entry);

  const manifest = state.entries.get(GITHUB_MANIFEST_PATH);
  if (manifest?.type === 'blob') {
    const blob = await read<{ content: string }>(token, `${repo}/git/blobs/${encodeURIComponent(manifest.sha)}`);
    if (blob.content.length <= MAX_MANIFEST_BYTES) {
      state.own = parseManifest(Buffer.from(blob.content, 'base64').toString('utf8'));
    }
  }
  return state;
}

const byPath = ([a]: [string, string], [b]: [string, string]) => (a < b ? -1 : 1);

const isFile = (entry: RepoEntry | undefined): entry is RepoEntry =>
  entry?.type === 'blob' && entry.mode !== '120000';

/** Replacing a folder, a link or a submodule would delete things the overview does not show. */
function refuseConflicts(repo: RepoState, files: GitHubFileContract[]): void {
  for (const { path } of files) {
    if (path === GITHUB_MANIFEST_PATH) {
      throw new ExportRefused(409, `Súbor „${path}“ používa VORKEI. Premenuj ho v projekte.`);
    }
    const parts = path.split('/');
    const parents = parts.slice(1).map((_, i) => parts.slice(0, i + 1).join('/'));
    const blocked = parents.some(parent => repo.entries.has(parent) && repo.entries.get(parent)?.type !== 'tree');
    if (blocked || (repo.entries.has(path) && !isFile(repo.entries.get(path)))) {
      throw new ExportRefused(
        409,
        `Súbor „${path}“ sa v repozitári nedá vytvoriť, na jeho mieste je priečinok alebo iná položka.`,
      );
    }
  }
}

export function planExport(repo: RepoState, files: GitHubFileContract[]): GitHubPreview {
  refuseConflicts(repo, files);
  const plan: GitHubPreview = {
    head: repo.head,
    newBranch: !repo.branchExists,
    added: [],
    changed: [],
    deleted: [],
    kept: [],
    unchanged: 0,
  };
  for (const { path, content } of files) {
    const current = repo.entries.get(path);
    if (!current) plan.added.push(path);
    else if (current.sha === blobSha(content)) plan.unchanged += 1;
    else plan.changed.push({ path, foreign: repo.own.get(path) !== current.sha });
  }
  const exported = new Set(files.map(file => file.path));
  for (const [path, sha] of [...repo.own].sort(byPath)) {
    const current = repo.entries.get(path);
    if (exported.has(path) || !isFile(current)) continue;
    if (current.sha !== sha) plan.kept.push(path);
    else if (plan.deleted.length < MAX_GITHUB_DELETIONS) plan.deleted.push(path);
  }
  return plan;
}

/**
 * The changes for one commit, without files that are the same already. `seeded` is the file that
 * VORKEI has just put into an empty repository.
 */
export function exportChanges(
  repo: RepoState,
  files: GitHubFileContract[],
  deletions: string[],
  seeded?: string,
): TreeChange[] {
  const plan = planExport(repo, files);
  const deletable = new Set(plan.deleted);
  if (deletions.some(path => !deletable.has(path))) {
    throw new ExportRefused(409, 'Zmazať sa dajú iba súbory, ktoré vytvoril VORKEI a nikto ich neupravil. Pozri si nový prehľad.');
  }
  const changes: TreeChange[] = [];
  const own = new Map([...repo.own].filter(([path]) => repo.entries.has(path) && !deletions.includes(path)));
  for (const { path, content } of files) {
    const current = repo.entries.get(path);
    const sha = blobSha(content);
    // A file of somebody else stays theirs, even when the person let VORKEI overwrite it.
    if (!current || own.has(path) || path === seeded) own.set(path, sha);
    if (current?.sha !== sha) changes.push({ path, mode: current?.mode ?? '100644', type: 'blob', content });
  }
  for (const path of deletions) changes.push({ path, mode: '100644', type: 'blob', sha: null });
  if (changes.length === 0 && !seeded) return [];

  const manifest = {
    generator: 'VORKEI',
    version: 1,
    note: 'Súbory, ktoré vytvoril VORKEI. Iba tie môže pri ďalšom exporte navrhnúť na zmazanie.',
    files: Object.fromEntries([...own].sort(byPath)),
  };
  const content = `${JSON.stringify(manifest, null, 2)}\n`;
  if (repo.entries.get(GITHUB_MANIFEST_PATH)?.sha !== blobSha(content)) {
    changes.push({ path: GITHUB_MANIFEST_PATH, mode: '100644', type: 'blob', content });
  }
  return changes;
}

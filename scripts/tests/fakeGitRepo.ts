import { createHash } from 'node:crypto';

type Entry = { mode: string; type: 'blob' | 'commit'; sha: string };
type Tree = Map<string, Entry>;

/** One GitHub repository in memory with the few routes the export uses. */
export class FakeGitRepo {
  readonly refs = new Map<string, string>();
  private readonly commits = new Map<string, { tree: string }>();
  private readonly trees = new Map<string, Tree>();
  private readonly blobs = new Map<string, string>();
  private counter = 0;

  constructor(readonly fullName: string, files?: Record<string, string>) {
    if (files) this.commit(files);
  }

  private id = () => (++this.counter).toString(16).padStart(40, '0');

  private blob(content: Buffer): string {
    const sha = createHash('sha1').update(`blob ${content.length}\0`).update(content).digest('hex');
    this.blobs.set(sha, content.toString('base64'));
    return sha;
  }

  private save(tree: Tree): string {
    const sha = this.id();
    this.trees.set(sha, tree);
    return sha;
  }

  private head(branch = 'main'): Tree {
    const commit = this.commits.get(this.refs.get(branch) ?? '');
    return new Map(commit ? this.trees.get(commit.tree) : undefined);
  }

  /** Somebody else changes the repository; null deletes a file. */
  commit(files: Record<string, string | null>, mode = '100644'): void {
    const tree = this.head();
    for (const [path, content] of Object.entries(files)) {
      if (content === null) tree.delete(path);
      else tree.set(path, { mode, type: 'blob', sha: this.blob(Buffer.from(content)) });
    }
    const sha = this.id();
    this.commits.set(sha, { tree: this.save(tree) });
    this.refs.set('main', sha);
  }

  files(branch = 'main'): Record<string, string> {
    return Object.fromEntries(
      [...this.head(branch)].map(([path, { sha }]) => [path, Buffer.from(this.blobs.get(sha) ?? '', 'base64').toString()]),
    );
  }

  mode = (path: string) => this.head().get(path)?.mode;

  handle(method: string, path: string, body: unknown): Response | null {
    const prefix = `/repos/${this.fullName}`;
    if (path !== prefix && !path.startsWith(`${prefix}/`)) return null;
    const route = `${method} ${path.slice(prefix.length)}`;
    const last = decodeURIComponent(path.split('/').at(-1) ?? '');
    const missing = Response.json({ message: 'Not Found' }, { status: 404 });
    const data = body as Record<string, never>;
    if (route === 'GET ') {
      return Response.json({ html_url: `https://github.com/${this.fullName}`, default_branch: 'main' });
    }
    if (route.startsWith('GET /git/ref/heads/')) {
      if (this.refs.size === 0) return Response.json({ message: 'Git Repository is empty.' }, { status: 409 });
      const sha = this.refs.get(last);
      return sha ? Response.json({ object: { sha } }) : missing;
    }
    if (route.startsWith('GET /git/commits/')) {
      const commit = this.commits.get(last);
      return commit ? Response.json({ tree: { sha: commit.tree } }) : missing;
    }
    if (route.startsWith('GET /git/trees/')) {
      const tree = this.trees.get(last);
      if (!tree) return missing;
      const folders = new Set<string>();
      for (const name of tree.keys()) {
        const parts = name.split('/');
        for (let i = 1; i < parts.length; i++) folders.add(parts.slice(0, i).join('/'));
      }
      return Response.json({
        truncated: false,
        tree: [
          ...[...folders].map(name => ({ path: name, mode: '040000', type: 'tree', sha: this.id() })),
          ...[...tree].map(([name, entry]) => ({ path: name, ...entry })),
        ],
      });
    }
    if (route.startsWith('GET /git/blobs/')) {
      const content = this.blobs.get(last);
      return content === undefined ? missing : Response.json({ content, encoding: 'base64' });
    }
    if (route === 'POST /git/blobs') {
      return Response.json({ sha: this.blob(Buffer.from(data['content'], 'base64')) }, { status: 201 });
    }
    if (route.startsWith('PUT /contents/')) {
      this.commit({ [path.slice(`${prefix}/contents/`.length)]: Buffer.from(data['content'], 'base64').toString() });
      return Response.json({ commit: { sha: this.refs.get('main') } }, { status: 201 });
    }
    if (route === 'POST /git/trees') {
      const tree = new Map(this.trees.get(data['base_tree']));
      for (const { path: name, ...entry } of data['tree'] as Array<{ path: string } & Entry & { sha: string | null }>) {
        if (entry.sha === null) {
          if (!tree.delete(name)) return Response.json({ message: 'GitRPC::BadObjectState' }, { status: 422 });
        } else tree.set(name, entry);
      }
      return Response.json({ sha: this.save(tree) }, { status: 201 });
    }
    if (route === 'POST /git/commits') {
      const sha = this.id();
      this.commits.set(sha, { tree: data['tree'] });
      return Response.json({ sha, html_url: `https://github.com/${this.fullName}/commit/${sha}` }, { status: 201 });
    }
    if (route === 'POST /git/refs') {
      this.refs.set(String(data['ref']).replace('refs/heads/', ''), data['sha']);
      return Response.json({}, { status: 201 });
    }
    if (route.startsWith('PATCH /git/refs/heads/')) {
      this.refs.set(last, data['sha']);
      return Response.json({});
    }
    return null;
  }
}

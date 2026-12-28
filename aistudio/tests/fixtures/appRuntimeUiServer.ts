/** P03: jednorazový server pre Playwright (iba loopback). pg-mem, náhradná AI, skutočný Hono server,
 *  skutočný worker úloh a účtovanie, skutočný kompilátor a publikovanie. Bez kľúčov a cudzích účtov. */
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { serve } from '@hono/node-server';
import { Hono } from 'hono';
import { newDb } from 'pg-mem';

if (process.env.APP_RUNTIME_UI_FIXTURE !== '1' || process.env.NODE_ENV !== 'test' || process.env.LOV_SERVER === '1') throw new Error('Explicit test fixture only');
const API_PORT = 3022, WEB = 'http://localhost:3023', PUBLIC_PORT = 3024;
// Pred načítaním serverových modulov: zoznam originov a žiadne zdedené kľúče.
process.env.GITHUB_ALLOWED_ORIGINS = WEB;
process.env.SHARE_ENABLED = '1';
process.env.LOV_APP_URL = `http://127.0.0.1:${API_PORT}`; // /p/ obsluhuje API server, vývojový web ju nepozná
for (const key of ['MISTRAL_API_KEY', 'OPENAI_API_KEY', 'ANTHROPIC_API_KEY', 'DATABASE_URL', 'REDIS_URL', 'STRIPE_SECRET_KEY']) delete process.env[key];

const { dbFromPool } = await import('../../server/db/pool');
const { applyMigrations } = await import('../../server/db/migrate');
const { createApp, makeMockProvider } = await import('../../server/index');
const { ProviderRegistry } = await import('../../server/providers/registry');
const { PostgresQuotaStore } = await import('../../server/security/quotaStore');
const { InMemoryAiUsageStore } = await import('../../server/usage/store');
const { signToken } = await import('../../server/auth/tokens');
const { HostExecutor } = await import('../../server/sandbox/executor');
const { PublishService } = await import('../../server/publish/service');
const { publicPublishApp } = await import('../../server/publish/public');
const { WorkspaceSchema } = await import('../../shared/projectSchema');
const { registerProjectByteLength } = await import('../helpers/projectMemoryDb');
const { RUNTIME_APP_FILES } = await import('./runtimeApp');

const mem = newDb(); registerProjectByteLength(mem);
const pool = new (mem.adapters.createPg().Pool)(), db = dbFromPool(pool);
await applyMigrations(db);
const artifactDir = await mkdtemp(join(tmpdir(), 'lov-app-runtime-'));
const publishConfig = { baseUrl: `http://127.0.0.1:${PUBLIC_PORT}/`, appUrl: WEB + '/', artifactDir, bind: '127.0.0.1', port: PUBLIC_PORT,
  maxArtifacts: 20, maxOwnerBytes: 50_000_000, maxArtifactBytes: 3_000_000, allowHostTest: true };
const publisher = new PublishService(db, publishConfig, new HostExecutor());
const secret = randomBytes(32).toString('hex'), provider = makeMockProvider();
const backend = createApp({ sandboxMode: 'host' }, provider, {
  providers: new ProviderRegistry([{ id: 'default', label: 'AI test', provider }]), rateLimit: () => true, agentJobs: { workerEnabled: true },
  auth: { db, jwtSecret: secret, quota: new PostgresQuotaStore(db), usage: new InMemoryAiUsageStore(), publish: publisher } });

const app = new Hono(), USER = /^[a-z0-9-]{3,48}$/;
app.get('/api/__test/session/:user', async c => {
  const user = c.req.param('user');
  if (!USER.test(user)) return c.notFound();
  await db.query('INSERT INTO users (id,email,password_hash) VALUES ($1,$2,$3) ON CONFLICT (id) DO NOTHING', [user, user + '@example.test', 'not-a-login-password']);
  c.header('Set-Cookie', `lov_token=${await signToken({ sub: user, email: user + '@example.test', plan: 'free' }, secret)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=3600`);
  c.header('Set-Cookie', `lov_csrf=csrf-${user}; Path=/; SameSite=Lax; Max-Age=3600`, { append: true });
  return c.redirect(WEB + '/');
});
app.get('/api/__test/published/:user', async c => {
  const user = c.req.param('user');
  if (!USER.test(user)) return c.notFound();
  await db.query('INSERT INTO users (id,email,password_hash) VALUES ($1,$2,$3) ON CONFLICT (id) DO NOTHING', [user, user + '@example.test', 'not-a-login-password']);
  const files = RUNTIME_APP_FILES.map(file => ({ name: file.path, content: file.content, modified: false }));
  const workspace = WorkspaceSchema.parse({ title: 'Rezervácie', isPublic: true, liveId: 'v1', files,
    snapshots: [{ id: 'v1', v: 1, prompt: 'Rezervácie', kind: 'template', time: 'test', html: files[1].content, sourceFiles: JSON.stringify(files) }] });
  await db.query('INSERT INTO builder_projects (owner_id,project_id,title,revision,workspace) VALUES ($1,$2,$3,1,$4::jsonb)', [user, 'published-app', workspace.title, JSON.stringify(workspace)]);
  const requestId = randomUUID();
  await publisher.start(user, { projectId: 'published-app', expectedRevision: 1, snapshotId: 'v1', requestId, publicConsent: true });
  await publisher.settled();
  return c.json(await publisher.status(user, requestId));
});
app.route('/', backend);

const api = serve({ fetch: app.fetch, hostname: '127.0.0.1', port: API_PORT });
const published = serve({ fetch: publicPublishApp(publishConfig, db, publisher.artifacts).fetch, hostname: '127.0.0.1', port: PUBLIC_PORT });
async function stop() {
  api.close(); published.close();
  await publisher.settled().catch(() => {});
  await rm(artifactDir, { recursive: true, force: true });
  process.exit(0);
}
process.once('SIGINT', () => void stop());
process.once('SIGTERM', () => void stop());
console.log(`App runtime fixture: API 127.0.0.1:${API_PORT}, public 127.0.0.1:${PUBLIC_PORT}`);

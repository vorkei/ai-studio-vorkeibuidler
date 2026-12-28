import { lstat, readdir, unlink } from 'node:fs/promises';
import path from 'node:path';
import type { DbLike } from '../db/pool';

/* Executes account closures whose 720 h grace period has passed. Deleting the users row
   cascades to every owner-scoped table; the exceptions are handled explicitly here:
   auth_log (ON DELETE SET NULL), published slugs (tombstoned so an old link can never
   point to another account) and artifact files on disk. */

const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export type ErasureBlocker =
  | 'open_subscription' | 'pending_checkout' | 'running_publish'
  | 'running_github_export' | 'running_ai' | 'artifact_directory_required';

export interface ErasureResult {
  userId: string;
  requestId: string;
  state: 'erased' | 'ready' | 'blocked' | 'not_eligible';
  blockers: ErasureBlocker[];
  /** Personal data also lives at Stripe; the operator removes this customer there. */
  stripeCustomerId: string | null;
  artifactFiles: number;
}

/** Files belonging to exactly these artifacts: `<id>.html` and leftover `.<id>.<uuid>.tmp`. */
async function artifactFiles(directory: string, ids: Set<string>): Promise<string[]> {
  const stat = await lstat(directory);
  if (!stat.isDirectory()) throw new Error('artifact_directory_invalid');
  return (await readdir(directory)).filter(name => {
    const id = name.endsWith('.html') ? name.slice(0, -5) : name.startsWith('.') && name.endsWith('.tmp') ? name.slice(1, 37) : '';
    return uuid.test(id) && ids.has(id.toLowerCase());
  }).map(name => path.join(directory, name));
}

export async function eligibleClosures(db: DbLike, limit: number): Promise<Array<{ userId: string; requestId: string }>> {
  const { rows } = await db.query(
    `SELECT user_id, request_id FROM account_closure_requests
     WHERE cancelled_at IS NULL AND eligible_at <= now() ORDER BY eligible_at, user_id LIMIT $1`, [limit]);
  return rows.map(row => ({ userId: row.user_id as string, requestId: row.request_id as string }));
}

/** One account, one transaction. Without `apply` nothing is written or unlinked. */
export async function eraseAccount(
  db: DbLike,
  { userId, requestId }: { userId: string; requestId: string },
  options: { apply: boolean; artifactDir?: string },
): Promise<ErasureResult> {
  if (!db.transaction) throw new Error('transaction_required');
  if (options.artifactDir !== undefined && !path.isAbsolute(options.artifactDir)) throw new Error('artifact_directory_invalid');
  return db.transaction(async tx => {
    const result: ErasureResult = { userId, requestId, state: 'not_eligible', blockers: [], stripeCustomerId: null, artifactFiles: 0 };
    // Closure cancellation, publish and billing all take this same row lock first.
    if (!(await tx.query('SELECT id FROM users WHERE id=$1 FOR UPDATE', [userId])).rows.length) return result;
    // Rechecked under the lock: the owner may have cancelled since the queue was read.
    if (!(await tx.query(
      `SELECT 1 AS ok FROM account_closure_requests
       WHERE user_id=$1 AND request_id=$2 AND cancelled_at IS NULL AND eligible_at <= now()`, [userId, requestId])).rows.length) return result;

    const has = async (sql: string) => (await tx.query(sql + ' LIMIT 1', [userId])).rows.length > 0;
    const block = (name: ErasureBlocker) => { result.blockers.push(name); };
    if (await has(`SELECT 1 AS ok FROM billing_accounts WHERE user_id=$1 AND
      (has_open_subscription OR subscription_status IN ('active','trialing','past_due','unpaid','paused','incomplete'))`)) block('open_subscription');
    if (await has("SELECT 1 AS ok FROM billing_checkout_attempts WHERE user_id=$1 AND state IN ('pending','ready')")) block('pending_checkout');
    if (await has("SELECT 1 AS ok FROM publish_jobs WHERE owner_id=$1 AND state='building'")) block('running_publish');
    if (await has("SELECT 1 AS ok FROM github_exports WHERE owner_id=$1 AND status='running'")) block('running_github_export');
    if (await has("SELECT 1 AS ok FROM ai_runs WHERE user_id=$1 AND status='running'") ||
        await has("SELECT 1 AS ok FROM agent_jobs WHERE owner_id=$1 AND state='running'")) block('running_ai');
    result.stripeCustomerId = ((await tx.query('SELECT customer_id FROM billing_accounts WHERE user_id=$1', [userId])).rows[0]?.customer_id as string | undefined) ?? null;

    const ids = new Set((await tx.query("SELECT artifact_id FROM publish_jobs WHERE owner_id=$1 AND storage_phase <> 'empty'", [userId]))
      .rows.map(row => String(row.artifact_id).toLowerCase()));
    let files: string[] = [];
    if (ids.size) {
      if (options.artifactDir) files = await artifactFiles(options.artifactDir, ids);
      else block('artifact_directory_required');
    }
    result.artifactFiles = files.length;
    if (result.blockers.length) return { ...result, state: 'blocked' };
    if (!options.apply) return { ...result, state: 'ready' };

    await tx.query(`INSERT INTO publish_slug_tombstones(slug)
      SELECT slug FROM publish_project_slugs WHERE owner_id=$1 ON CONFLICT (slug) DO NOTHING`, [userId]);
    await tx.query('DELETE FROM auth_log WHERE user_id=$1', [userId]);
    await tx.query('DELETE FROM users WHERE id=$1', [userId]);
    // Last step before COMMIT. A failed unlink rolls the rows back, so a rerun still knows
    // which files to remove; an already missing file is fine.
    for (const file of files) await unlink(file).catch((error: NodeJS.ErrnoException) => { if (error.code !== 'ENOENT') throw error; });
    return { ...result, state: 'erased' };
  });
}

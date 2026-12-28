// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { newDb } from 'pg-mem';
import { dbFromPool, type DbLike } from '../../../server/db/pool';
import { applyMigrations } from '../../../server/db/migrate';
import { eligibleClosures, eraseAccount } from '../../../server/auth/accountErasure';

const REQUEST = '11111111-1111-4111-8111-111111111111';
const ARTIFACT = '22222222-2222-4222-8222-222222222222';
const FOREIGN = '33333333-3333-4333-8333-333333333333';
const alice = { userId: 'alice', requestId: REQUEST };

describe('account erasure', () => {
  let db: DbLike, close: () => Promise<void>, dir: string;
  const ago = (hours: number) => new Date(Date.now() - hours * 3_600_000).toISOString();
  const count = async (table: string, where = '1=1') => (await db.query(`SELECT * FROM ${table} WHERE ${where}`)).rows.length;
  const request = (eligible: string) => db.query(
    'INSERT INTO account_closure_requests(user_id,request_id,requested_at,eligible_at) VALUES($1,$2,$3,$4)', ['alice', REQUEST, ago(800), eligible]);

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'erasure-'));
    const pool = new (newDb().adapters.createPg().Pool)();
    db = dbFromPool(pool); close = () => pool.end();
    await applyMigrations(db);
    for (const id of ['alice', 'bob']) {
      await db.query('INSERT INTO users(id,email,password_hash) VALUES($1,$2,$3)', [id, id + '@example.test', 'x']);
      await db.query("INSERT INTO auth_log(id,user_id,action) VALUES($1,$2,'login')", ['log-' + id, id]);
      await db.query("INSERT INTO public_instant_shares(share_id,project_id,owner_id,title,html,expires_at) VALUES($1,'p',$2,'t','h',$3)", ['sh_' + id, id, ago(-24)]);
    }
  });
  afterEach(async () => { await close(); rmSync(dir, { recursive: true, force: true }); });

  const publish = async () => {
    await db.query(`INSERT INTO publish_jobs(owner_id,request_id,project_id,project_revision,snapshot_id,source_fingerprint,source_files,artifact_id,state,storage_phase,created_at,updated_at)
      VALUES('alice',$1,'p',1,'s','f','[]'::jsonb,$2,'published','retained',now(),now())`, [REQUEST, ARTIFACT]);
    for (const name of [ARTIFACT + '.html', `.${ARTIFACT}.${FOREIGN}.tmp`, FOREIGN + '.html']) writeFileSync(join(dir, name), 'x');
  };

  it('dry run changes nothing, apply removes one account and leaves others intact', async () => {
    await request(ago(1)); await publish();
    expect(await eligibleClosures(db, 10)).toEqual([alice]);
    expect(await eraseAccount(db, alice, { apply: false, artifactDir: dir })).toMatchObject({ state: 'ready', artifactFiles: 2 });
    expect(await count('users')).toBe(2);
    expect(existsSync(join(dir, ARTIFACT + '.html'))).toBe(true);

    expect(await eraseAccount(db, alice, { apply: true, artifactDir: dir })).toMatchObject({ state: 'erased', artifactFiles: 2 });
    expect(await count('users', "id='alice'")).toBe(0);
    for (const table of ['public_instant_shares', 'auth_log', 'users']) expect(await count(table), table).toBe(1);
    expect(existsSync(join(dir, ARTIFACT + '.html'))).toBe(false);
    expect(existsSync(join(dir, FOREIGN + '.html'))).toBe(true);
    expect((await eraseAccount(db, alice, { apply: true, artifactDir: dir })).state).toBe('not_eligible');
  });

  it('refuses requests in the grace period or cancelled', async () => {
    await request(ago(-1));
    expect((await eraseAccount(db, alice, { apply: true })).state).toBe('not_eligible');
    await db.query('UPDATE account_closure_requests SET eligible_at=$1, cancelled_at=now()', [ago(1)]);
    expect((await eraseAccount(db, alice, { apply: true })).state).toBe('not_eligible');
    expect(await count('users')).toBe(2);
  });

  it('blocks on an open subscription and on artifacts without a known directory', async () => {
    await request(ago(1)); await publish();
    await db.query("INSERT INTO billing_accounts(user_id,customer_id,customer_key,created_at,subscription_status) VALUES('alice','cus_1',$1,now(),'active')", [FOREIGN]);
    expect(await eraseAccount(db, alice, { apply: true })).toMatchObject({
      state: 'blocked', blockers: ['open_subscription', 'artifact_directory_required'], stripeCustomerId: 'cus_1' });
    expect(await count('users')).toBe(2);
  });
});

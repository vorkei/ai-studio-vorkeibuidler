// @vitest-environment node
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DEPLOY_ARGS, IDENTITY_CASE, deployRepo, git } from './helpers/deployRepo';

/* Spúšťa skutočný deploy/vps-redeploy.sh s falošným ssh, rsync, docker, curl, python3 a npm.
   Falošný docker drží stav v JSON a pozná pravidlo servera: kontajner s pripnutou schémou je
   zdravý iba vtedy, keď odtlačok sedí na jeho obraz a aktuálny stav databázy. */
const root = deployRepo();
afterAll(() => rmSync(root, { recursive: true, force: true }));
// Zhoda commitu (krok 0/7): runner a worker v teste majú presne revíziu checkoutu.
const HEAD = git(root, 'rev-parse', 'HEAD');

const FAKE_DOCKER = String.raw`
const fs = require('node:fs'), crypto = require('node:crypto');
const file = process.env.FAKE_STATE, s = JSON.parse(fs.readFileSync(file, 'utf8'));
const a = process.argv.slice(2);
const save = () => fs.writeFileSync(file, JSON.stringify(s));
const fail = m => { save(); console.error(m); process.exit(1); };
const print = image => crypto.createHash('sha256').update(image + '|' + s.schema).digest('hex');
const imageId = ref => s.tags[ref] || ref;
s.log.push('docker ' + a.join(' '));
// Ako containerd úložisko: obraz bez mena po builde zmizne, aj keď z neho beží kontajner.
const exists = image => Object.values(s.tags).includes(image);
if (a[0] === 'build') s.tags['lov-devil-api'] = 'sha256:new';
else if (a[0] === 'tag') { if (!exists(imageId(a[1]))) fail('No such image'); s.tags[a[2]] = imageId(a[1]); }
else if (a[0] === 'container') { if (!s.containers[a[2]]) fail('missing'); }
else if (a[0] === 'inspect') {
  const c = s.containers[a.at(-1)]; if (!c) fail('missing');
  if (a[2] === '{{.Image}}') console.log(c.image);
  else if (a[2] === '{{.HostConfig.CapDrop}}') console.log(c.hardened ? '[ALL]' : '[]');
  else console.log(c.env.join('\n') + '\n');
}
else if (a[0] === 'rename') { s.containers[a[2]] = s.containers[a[1]]; delete s.containers[a[1]]; }
else if (a[0] === 'stop') s.containers[a[1]].running = false;
else if (a[0] === 'rm') { const n = a.at(-1); if (!s.containers[n]) fail('missing'); delete s.containers[n]; }
else if (a[0] === 'run') {
  const envFile = a.includes('--env-file') ? a[a.indexOf('--env-file') + 1] : null;
  const env = envFile ? fs.readFileSync(envFile, 'utf8').split('\n').filter(Boolean) : [];
  const at = a.findIndex(x => x === 'lov-devil-api' && a[a.indexOf(x) - 1] !== '--name' || x.startsWith('sha256:'));
  const image = imageId(a[at] || a.at(-1));
  if (!exists(image)) fail('No such image: ' + image);
  if (a.includes('-d')) {
    const name = a[a.indexOf('--name') + 1], ref = a.at(-1);
    if (s.containers[name]) fail('name in use');
    s.containers[name] = { image: imageId(ref), env, running: true, hardened: a.includes('--cap-drop') };
  } else if (a.includes('--schema-fingerprint')) {
    if (s.fail === 'old-fingerprint' && image === 'sha256:old') fail('fingerprint failed');
    console.log('banner'); console.log(print(image));
  } else if (a.includes('server/db/migrate.ts')) {
    if (s.fail === 'migrate') fail('migration failed');
    s.schema = 'after';
  }
}
save();
if (a[0] === 'health') {
  const c = s.containers['lov-devil-api'];
  const pin = c && (c.env.find(x => x.startsWith('DATABASE_SCHEMA_SHA256=')) || '').split('=')[1];
  const ok = c && c.running && (!pin || pin === print(c.image)) && !(s.fail === 'health' && c.image === 'sha256:new');
  process.exit(ok ? 0 : 1);
}
`;

const digest = async (image: string, schema: string) => {
  const { createHash } = await import('node:crypto');
  return createHash('sha256').update(`${image}|${schema}`).digest('hex');
};
interface State {
  schema: string; fail: string; log: string[]; tags: Record<string, string>;
  containers: Record<string, { image: string; env: string[]; running: boolean; hardened: boolean }>;
}

describe('deploy/vps-redeploy.sh', () => {
  let dir: string;
  const state = () => JSON.parse(readFileSync(join(dir, 'state.json'), 'utf8')) as State;
  const bin = (name: string, body: string) => {
    writeFileSync(join(dir, 'bin', name), `#!/bin/bash\n${body}\n`);
    chmodSync(join(dir, 'bin', name), 0o755);
  };
  const setup = async (options: { fail?: string; pin?: string; previousName?: string; tags?: Record<string, string> } = {}) => {
    const remote = join(dir, 'remote');
    writeFileSync(join(remote, '.env'), `NEW_ONLY=1\nDATABASE_SCHEMA_SHA256=${options.pin ?? await digest('sha256:new', 'after')}\n`);
    writeFileSync(join(dir, 'state.json'), JSON.stringify({
      schema: 'before', fail: options.fail ?? '', log: [], tags: options.tags ?? { 'lov-devil-api': 'sha256:old' },
      containers: { [options.previousName ?? 'lov-devil-api']: { image: 'sha256:old', running: true, hardened: false,
        env: ['OLD_ONLY=a b', `DATABASE_SCHEMA_SHA256=${await digest('sha256:old', 'before')}`] } },
    } satisfies State));
  };
  const deploy = () => {
    const run = spawnSync('bash', [join(root, 'deploy/vps-redeploy.sh'), ...DEPLOY_ARGS], {
      encoding: 'utf8', timeout: 60_000,
      env: { PATH: `${join(dir, 'bin')}:${process.env.PATH}`, HOME: dir, TMPDIR: dir, FAKE_DIR: dir, FAKE_STATE: join(dir, 'state.json'), FAKE_REV: HEAD },
    });
    return { code: run.status, out: run.stdout + run.stderr };
  };

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'lov-redeploy-'));
    mkdirSync(join(dir, 'bin')); mkdirSync(join(dir, 'remote/deploy'), { recursive: true });
    writeFileSync(join(dir, 'docker.cjs'), FAKE_DOCKER);
    const node = JSON.stringify(process.execPath);
    // Kontrola zhody: iba čítanie revízie runnera/workera (inspect labelov, SANDBOX_WORKER_IMAGE) vracia FAKE_REV; build sa nezachytáva.
    bin('docker', `case "$*" in *inspect*revision*|exec*SANDBOX_WORKER_IMAGE*) echo "$FAKE_REV"; exit 0;; esac
exec ${node} "$FAKE_DIR/docker.cjs" "$@"`);
    // Vzdialený príkaz beží lokálne v dočasnom priečinku.
    bin('ssh', `${IDENTITY_CASE}
while [ "$1" = -o ]; do shift 2; done; shift
cmd=$(printf '%s' "$*" | sed "s#/opt/lov-devil#$FAKE_DIR/remote#g")
if [ "$cmd" = 'bash -s' ]; then sed "s#/opt/lov-devil#$FAKE_DIR/remote#g" | bash -s; else bash -c "$cmd" </dev/null; fi`);
    bin('curl', `exec docker health`);
    bin('python3', `docker log "$1"; case "$1" in *backup-database.py) ! grep -q '"fail":"backup"' "$FAKE_STATE" ;; esac`);
    bin('seq', 'echo 1 2');
    for (const name of ['rsync', 'npm', 'sleep', 'chown']) bin(name, 'exit 0');
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  const expectOldUntouched = () => {
    expect(state().containers).toEqual({ 'lov-devil-api': expect.objectContaining({ image: 'sha256:old', running: true }) });
    expect(state().log.some(line => line.startsWith('docker stop'))).toBe(false);
  };

  it('zálohuje pred migráciou a nasadí novú verziu', async () => {
    await setup();
    const run = deploy();
    expect(run.code, run.out).toBe(0);
    const { log, containers } = state();
    const at = (text: string) => log.findIndex(line => line.includes(text));
    expect(at('backup-database.py')).toBeGreaterThan(-1);
    expect(at('backup-database.py')).toBeLessThan(at('server/db/migrate.ts'));
    expect(containers).toEqual({ 'lov-devil-api': expect.objectContaining({ image: 'sha256:new', running: true, hardened: true }) });
  }, 60_000);

  it('bez úspešnej zálohy nemigruje', async () => {
    await setup({ fail: 'backup' });
    const run = deploy();
    expect(run.code).toBe(1);
    expect(run.out).toContain('záloha databázy zlyhala');
    expect(state().log.some(line => line.includes('migrate.ts'))).toBe(false);
    expectOldUntouched();
  }, 60_000);

  it.each([
    ['zlyhanej migrácii', { fail: 'migrate' }, 'migration failed'],
    ['nezhode odtlačku', { pin: 'f'.repeat(64) }, 'schéma sa zmenila'],
    ['nepripravenom návrate', { fail: 'old-fingerprint' }, 'výmena sa nezačala'],
  ])('pri %s nechá starú verziu bežať', async (_name, options, message) => {
    await setup(options);
    const run = deploy();
    expect(run.code, run.out).not.toBe(0);
    expect(run.out).toContain(message);
    expectOldUntouched();
  }, 60_000);

  it('po neúspešnom health checku spustí starý obraz s pôvodným prostredím a platným odtlačkom', async () => {
    await setup({ fail: 'health' });
    const run = deploy();
    expect(run.code).toBe(1);
    expect(run.out).toContain('Predošlá verzia opäť beží.');
    expect(state().containers).toEqual({ 'lov-devil-api': {
      image: 'sha256:old', running: true, hardened: false,
      env: ['OLD_ONLY=a b', `DATABASE_SCHEMA_SHA256=${await digest('sha256:old', 'after')}`],
    } });
    // Dočasný súbor s prostredím (tajomstvami) nesmie zostať na disku.
    const envFile = /--env-file (\S+) .*sha256:old/.exec(state().log.join('\n'))![1];
    expect(existsSync(envFile)).toBe(false);
  }, 60_000);

  it('keď obraz bežiacej verzie chýba, skončí ešte pred buildom', async () => {
    await setup({ tags: { 'lov-devil-api': 'sha256:other' } });
    const run = deploy();
    expect(run.code).toBe(1);
    expect(run.out).toContain('obraz bežiacej verzie v Dockeri chýba');
    expect(state().log.some(line => line.startsWith('docker build'))).toBe(false);
    expectOldUntouched();
  }, 60_000);

  it('po prerušenom deployi nájde predošlý kontajner pod záložným menom', async () => {
    await setup({ fail: 'health', previousName: 'lov-devil-api-previous' });
    expect(deploy().out).toContain('Predošlá verzia opäť beží.');
  }, 60_000);
});

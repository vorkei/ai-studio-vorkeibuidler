// @vitest-environment node
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { DEPLOY_ARGS, TEST_HOST, deployRepo, envFiles, fakeKey, git } from './helpers/deployRepo';

/* Nasadenie bez jednoznačného prostredia a servera sa musí odmietnuť skôr, než sa čokoľvek spustí.
   Skript beží naozaj, ssh, rsync, npm a docker sú náhradné a zapisujú každé volanie. */
const root = resolve(__dirname, '../..');
const STAGING_HOST = 'root@staging.invalid';
const staging = envFiles('staging', STAGING_HOST, fakeKey('B'));
const stagingArgs = ['--env', 'staging', '--host', STAGING_HOST];

const cleanup: string[] = [];
afterEach(() => { for (const dir of cleanup.splice(0)) rmSync(dir, { recursive: true, force: true }); });

interface Options { files?: Record<string, string>; env?: Record<string, string>; identity?: string; missing?: string }
function run(args: string[], { files, env, identity = 'identita= historicka=nie', missing }: Options = {}) {
  const repo = deployRepo(files);
  const work = mkdtempSync(join(tmpdir(), 'deploy-guard-'));
  cleanup.push(repo, work);
  if (missing) rmSync(join(repo, missing));
  const rev = git(repo, 'rev-parse', 'HEAD');
  const log = join(work, 'calls.log'), bin = join(work, 'bin'), tmp = join(work, 'tmp');
  mkdirSync(bin); mkdirSync(tmp);
  const tool = (name: string, body: string) => writeFileSync(join(bin, name), `#!/bin/bash\necho "${name} $*" >> "${log}"\n${body}\n`, { mode: 0o755 });
  tool('ssh', `case "$*" in
  *'/etc/vorkei/environment'*) ${identity === 'odmietnute' ? "echo 'Host key verification failed.' >&2; exit 255" : `echo '${identity}'`} ;;
  *SANDBOX_WORKER_IMAGE*) echo worker:test ;;
  *) echo ${rev} ;;
esac`);
  for (const name of ['rsync', 'npm', 'docker', 'curl', 'scp']) tool(name, 'exit 9');
  const res = spawnSync('bash', [join(repo, 'deploy/vps-redeploy.sh'), ...args], {
    encoding: 'utf8', timeout: 30_000,
    env: { PATH: `${bin}:${process.env.PATH}`, HOME: work, TMPDIR: tmp, PARITY_ONLY: '1', ...env },
  });
  return {
    status: res.status, out: res.stdout + res.stderr,
    calls: existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n') : [],
    leftovers: readdirSync(tmp),
  };
}

/** Odmietnuté pred prvým spojením: žiadny príkaz, žiadny dočasný súbor. */
function expectDenied(r: ReturnType<typeof run>, reason: string) {
  expect(r.calls).toEqual([]);
  expect(r.leftovers).toEqual([]);
  expect(r.status).toBe(2);
  expect(r.out).toContain('STOP');
  expect(r.out).toContain(reason);
}

describe('deploy/vps-redeploy.sh bez platného cieľa nič nespustí', { timeout: 30_000 }, () => {
  it('so správnym prostredím aj serverom kontrola prejde', () => {
    const r = run(DEPLOY_ARGS);
    expect(r.out).toContain('Iba kontrola zhody');
    expect(r.status).toBe(0);
    expect(r.calls.every(c => c.startsWith('ssh ') && c.includes(` ${TEST_HOST} `))).toBe(true);
  });

  it.each([
    ['chýbajúci argument', []],
    ['prázdny argument', ['']],
    ['starý spôsob iba s adresou', [TEST_HOST]],
    ['prázdne prostredie', ['--env', '', '--host', TEST_HOST]],
    ['--env bez hodnoty', ['--host', TEST_HOST, '--env']],
    ['chýbajúce prostredie', ['--host', TEST_HOST]],
    ['chýbajúci server', ['--env', 'production']],
    ['prázdny server', ['--env', 'production', '--host', '']],
    ['dvakrát prostredie', ['--env', 'staging', ...DEPLOY_ARGS]],
    ['dvakrát server', [...DEPLOY_ARGS, '--host', STAGING_HOST]],
    ['argument navyše', [...DEPLOY_ARGS, STAGING_HOST]],
    ['neznámy prepínač', [...DEPLOY_ARGS, '--force']],
  ])('%s', (_name, args) => expectDenied(run(args), 'Použitie'));

  it.each(['prod', 'PRODUCTION', 'test', 'production ', '../env/production', 'lov-devil-staging'])('neznáme prostredie „%s“', name =>
    expectDenied(run(['--env', name, '--host', TEST_HOST]), 'neznáme prostredie'));

  it('server, ktorý nepatrí k prostrediu', () =>
    expectDenied(run(['--env', 'production', '--host', 'root@iny.invalid']), 'nepatrí k prostrediu'));

  it('stará premenná SSH_HOST', () =>
    expectDenied(run(DEPLOY_ARGS, { env: { SSH_HOST: STAGING_HOST } }), 'SSH_HOST'));

  it('PARITY_ONLY s inou hodnotou než 0 alebo 1 nespustí skutočné nasadenie', () =>
    expectDenied(run(DEPLOY_ARGS, { env: { PARITY_ONLY: 'true' } }), 'PARITY_ONLY'));

  it.each(['deploy/env/production.conf', 'deploy/env/production.known_hosts'])('chýbajúca konfigurácia %s', missing =>
    expectDenied(run(DEPLOY_ARGS, { missing }), 'konfigurácia'));

  it.each([
    ['bez servera', 'DEPLOY_ENV=production\nPUBLIC_URL=https://x.example.test\n'],
    ['server dvakrát', `DEPLOY_ENV=production\nDEPLOY_HOST=${TEST_HOST}\nDEPLOY_HOST=${STAGING_HOST}\nPUBLIC_URL=https://x.example.test\n`],
    ['iné prostredie', `DEPLOY_ENV=staging\nDEPLOY_HOST=${TEST_HOST}\nPUBLIC_URL=https://x.example.test\n`],
    ['prepínač namiesto servera', 'DEPLOY_ENV=production\nDEPLOY_HOST=-oProxyCommand=x\nPUBLIC_URL=https://x.example.test\n'],
  ])('neplatná konfigurácia: %s', (_name, conf) =>
    expectDenied(run(DEPLOY_ARGS, { files: { 'deploy/env/production.conf': conf } }), 'konfigurácia'));

  it.each([
    ['prázdny súbor', ''],
    ['iné meno', `vorkei-staging ssh-ed25519 ${fakeKey('A')}\n`],
    ['dva kľúče', `vorkei-production ssh-ed25519 ${fakeKey('A')}\nvorkei-production ssh-ed25519 ${fakeKey('B')}\n`],
    ['certifikačná autorita', `@cert-authority * ssh-ed25519 ${fakeKey('A')}\n`],
  ])('neplatný kľúč servera: %s', (_name, content) =>
    expectDenied(run(DEPLOY_ARGS, { files: { 'deploy/env/production.known_hosts': content } }), 'konfigurácia'));

  it('konfigurácia sa nespúšťa ako kód', () => {
    const conf = `DEPLOY_ENV=production\nDEPLOY_HOST=${TEST_HOST}\nPUBLIC_URL=https://x.example.test\ndocker ps\n$(npm x)\n`;
    expectDenied(run(DEPLOY_ARGS, { files: { 'deploy/env/production.conf': conf } }), 'konfigurácia');
  });
});

describe('staging musí byť oddelený od produkcie', { timeout: 30_000 }, () => {
  it('bez vlastnej konfigurácie sa odmietne; dnes staging neexistuje', () => {
    expectDenied(run(stagingArgs), 'konfigurácia');
    expect(existsSync(join(root, 'deploy/env/staging.conf'))).toBe(false);
  });

  it('adresa produkcie s prostredím staging', () =>
    expectDenied(run(['--env', 'staging', '--host', TEST_HOST], { files: staging }), 'nepatrí k prostrediu'));

  it.each([['rovnaká adresa', TEST_HOST], ['iný používateľ a veľké písmená', 'deploy@DEPLOY.invalid']])('konfigurácia smeruje na produkciu: %s', (_name, host) =>
    expectDenied(run(['--env', 'staging', '--host', host], { files: envFiles('staging', host, fakeKey('B')) }), 'produkciu'));

  it('iný názov, ale kľúč produkčného servera', () =>
    expectDenied(run(stagingArgs, { files: envFiles('staging', STAGING_HOST, fakeKey('A')) }), 'produkciu'));

  it('bez produkčnej konfigurácie sa oddelenie nedá overiť', () =>
    expectDenied(run(stagingArgs, { files: staging, missing: 'deploy/env/production.known_hosts' }), 'konfigurácia'));

  it('oddelený server so značkou staging prejde', () => {
    const r = run(stagingArgs, { files: staging, identity: 'identita=staging historicka=nie' });
    expect(r.status, r.out).toBe(0);
    expect(r.calls.every(c => c.includes(` ${STAGING_HOST} `))).toBe(true);
  });
});

describe('identita servera', { timeout: 30_000 }, () => {
  /** Jediné povolené spojenie je otázka na identitu, ktorá iba číta. */
  function expectOnlyProbe(r: ReturnType<typeof run>) {
    expect(r.status).toBe(2);
    expect(r.out).toContain('STOP');
    expect(r.out).toContain('identita servera');
    expect(r.calls).toHaveLength(1);
    expect(r.calls[0]).toContain('/etc/vorkei/environment');
    expect(r.leftovers).toEqual([]);
  }

  it.each([
    ['kľúč nesedí', 'odmietnute'],
    ['prázdna odpoveď', ''],
    ['server je označený ako staging', 'identita=staging historicka=nie'],
    ['neznáma značka', 'identita=ine historicka=nie'],
  ])('produkcia: %s', (_name, identity) => expectOnlyProbe(run(DEPLOY_ARGS, { identity })));

  it.each([
    ['bez značky', 'identita= historicka=nie'],
    ['značka produkcie', 'identita=production historicka=nie'],
    ['beží na ňom historická služba lov-devil-staging', 'identita=staging historicka=ano'],
  ])('staging: %s', (_name, identity) => expectOnlyProbe(run(stagingArgs, { files: staging, identity })));

  it('každé spojenie vyžaduje pripnutý kľúč a nič sa neukladá', () => {
    const r = run(DEPLOY_ARGS);
    for (const call of r.calls) {
      expect(call).toContain('StrictHostKeyChecking=yes');
      expect(call).toMatch(/UserKnownHostsFile=\S+\/deploy\/env\/production\.known_hosts/);
      expect(call).toContain('HostKeyAlias=vorkei-production');
      expect(call).toContain('GlobalKnownHostsFile=/dev/null');
      expect(call).toContain('ControlPath=none');
    }
    expect(r.calls.length).toBeGreaterThan(1);
  });
});

describe('dokumentácia', () => {
  it('runbook používa iba nový spôsob spustenia', () => {
    const lines = readFileSync(join(root, 'docs/DEPLOY-RUNBOOK.md'), 'utf8').match(/vps-redeploy\.sh +(?:root@|--)[^\n`]*/g) ?? [];
    expect(lines.length).toBeGreaterThan(0);
    for (const line of lines) expect(line).toContain('--env production --host root@');
  });

  it('návod k historickej službe hovorí, že to nie je staging', () => {
    expect(readFileSync(join(root, 'deploy/ops/README.md'), 'utf8')).toContain('nie je izolovaný staging');
  });
});

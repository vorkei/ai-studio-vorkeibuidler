// @vitest-environment node
/* Kontrola zhody commitu v deploy/vps-redeploy.sh (krok 0/7): pri nezhode runnera alebo workera sa nasadenie zastaví
   a nič nezmení. SSH je nahradené falošným príkazom; skript sa spúšťa skutočne s PARITY_ONLY=1. */
import { afterAll, describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DEPLOY_ARGS, IDENTITY_CASE, deployRepo, git } from './helpers/deployRepo';

const repo = deployRepo();
const head = git(repo, 'rev-parse', 'HEAD');
afterAll(() => fs.rmSync(repo, { recursive: true, force: true }));

function runParity(runnerRev: string, workerRev: string, extraEnv: Record<string, string> = {}) {
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'parity-ssh-'));
  // Falošný ssh: posledný argument je vzdialený príkaz; podľa neho vráti hodnotu.
  const fake = `#!/bin/sh
${IDENTITY_CASE}
cmd="$(printf '%s' "$@")"
case "$cmd" in
  *SANDBOX_WORKER_IMAGE*) echo "lov-devil-sandbox:test" ;;
  *DOCKER_HOST*) echo "${workerRev}" ;;
  *"docker inspect"*) echo "${runnerRev}" ;;
esac
`;
  const ssh = path.join(bin, 'ssh');
  fs.writeFileSync(ssh, fake, { mode: 0o755 });
  const res = spawnSync('bash', [path.join(repo, 'deploy/vps-redeploy.sh'), ...DEPLOY_ARGS], {
    cwd: repo, encoding: 'utf8',
    env: { PATH: `${bin}:${process.env.PATH}`, HOME: process.env.HOME ?? '', PARITY_ONLY: '1', ...extraEnv },
  });
  fs.rmSync(bin, { recursive: true, force: true });
  return res;
}

describe('deploy: zhoda commitu API, runnera a workera', () => {
  it('pri rovnakom commite prejde kontrola a nasadenie sa nespustí (PARITY_ONLY)', () => {
    const res = runParity(head, head);
    expect(res.status).toBe(0);
    expect(res.stdout).toContain('Iba kontrola zhody');
  });

  it('pri nezhode runnera sa nasadenie zastaví s exit 1 a správou STOP', () => {
    const res = runParity('0000000000000000000000000000000000000000', head);
    expect(res.status).toBe(1);
    expect(res.stderr).toContain('STOP');
    expect(res.stdout).not.toContain('Iba kontrola zhody');
  });

  it('pri nezhode workera sa nasadenie zastaví', () => {
    const res = runParity(head, '1111111111111111111111111111111111111111');
    expect(res.status).toBe(1);
    expect(res.stderr).toContain('STOP');
  });

  it('kontrola sa nedá vypnúť premennou prostredia', () => {
    const res = runParity('0000000000000000000000000000000000000000', head, { PARITY_SMOKE_SKIP: '1', GITHUB_ACTIONS: 'true', CI: 'true' });
    expect(res.status).toBe(1);
    expect(res.stderr).toContain('STOP');
  });

  it('chýbajúca revízia (obraz neexistuje) sa berie ako nezhoda', () => {
    const res = runParity('', head);
    expect(res.status).toBe(1);
  });

  it('premenné gitu nepodstrčia iný commit na porovnanie', () => {
    const other = deployRepo({ 'app.txt': 'iné repo' });
    try {
      const otherHead = git(other, 'rev-parse', 'HEAD');
      expect(otherHead).not.toBe(head);
      const res = runParity(otherHead, otherHead, { GIT_DIR: path.join(other, '.git'), GIT_WORK_TREE: other });
      expect(res.status).toBe(1);
      expect(res.stderr).toContain('STOP');
      expect(res.stdout).toContain(`API=${head}`);
    } finally { fs.rmSync(other, { recursive: true, force: true }); }
  });

  it('git replace nepodstrčí pod číslo commitu iný obsah', () => {
    const project = deployRepo();
    const work = fs.mkdtempSync(path.join(os.tmpdir(), 'parity-replace-'));
    try {
      const rev = git(project, 'rev-parse', 'HEAD');
      fs.writeFileSync(path.join(project, 'app.txt'), 'podvrhnutý obsah');
      git(project, '-c', 'user.name=test', '-c', 'user.email=test@example.test', '-c', 'commit.gpgsign=false', 'commit', '-qam', 'iný');
      const forged = git(project, 'rev-parse', 'HEAD');
      git(project, 'reset', '-q', '--hard', rev);
      git(project, 'replace', rev, forged);
      const bin = path.join(work, 'bin'), sent = path.join(work, 'sent');
      fs.mkdirSync(bin);
      const tool = (name: string, body: string) => fs.writeFileSync(path.join(bin, name), `#!/bin/bash\n${body}\n`, { mode: 0o755 });
      tool('ssh', `${IDENTITY_CASE}
case "$*" in *SANDBOX_WORKER_IMAGE*) echo worker:test ;; *) echo ${rev} ;; esac`);
      tool('npm', 'exit 0');
      tool('rsync', `args=("$@"); cp -R "\${args[\${#args[@]}-2]}" "${sent}"; exit 7`);
      const res = spawnSync('bash', [path.join(project, 'deploy/vps-redeploy.sh'), ...DEPLOY_ARGS], {
        encoding: 'utf8', env: { PATH: `${bin}:${process.env.PATH}`, HOME: work, TMPDIR: work },
      });
      expect(res.status, res.stdout + res.stderr).toBe(7);
      expect(fs.readFileSync(path.join(sent, 'app.txt'), 'utf8')).toBe('uložená verzia');
    } finally {
      fs.rmSync(project, { recursive: true, force: true });
      fs.rmSync(work, { recursive: true, force: true });
    }
  });

  it('na server ide presný obsah commitu, nie neuložené ani nesledované súbory', () => {
    const project = deployRepo();
    const work = fs.mkdtempSync(path.join(os.tmpdir(), 'parity-export-'));
    try {
      const rev = git(project, 'rev-parse', 'HEAD');
      fs.writeFileSync(path.join(project, 'app.txt'), 'neuložená zmena');
      fs.writeFileSync(path.join(project, 'navyse.txt'), 'nesledovaný súbor');
      const bin = path.join(work, 'bin'), sent = path.join(work, 'sent');
      fs.mkdirSync(bin);
      const tool = (name: string, body: string) => fs.writeFileSync(path.join(bin, name), `#!/bin/bash\n${body}\n`, { mode: 0o755 });
      tool('ssh', `${IDENTITY_CASE}
case "$*" in *SANDBOX_WORKER_IMAGE*) echo worker:test ;; *) echo ${rev} ;; esac`);
      // Falošný build vznikne tam, kde ho skript spustí; rsync iba odloží odosielaný priečinok a ukončí nasadenie.
      tool('npm', '[ "$1" = run ] && { mkdir -p dist; echo build > dist/index.html; }; exit 0');
      tool('rsync', `args=("$@"); cp -R "\${args[\${#args[@]}-2]}" "${sent}"; exit 7`);
      const res = spawnSync('bash', [path.join(project, 'deploy/vps-redeploy.sh'), ...DEPLOY_ARGS], {
        encoding: 'utf8', env: { PATH: `${bin}:${process.env.PATH}`, HOME: work, TMPDIR: work },
      });
      expect(res.status, res.stdout + res.stderr).toBe(7);
      expect(fs.readFileSync(path.join(sent, 'app.txt'), 'utf8')).toBe('uložená verzia');
      expect(fs.existsSync(path.join(sent, 'navyse.txt'))).toBe(false);
      expect(fs.existsSync(path.join(sent, 'dist/index.html'))).toBe(true);
      expect(fs.statSync(sent).mode & 0o755).toBe(0o755);
      // Dočasný export po skončení nezostane na disku.
      expect(fs.readdirSync(work).sort()).toEqual(['bin', 'sent']);
    } finally {
      fs.rmSync(project, { recursive: true, force: true });
      fs.rmSync(work, { recursive: true, force: true });
    }
  });
});

import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const root = resolve(__dirname, '../../..');
export const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8' }).trim();

/** Vymyslený server: deploy testy nikdy nepoužívajú skutočnú adresu. */
export const TEST_HOST = 'root@deploy.invalid';
export const DEPLOY_ARGS = ['--env', 'production', '--host', TEST_HOST];
/** Odpoveď servera na otázku o identite (krok pred 0/7) pre falošné ssh. */
export const IDENTITY_CASE = `case "$*" in *'/etc/vorkei/environment'*) echo 'identita= historicka=nie'; exit 0 ;; esac`;

export const fakeKey = (letter: string) => `AAAAC3NzaC1lZDI1NTE5AAAAI${letter.repeat(43)}`;
export const envFiles = (env: string, host: string, key: string): Record<string, string> => ({
  [`deploy/env/${env}.conf`]: `DEPLOY_ENV=${env}\nDEPLOY_HOST=${host}\nPUBLIC_URL=https://${env}.example.test\n`,
  [`deploy/env/${env}.known_hosts`]: `vorkei-${env} ssh-ed25519 ${key}\n`,
});

/** Samostatné repo so skutočným deploy skriptom, vymyslenou konfiguráciou a jedným commitom. */
export function deployRepo(files: Record<string, string> = {}): string {
  const dir = mkdtempSync(join(tmpdir(), 'deploy-repo-'));
  mkdirSync(join(dir, 'deploy/env'), { recursive: true });
  copyFileSync(join(root, 'deploy/vps-redeploy.sh'), join(dir, 'deploy/vps-redeploy.sh'));
  for (const [path, content] of Object.entries({ 'app.txt': 'uložená verzia', ...envFiles('production', TEST_HOST, fakeKey('A')), ...files }))
    writeFileSync(join(dir, path), content);
  git(dir, 'init', '-q');
  git(dir, 'add', '-A');
  git(dir, '-c', 'user.name=test', '-c', 'user.email=test@example.test', '-c', 'commit.gpgsign=false', 'commit', '-qm', 'test');
  return dir;
}

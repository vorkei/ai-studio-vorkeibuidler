// @vitest-environment node
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = resolve(__dirname, '../..');
const script = readFileSync(resolve(root, 'deploy/vps-redeploy.sh'), 'utf8');

/** Príkaz rsync, ktorý kopíruje kód na VPS: od `rsync -az` po cieľ `$SSH_HOST:$REMOTE_DIR/`. */
function rsyncCommand(): string {
  const m = /rsync -az[\s\S]*?\$SSH_HOST:\$REMOTE_DIR\/"/.exec(script);
  if (!m) throw new Error('rsync príkaz sa v deploy/vps-redeploy.sh nenašiel');
  return m[0];
}

describe('deploy/vps-redeploy.sh rsync', () => {
  it('vylučuje mobilnú aplikáciu apps/ z kopírovania na VPS (kotva na koreň repa)', () => {
    expect(rsyncCommand()).toContain("--exclude '/apps'");
  });

  it('nevylučuje iný adresár s rovnakým menom ako pravidlo bez kotvy', () => {
    expect(rsyncCommand()).not.toMatch(/--exclude\s+apps(\s|$)/m);
  });

  it('zachováva existujúce vylúčenia tajomstiev a session súborov', () => {
    const cmd = rsyncCommand();
    expect(cmd).toContain("--exclude '.env'");
    expect(cmd).toContain("--exclude '.env.*'");
    expect(cmd).toContain("--exclude '.sessions'");
  });
});

// @vitest-environment node
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

/* Spúšťa skutočný deploy/ops/lov-sandbox-runner-boot.sh s náhradným dockerom, ktorý drží stav
   v JSON. Hlavný daemon a rootless daemon (-H unix://…) sú oddelené. */
const root = resolve(__dirname, '../..');
const SCRIPT = join(root, 'deploy/ops/lov-sandbox-runner-boot.sh');
const UNIT = join(root, 'deploy/ops/lov-sandbox-runner-boot.service');
const RUNNER = 'lov-sandbox-runner-013-d9b279b56f37';
const SOCKET = '/run/user/987/docker.sock';
const WORKER = 'lov-devil-sandbox:97c43c4';
const REV = 'a'.repeat(40);
const SECRET = 'tajny-token-ktory-nesmie-byt-vo-vystupe';

const FAKE_DOCKER = String.raw`
const fs = require('node:fs');
const file = process.env.FAKE_STATE, s = JSON.parse(fs.readFileSync(file, 'utf8'));
let a = process.argv.slice(2);
s.log.push(a.join(' '));
const end = (code, out) => { fs.writeFileSync(file, JSON.stringify(s)); if (out !== undefined) console.log(out); process.exit(code); };
const fail = m => { console.error(m); end(1); };
if (a[0] === '-H') {
  if (a[1] !== 'unix://' + s.socket) fail('wrong daemon ' + a[1]);
  a = a.slice(2);
  if (s.socketFailures !== 0) { s.socketFailures--; fail('Cannot connect to the Docker daemon'); }
  if (a[0] === 'version') end(0, '29.0.0');
  if (a[0] === 'image' && a[1] === 'inspect') {
    if (!(a.at(-1) in s.workers)) fail('No such image');
    end(0, s.workers[a.at(-1)]);
  }
  if (a[0] === 'ps') { if (s.leftovers === null) fail('Cannot connect to the Docker daemon'); end(0, s.leftovers.join('\n')); }
  fail('unexpected rootless command ' + a.join(' '));
}
if (a[0] === 'ps') end(0, Object.keys(s.containers).filter(n => s.containers[n].running).join('\n'));
const c = s.containers[a[0] === 'exec' ? a[1] : a.at(-1)];
if (!c) fail('No such container');
if (a[0] === 'inspect') {
  const f = a[a.indexOf('-f') + 1];
  if (f === '{{.State.Running}}') end(0, String(c.running));
  if (f.includes('.Config.Labels')) end(0, c.revision);
  if (f.includes('.Mounts')) end(0, s.socket);
  // Celé prostredie by vrátilo aj token. Skript si smie vypýtať iba názov worker obrazu.
  if (f.includes('.Config.Env')) end(0, f.includes('"SANDBOX_WORKER_IMAGE"') ? 'SANDBOX_WORKER_IMAGE=' + c.worker : c.env.join('\n'));
  end(0, JSON.stringify(c));
}
if (a[0] === 'start') { if (s.startFails) fail('mount failed'); c.running = true; end(0, a.at(-1)); }
if (a[0] === 'exec') {
  if (!c.running) fail('not running');
  if (s.readyFailures !== 0) { s.readyFailures--; console.log(s.secret); fail(s.secret); }
  end(0);
}
fail('unexpected command ' + a.join(' '));
`;

interface State {
  log: string[]; socket: string; socketFailures: number; readyFailures: number; startFails: boolean; secret: string;
  workers: Record<string, string>; leftovers: string[] | null; // null = rootless Docker medzitým vypadol
  containers: Record<string, { running: boolean; revision: string; worker: string; env: string[] }>;
}

describe('deploy/ops/lov-sandbox-runner-boot.sh', { timeout: 30_000 }, () => {
  let dir: string;
  const container = (running: boolean) => ({ running, revision: REV, worker: WORKER, env: [`SANDBOX_RUNNER_TOKEN=${SECRET}`, `SANDBOX_WORKER_IMAGE=${WORKER}`] });
  const read = () => JSON.parse(readFileSync(join(dir, 'state.json'), 'utf8')) as State;
  const run = (change: Partial<State> = {}, wait = '1') => {
    const state: State = { log: [], socket: SOCKET, socketFailures: 0, readyFailures: 0, startFails: false, secret: SECRET,
      workers: { [WORKER]: REV }, leftovers: [], containers: { [RUNNER]: container(false) }, ...change };
    writeFileSync(join(dir, 'state.json'), JSON.stringify(state));
    const result = spawnSync('bash', [SCRIPT], { encoding: 'utf8', timeout: 20_000, env: {
      PATH: `${join(dir, 'bin')}:${process.env.PATH}`, FAKE_STATE: join(dir, 'state.json'),
      LOV_RUNNER_SOCKET_WAIT: wait, LOV_RUNNER_READY_WAIT: wait, LOV_RUNNER_POLL: '0.05',
    } });
    const after = read();
    const output = result.stdout + result.stderr;
    // Platí pre každý scenár: žiadne tajomstvo vo výstupe a žiadny zásah okrem štartu.
    expect(output).not.toContain(SECRET);
    expect(after.log.filter(line => /(^| )(rm|rmi|kill|stop|restart|rename|create|run|pull|update|prune)( |$)/.test(line.replace(/ -e .*/s, '')))).toEqual([]);
    return { status: result.status, output, after, starts: after.log.filter(line => line.startsWith('start ')) };
  };

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'runner-boot-'));
    mkdirSync(join(dir, 'bin'));
    writeFileSync(join(dir, 'docker.cjs'), FAKE_DOCKER);
    const bin = (name: string, body: string) => {
      writeFileSync(join(dir, 'bin', name), `#!/bin/bash\n${body}\n`);
      chmodSync(join(dir, 'bin', name), 0o755);
    };
    bin('docker', `exec "${process.execPath}" "${join(dir, 'docker.cjs')}" "$@"`);
    bin('timeout', 'shift; exec "$@"');
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('po štarte servera spustí presne existujúci runner a overí /ready', () => {
    const r = run();
    expect(r.output).toContain('/ready 200');
    expect(r.status).toBe(0);
    expect(r.starts).toEqual([`start ${RUNNER}`]);
    expect(r.after.containers[RUNNER].running).toBe(true);
  });

  it('počká na rootless socket, ktorý mešká', () => {
    const r = run({ socketFailures: 4 }, '15');
    expect(r.status).toBe(0);
    expect(r.starts).toHaveLength(1);
    // Štart pred socketom by docker nechal vytvoriť priečinok na mieste socketu.
    expect(r.after.log.findIndex(l => l.startsWith('start '))).toBeGreaterThan(r.after.log.findIndex(l => l.includes('image inspect')));
  });

  it('keď socket nepríde, runner nespustí a skončí chybou', () => {
    const r = run({ socketFailures: -1 });
    expect(r.status).toBe(1);
    expect(r.output).toContain('rootless Docker');
    expect(r.starts).toEqual([]);
  });

  it('keď chýba worker obraz, runner nespustí', () => {
    const r = run({ workers: {} });
    expect(r.status).toBe(1);
    expect(r.output).toContain('worker obraz');
    expect(r.starts).toEqual([]);
  });

  it.each([['iná', 'b'.repeat(40)], ['chýbajúca', '']])('keď je revízia workera %s, runner nespustí', (_name, revision) => {
    const r = run({ workers: { [WORKER]: revision } });
    expect(r.status).toBe(1);
    expect(r.output).toContain('revízi');
    expect(r.starts).toEqual([]);
  });

  it('chýbajúca revízia na oboch stranách nie je zhoda', () => {
    const r = run({ workers: { [WORKER]: '' }, containers: { [RUNNER]: { ...container(false), revision: '' } } });
    expect(r.status).toBe(1);
    expect(r.starts).toEqual([]);
  });

  it('bežiaci pripravený runner nechá bez zmeny a na socket nečaká', () => {
    const r = run({ containers: { [RUNNER]: container(true) }, socketFailures: -1 });
    expect(r.status).toBe(0);
    expect(r.output).toContain('bez zmeny');
    expect(r.starts).toEqual([]);
  });

  it('bežiaci runner, ktorý sa ešte pripravuje, iba počká', () => {
    const r = run({ containers: { [RUNNER]: container(true) }, readyFailures: 3 }, '15');
    expect(r.status).toBe(0);
    expect(r.starts).toEqual([]);
  });

  it.each([false, true])('keď beží druhý runner, nič nespustí (náš beží: %s)', running => {
    const other = 'lov-sandbox-runner-013-97c43c4';
    const r = run({ containers: { [RUNNER]: container(running), [other]: container(true) } });
    expect(r.status).toBe(1);
    expect(r.output).toContain(other);
    expect(r.starts).toEqual([]);
    expect(r.after.containers[other].running).toBe(true);
  });

  it('zastavený starý runner odložený pre návrat neprekáža', () => {
    const r = run({ containers: { [RUNNER]: container(false), 'lov-sandbox-runner-013-1cb0dd8': container(false) } });
    expect(r.status).toBe(0);
    expect(r.starts).toEqual([`start ${RUNNER}`]);
  });

  it('keď /ready ostáva 503, skončí chybou, nahlási zvyšné workery a nič nezmaže', () => {
    const r = run({ readyFailures: -1, leftovers: ['abc123', 'def456'] });
    expect(r.status).toBe(1);
    expect(r.output).toContain('/ready');
    expect(r.output).toMatch(/zvyšných workerov: 2/);
    expect(r.after.leftovers).toHaveLength(2);
    expect(r.starts).toHaveLength(1);
  });

  it('keď žiadny worker nezostal, nahlási nulu', () => {
    expect(run({ readyFailures: -1 }).output).toMatch(/zvyšných workerov: 0\./);
  });

  it('keď rootless Docker počas čakania vypadne, počet workerov je neznámy, nie nula', () => {
    const r = run({ readyFailures: -1, leftovers: null });
    expect(r.status).toBe(1);
    expect(r.output).toMatch(/zvyšných workerov: neznámy/);
    expect(r.output).not.toMatch(/workerov: \d/);
  });

  it('chýbajúci runner nevytvára', () => {
    const r = run({ containers: {} });
    expect(r.status).toBe(1);
    expect(r.output).toContain(RUNNER);
    expect(r.starts).toEqual([]);
  });

  it('zlyhaný docker start ohlási chybou', () => {
    const r = run({ startFails: true });
    expect(r.status).toBe(1);
    expect(r.output).toContain('nepodarilo spustiť');
  });

  it('meno runnera sa zhoduje s nasadzovacím skriptom', () => {
    expect(readFileSync(join(root, 'deploy/vps-redeploy.sh'), 'utf8')).toContain(RUNNER);
    expect(readFileSync(SCRIPT, 'utf8')).toContain(RUNNER);
  });
});

describe('deploy/ops/lov-sandbox-runner-boot.service', () => {
  it('je jednorazová, ide po oboch Dockeroch a zapína sa pri štarte servera', () => {
    expect(existsSync(UNIT)).toBe(true);
    const unit = readFileSync(UNIT, 'utf8');
    for (const line of ['Type=oneshot', 'Requires=docker.service', 'WantedBy=multi-user.target', 'Restart=on-failure',
      'ExecStart=/usr/local/sbin/lov-sandbox-runner-boot']) expect(unit.split('\n')).toContain(line);
    expect(unit).toMatch(/^After=.*docker\.service.*user@987\.service/m);
    // RemainAfterExit by nechal službu aktívnu a ručné `systemctl start` by nič neurobilo.
    expect(unit).not.toContain('RemainAfterExit');
  });

  it('časový limit pokryje čakanie skriptu', () => {
    const script = readFileSync(SCRIPT, 'utf8');
    const wait = (name: string) => Number(new RegExp(`${name}:-(\\d+)`).exec(script)?.[1]);
    const limit = Number(/^TimeoutStartSec=(\d+)$/m.exec(readFileSync(UNIT, 'utf8'))?.[1]);
    expect(limit).toBeGreaterThanOrEqual(wait('LOV_RUNNER_SOCKET_WAIT') + wait('LOV_RUNNER_READY_WAIT') + 45);
  });
});

describe('skúška služby v tools/ci/production-images.sh', { timeout: 30_000 }, () => {
  /* Spúšťa skutočný úsek skriptu od inštalácie služby po jej vyhodnotenie. Runner celý čas beží, ak ho `docker stop` nezastaví. */
  const rehearse = (stop: string) => {
    const dir = mkdtempSync(join(tmpdir(), 'runner-rehearsal-'));
    try {
      const script = readFileSync(join(root, 'tools/ci/production-images.sh'), 'utf8');
      const from = script.indexOf('UNIT=lov-sandbox-runner-boot');
      const to = script.indexOf('docker run -d --name "$API"');
      expect(from).toBeGreaterThan(0);
      expect(to).toBeGreaterThan(from);
      const result = spawnSync('bash', ['-c', `
        set -uo pipefail
        RUN=runner; PRIV="${dir}"; REPORT="${dir}/report"; tok=tajne; echo true > "${dir}/running"
        report() { echo "$*"; }
        docker() { case "$1 $*" in
          stop*) ${stop} ;;
          inspect*Running*) cat "${dir}/running" ;;
          inspect*) echo 2026-12-27T00:00:00Z ;;
        esac; }
        sudo() { case "$1 $2" in
          tee*) cat >/dev/null ;;
          'systemctl start') echo true > "${dir}/running" ;;
          journalctl*) echo 'runner-boot: hotovo' ;;
        esac; }
        ${script.slice(from, to)}
        echo POKRACUJE`], { encoding: 'utf8', timeout: 20_000 });
      return { status: result.status, output: result.stdout + result.stderr };
    } finally { rmSync(dir, { recursive: true, force: true }); }
  };

  it('zastavený runner služba spustí a skúška pokračuje', () => {
    const r = rehearse('echo false > "$PRIV/running"');
    expect(r.output).toContain('zastavený runner ok');
    expect(r.output).toContain('POKRACUJE');
    expect(r.status).toBe(0);
  });

  it.each([['docker stop zlyhá', 'return 1'], ['runner po docker stop stále beží', 'return 0']])('keď %s, skúška skončí chybou', (_name, stop) => {
    const r = rehearse(stop);
    expect(r.output).not.toContain('POKRACUJE');
    expect(r.output).not.toContain('zastavený runner ok');
    expect(r.status).toBe(1);
  });
});

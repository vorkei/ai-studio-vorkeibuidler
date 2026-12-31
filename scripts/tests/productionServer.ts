import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ROOT } from './helpers.ts';

export const GOOD_ENV = {
  NODE_ENV: 'production',
  APP_URL: 'https://vorkei.test',
  SESSION_SECRET: '9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08',
  GEMINI_API_KEY: 'test-key-for-startup',
  SERVER_STORE: 'memory',
};

export function startProduction(env: Record<string, string>): {
  child: ChildProcess;
  output: () => string;
  exited: Promise<number | null>;
} {
  let output = '';
  const child = spawn(process.execPath, [path.join(ROOT, 'server.ts')], {
    // An empty folder, so that a local .env file cannot fill in the missing values.
    cwd: fs.mkdtempSync(path.join(os.tmpdir(), 'vorkei-start-')),
    env: { PATH: process.env['PATH'], ...env },
  });
  child.stdout.on('data', chunk => (output += chunk));
  child.stderr.on('data', chunk => (output += chunk));
  return { child, output: () => output, exited: new Promise(resolve => child.once('exit', resolve)) };
}

export async function waitForHealth(port: number) {
  for (let i = 0; i < 100; i++) {
    const status = await fetch(`http://127.0.0.1:${port}/healthz`).then(res => res.status, () => 0);
    if (status === 200) return;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error('server sa nespustil');
}

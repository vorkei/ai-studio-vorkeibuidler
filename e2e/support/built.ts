import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import express, { type Express } from 'express';
import { registerFallbackRoutes } from '../../server.ts';

export interface BuiltApp {
  url: string;
  /** Puts out a new version of the app, the way a deployment does. */
  release: (title: string) => void;
  close: () => Promise<void>;
}

/** The app as people get it: built, compressed and with its service worker, only talking to the emulators. `api` adds the routes of the server. */
export async function serveBuiltApp(api?: Express): Promise<BuiltApp> {
  const dir = mkdtempSync(path.join(tmpdir(), 'vorkei-built-'));
  // Several test files build at once, each into its own folder; Vite would refuse the second one.
  execFileSync('npx', ['vite', 'build', '--outDir', dir, '--emptyOutDir', '--logLevel', 'error', '--bypass-lock'], {
    env: { ...process.env, VITE_E2E: '1', NODE_ENV: 'production' },
    stdio: ['ignore', 'ignore', 'inherit'],
  });
  const app = express();
  if (api) app.use(api);
  registerFallbackRoutes(app, dir);
  const server = createServer(app);
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  let releases = 0;
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    release(title) {
      releases += 1;
      const page = path.join(dir, 'index.html');
      writeFileSync(page, readFileSync(page, 'utf8').replace(/<title>[^<]*<\/title>/, `<title>${title}</title>`));
      const worker = path.join(dir, 'sw.js');
      const before = readFileSync(worker, 'utf8');
      const after = before.replace(/(url:"index\.html",revision:")[^"]*/, `$1release${releases}`);
      if (after === before) throw new Error('The service worker does not list index.html');
      writeFileSync(worker, after);
    },
    close: async () => {
      server.closeAllConnections();
      await new Promise(resolve => server.close(resolve));
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

import { defineConfig } from '@playwright/test';
import { existsSync } from 'node:fs';

const macChrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

export default defineConfig({
  testDir: '.',
  testIgnore: ['chaos/**', 'mobile-web/**'],
  timeout: 60_000,
  retries: 0,
  reporter: [['line'], ['list']],
  outputDir: 'test-results',
  use: {
    headless: true,
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
    viewport: { width: 1280, height: 800 },
    launchOptions: existsSync(macChrome) ? { executablePath: macChrome } : undefined,
  },
  webServer: [
    {
      /* M2.1: reálny Hono server s MOCK providerom (deterministický, cez reálne HTTP/SSE) */
      command: 'npm run server:e2e',
      port: 8788,
      cwd: '../../',
      reuseExistingServer: false,
      timeout: 60_000,
    },
    {
      command: 'npm run dev:e2e',
      port: 5174,
      reuseExistingServer: false,
      timeout: 60_000,
    },
    {
      /* app-runtime.spec.ts: prihlásenie, trvalé úlohy s účtovaním a publikovanie (pg-mem, náhradná AI) */
      command: 'node --import tsx tests/fixtures/appRuntimeUiServer.ts',
      port: 3022,
      cwd: '../../',
      reuseExistingServer: false,
      timeout: 60_000,
      env: { APP_RUNTIME_UI_FIXTURE: '1', NODE_ENV: 'test', LOV_SERVER: '0' },
    },
    {
      command: 'node node_modules/vite/bin/vite.js --config tests/e2e/app-runtime.vite.config.ts',
      port: 3023,
      cwd: '../../',
      reuseExistingServer: false,
      timeout: 60_000,
      env: { VITE_API_PROXY_TARGET: 'http://127.0.0.1:3022', VITE_AGENT_JOBS_CLIENT: '1' },
    },
  ],
});

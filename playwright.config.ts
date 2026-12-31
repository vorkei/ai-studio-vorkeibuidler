import { defineConfig } from '@playwright/test';

const baseURL = process.env.E2E_BASE_URL ?? 'http://127.0.0.1:3200';

export default defineConfig({
  testDir: 'e2e',
  globalSetup: './e2e/wait-for-emulators.ts',
  timeout: 60_000,
  fullyParallel: true,
  workers: 3,
  // The default is a stripped down Chromium. E2E_CHANNEL=chromium is the whole one, `chrome` the installed one.
  use: { baseURL, serviceWorkers: 'allow', channel: process.env.E2E_CHANNEL },
  webServer: [
    {
      // Firebase emulators need Java 11 or newer.
      command:
        'npx -y firebase-tools@13.35.1 emulators:start --only auth,firestore --project demo-vorkei --config firebase.emulators.json',
      url: 'http://127.0.0.1:8085',
      timeout: 120_000,
      stdout: 'pipe',
      reuseExistingServer: true,
    },
    ...(process.env.E2E_BASE_URL
      ? []
      : [
          {
            command: 'npx tsx server.ts',
            env: { PORT: '3200', VITE_E2E: '1' },
            url: baseURL,
            timeout: 60_000,
            reuseExistingServer: false,
          },
        ]),
  ],
});

import { defineConfig } from '@playwright/test';

/* Webová verzia Expo appky (apps/mobile) proti backendu s MOCK_AI=1 a MOCK_AI_DELAY_MS=3000.
   Web sa musí zbuildovať s EXPO_PUBLIC_API_BASE_URL=http://127.0.0.1:8787 a servírovať na 8081. */
export default defineConfig({
  testDir: '.',
  timeout: 90_000,
  workers: 1,
  retries: 0,
  reporter: [['list']],
  use: {
    baseURL: process.env.MOBILE_WEB_URL ?? 'http://127.0.0.1:8081',
    channel: process.env.PW_CHANNEL || undefined,
    screenshot: 'only-on-failure',
  },
});

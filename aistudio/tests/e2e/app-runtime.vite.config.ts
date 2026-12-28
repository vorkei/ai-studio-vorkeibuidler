import { defineConfig, mergeConfig } from 'vite';
import base from '../../vite.config';

/* Druhý vývojový web pre app-runtime.spec.ts: prihlásenie a trvalé úlohy ako v produkcii.
   Vlastná cache, aby sa súbežná príprava závislostí nebila s hlavným webom na porte 5174. */
export default mergeConfig(base, defineConfig({
  cacheDir: 'node_modules/.vite-app-runtime',
  server: { port: 3023, strictPort: true, host: 'localhost' },
  clearScreen: false,
}));

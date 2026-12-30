import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import {fileURLToPath} from 'node:url';
import {defineConfig} from 'vite';
import {VitePWA} from 'vite-plugin-pwa';

const ROOT_DIR = path.dirname(fileURLToPath(import.meta.url));

export const VORKEI_MANIFEST = {
  id: '/',
  name: 'VORKEI',
  short_name: 'VORKEI',
  description: 'Pracovné prostredie na tvorbu, úpravu a export webových aplikácií s prácou bez internetu.',
  lang: 'sk',
  start_url: '/',
  scope: '/',
  display: 'standalone' as const,
  orientation: 'any' as const,
  theme_color: '#070708',
  background_color: '#070708',
  icons: (['192', '512'] as const).flatMap(size => [
    {src: `/icons/vorkei-${size}.png`, sizes: `${size}x${size}`, type: 'image/png', purpose: 'any' as const},
    {src: `/icons/vorkei-maskable-${size}.png`, sizes: `${size}x${size}`, type: 'image/png', purpose: 'maskable' as const},
  ]),
  shortcuts: [
    {name: 'Nový projekt', url: '/new', icons: [{src: '/icons/vorkei-192.png', sizes: '192x192', type: 'image/png'}]},
    {name: 'Projekty', url: '/projects', icons: [{src: '/icons/vorkei-192.png', sizes: '192x192', type: 'image/png'}]},
  ],
  screenshots: [
    {src: '/images/mobil-domov.png', sizes: '780x1688', type: 'image/png', form_factor: 'narrow' as const, label: 'Opíš nápad a pokračuj v posledných projektoch'},
    {src: '/images/mobil-chat.png', sizes: '780x1688', type: 'image/png', form_factor: 'narrow' as const, label: 'Povedz, čo sa má v aplikácii zmeniť'},
    {src: '/images/pocitac-pracovisko.png', sizes: '1440x900', type: 'image/png', form_factor: 'wide' as const, label: 'Chat a živý náhľad vedľa seba'},
  ],
};

export default defineConfig(() => {
  return {
    plugins: [
      react(),
      tailwindcss(),
      VitePWA({
        registerType: 'prompt',
        // Registered in src/services/appUpdate.ts, so that no tab is ever reloaded without being asked.
        injectRegister: false,
        manifest: VORKEI_MANIFEST,
        workbox: {
          globPatterns: ['**/*.{js,css,html,png,woff2}'],
          // Pictures for the shop window of the installation and for shared links.
          globIgnores: ['images/**'],
          maximumFileSizeToCacheInBytes: 5 * 1024 * 1024,
          navigateFallback: '/index.html',
          navigateFallbackDenylist: [/^\/api\//, /^\/auth\//],
          runtimeCaching: [
            // Never cache API routes, SSE streams, or OAuth callbacks.
            {
              urlPattern: ({url}) =>
                url.pathname.startsWith('/api/') || url.pathname.startsWith('/auth/'),
              handler: 'NetworkOnly',
            },
            // Never cache Firebase Auth or Firestore requests in Service Worker.
            {
              urlPattern:
                /^https:\/\/(?:firestore|identitytoolkit|securetoken|firebaseinstallations|firebase)\.googleapis\.com\/.*/i,
              handler: 'NetworkOnly',
            },
          ],
        },
        devOptions: {
          enabled: true,
          type: 'module',
        },
      }),
      // Copies src/assets into dist/ so root-relative URLs like
      // "/src/assets/images/..." (e.g. generate_image output) still resolve
      // in production builds. Do not remove.
      {
        name: 'copy-unbundled-src-assets',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(ROOT_DIR, 'dist');
          const srcAssets = path.resolve(ROOT_DIR, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, {recursive: true, force: true});
          }
        },
      },
    ],
    build: {
      chunkSizeWarningLimit: 600,
      rolldownOptions: {
        output: {
          codeSplitting: {
            groups: [
              {
                name: 'vendor-react',
                test: /node_modules[\\/](react|react-dom|scheduler)[\\/]/,
                priority: 40,
              },
              {
                // Signing in. Above the database, which would otherwise take the shared parts with it.
                name: 'vendor-firebase',
                test: /node_modules[\\/]@?firebase[\\/](?!firestore|webchannel-wrapper)/,
                priority: 35,
              },
              {
                name: 'vendor-firestore',
                test: /node_modules[\\/]@?firebase[\\/](firestore|webchannel-wrapper)/,
                priority: 30,
              },
              {
                name: 'vendor-jszip',
                test: /node_modules[\\/]jszip[\\/]/,
                priority: 25,
              },
              {
                name: 'vendor-icons',
                test: /node_modules[\\/]lucide-react[\\/]/,
                priority: 20,
              },
              {
                name: 'vendor-zod',
                test: /node_modules[\\/]zod[\\/]/,
                priority: 20,
              },
            ],
          },
        },
      },
    },
    // Pre-bundle pre-installed React hook libraries at boot so lazy discovery
    // with HMR disabled cannot split React across mismatched .vite/deps hashes.
    optimizeDeps: {
      include: ['react', 'react-dom', 'react-dom/client', 'lucide-react'],
    },
    resolve: {
      dedupe: ['react', 'react-dom'],
      alias: {
        '@': path.resolve(ROOT_DIR, '.'),
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});

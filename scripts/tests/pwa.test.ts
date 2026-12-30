import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { installPlatform } from '../../src/services/install';
import { VORKEI_MANIFEST } from '../../vite.config';
import { ROOT, createSuite, isDirectRun, readPngDimensions, readText } from './helpers';

export async function runPwaTests() {
  const suite = createSuite('pwa');

  suite.test('VORKEI_MANIFEST matches standalone Slovak obsidian #070708 spec', () => {
    assert.equal(VORKEI_MANIFEST.name, 'VORKEI');
    assert.equal(VORKEI_MANIFEST.short_name, 'VORKEI');
    assert.equal(VORKEI_MANIFEST.display, 'standalone');
    assert.equal(VORKEI_MANIFEST.orientation, 'any');
    assert.equal(VORKEI_MANIFEST.lang, 'sk');
    assert.equal(VORKEI_MANIFEST.theme_color, '#070708');
    assert.equal(VORKEI_MANIFEST.background_color, '#070708');
  });

  suite.test('All PNG icons exist and have exact required dimensions', () => {
    const expectedSizes: Array<[string, number, number]> = [
      ['public/icons/vorkei-32.png', 32, 32],
      ['public/icons/vorkei-180.png', 180, 180],
      ['public/images/zdielanie.png', 1200, 630],
      ...[...VORKEI_MANIFEST.icons, ...VORKEI_MANIFEST.screenshots].map(({ src, sizes }): [string, number, number] => {
        const [w, h] = sizes.split('x').map(Number);
        return [`public${src}`, w, h];
      }),
    ];
    for (const [rel, w, h] of expectedSizes) {
      const full = path.resolve(ROOT, rel);
      assert.ok(fs.existsSync(full), `Missing icon: ${rel}`);
      const dims = readPngDimensions(full);
      assert.equal(dims.width, w, `${rel} width expected ${w}, got ${dims.width}`);
      assert.equal(dims.height, h, `${rel} height expected ${h}, got ${dims.height}`);
    }

    const icons = VORKEI_MANIFEST.icons ?? [];
    const purposes = new Set(icons.map(i => i.purpose));
    assert.ok(purposes.has('any'));
    assert.ok(purposes.has('maskable'));
    for (const icon of icons) {
      assert.ok(!String(icon.purpose).includes(' '), `Icon purpose must not combine values: ${icon.purpose}`);
    }
  });

  suite.test('index.html contains theme-color and iOS standalone meta tags', () => {
    const html = readText('index.html');
    assert.ok(html.includes('name="theme-color"'), 'Missing theme-color meta tag');
    assert.ok(html.includes('content="#070708"'), 'Expected #070708 theme-color');
    assert.ok(html.includes('apple-mobile-web-app-capable'), 'Missing apple-mobile-web-app-capable');
    assert.ok(html.includes('apple-mobile-web-app-status-bar-style'), 'Missing apple-mobile-web-app-status-bar-style');
    assert.ok(html.includes('apple-touch-icon'), 'Missing apple-touch-icon link');
  });

  suite.test('F7: fonts are part of the app and hold every Slovak letter', () => {
    const css = readText('src/fonts/fonts.css');
    for (const place of ['index.html', 'src/index.css', 'src/fonts/fonts.css', 'server/securityHeaders.ts', 'vite.config.ts']) {
      assert.ok(!/fonts\.(googleapis|gstatic)/.test(readText(place)), `${place} still asks Google for fonts`);
    }
    const faces = css.split('@font-face').filter(face => face.includes('unicode-range'));
    for (const family of ['Plus Jakarta Sans', 'JetBrains Mono']) {
      const ranges = faces
        .filter(face => face.includes(`"${family}"`))
        .flatMap(face => [...face.matchAll(/U\+([0-9A-F]+)(?:-([0-9A-F]+))?/g)])
        .map(([, from, to]) => [parseInt(from, 16), parseInt(to ?? from, 16)]);
      for (const letter of 'áäčďéíĺľňóôŕšťúýžÁÄČĎÉÍĹĽŇÓÔŔŠŤÚÝŽ„“') {
        const code = letter.codePointAt(0)!;
        assert.ok(ranges.some(([from, to]) => code >= from && code <= to), `${family} has no „${letter}“`);
      }
    }
  });

  suite.test('F7: every device gets its own way to install', () => {
    const iPhone = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile Safari/604.1';
    const mac = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15';
    const chrome = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';
    assert.equal(installPlatform(iPhone, 5), 'iphone');
    assert.equal(installPlatform(mac, 5), 'ipad');
    assert.equal(installPlatform(mac, 0), 'mac-safari');
    assert.equal(installPlatform('Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 Chrome/140.0.0.0 Mobile Safari/537.36', 5), 'android');
    assert.equal(installPlatform(chrome, 0), 'desktop');
    assert.equal(installPlatform('Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0', 0), 'unsupported');
  });

  suite.test('vite.config.ts enforces NetworkOnly rules for API, OAuth, SSE and Firebase', () => {
    const cfg = readText('vite.config.ts');
    assert.ok(cfg.includes("handler: 'NetworkOnly'"), 'Expected NetworkOnly caching policy');
    assert.ok(cfg.includes('navigateFallbackDenylist'), 'Expected navigateFallbackDenylist');
    assert.ok(cfg.includes('/api/'), 'Expected /api/ excluded from caching');
    assert.ok(cfg.includes('/auth/'), 'Expected /auth/ excluded from caching');
    assert.ok(cfg.includes('firestore'), 'Expected Firestore excluded from SW cache');
    assert.ok(cfg.includes('identitytoolkit'), 'Expected Firebase Auth excluded from SW cache');
  });

  suite.test('Built dist/manifest.webmanifest and dist/sw.js obey security rules', () => {
    const distManifest = path.resolve(ROOT, 'dist/manifest.webmanifest');
    const distSw = path.resolve(ROOT, 'dist/sw.js');
    assert.ok(
      fs.existsSync(distManifest) && fs.existsSync(distSw),
      'Chýba produkčné zostavenie v dist/. Najprv spusti: npm run build',
    );
    const manifest = JSON.parse(fs.readFileSync(distManifest, 'utf8')) as Record<string, unknown>;
    assert.equal(manifest.name, 'VORKEI');
    assert.equal(manifest.theme_color, '#070708');
    assert.equal(manifest.background_color, '#070708');
    assert.equal(manifest.display, 'standalone');
    assert.equal(manifest.lang, 'sk');

    const sw = fs.readFileSync(distSw, 'utf8');
    assert.ok(!sw.includes('/images/') && !sw.includes('"images/'), 'Pictures for the installation must not be downloaded by everybody');
    assert.ok(!/self\.skipWaiting\(\)(?!\})/.test(sw.replace(/\{[^{}]*SKIP_WAITING[^{}]*\}/g, '')), 'A new version must wait for the person');
    assert.ok(sw.includes('NetworkOnly'), 'Expected NetworkOnly in generated dist/sw.js');
    assert.ok(sw.includes('/api/'), 'Expected /api/ guard in generated dist/sw.js');
    assert.ok(sw.includes('/auth/'), 'Expected /auth/ guard in generated dist/sw.js');
  });

  return suite.run();
}

if (isDirectRun(import.meta.url)) {
  void runPwaTests();
}

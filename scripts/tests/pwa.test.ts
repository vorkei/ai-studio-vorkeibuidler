import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { VORKEI_MANIFEST } from '../../vite.config';
import { ROOT, createSuite, isDirectRun, readPngDimensions, readText } from './helpers';

export async function runPwaTests() {
  const suite = createSuite('pwa');

  suite.test('VORKEI_MANIFEST matches standalone Slovak obsidian #070708 spec', () => {
    assert.equal(VORKEI_MANIFEST.name, 'VORKEI');
    assert.equal(VORKEI_MANIFEST.short_name, 'VORKEI');
    assert.equal(VORKEI_MANIFEST.display, 'standalone');
    assert.equal(VORKEI_MANIFEST.orientation, 'portrait-primary');
    assert.equal(VORKEI_MANIFEST.lang, 'sk');
    assert.equal(VORKEI_MANIFEST.theme_color, '#070708');
    assert.equal(VORKEI_MANIFEST.background_color, '#070708');
  });

  suite.test('All PNG icons exist and have exact required dimensions', () => {
    const expectedSizes: Array<[string, number, number]> = [
      ['public/icons/icon-192.png', 192, 192],
      ['public/icons/icon-512.png', 512, 512],
      ['public/icons/icon-maskable-512.png', 512, 512],
      ['public/icons/apple-touch-icon.png', 180, 180],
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

  suite.test('vite.config.ts enforces NetworkOnly rules for API, OAuth, SSE and Firebase', () => {
    const cfg = readText('vite.config.ts');
    assert.ok(cfg.includes("handler: 'NetworkOnly'"), 'Expected NetworkOnly caching policy');
    assert.ok(cfg.includes('navigateFallbackDenylist'), 'Expected navigateFallbackDenylist');
    assert.ok(cfg.includes('/api/'), 'Expected /api/ excluded from caching');
    assert.ok(cfg.includes('/auth/'), 'Expected /auth/ excluded from caching');
    assert.ok(cfg.includes('firestore'), 'Expected Firestore excluded from SW cache');
    assert.ok(cfg.includes('identitytoolkit'), 'Expected Firebase Auth excluded from SW cache');
  });

  suite.test('Built dist/manifest.webmanifest and dist/sw.js obey security rules when dist exists', () => {
    const distManifest = path.resolve(ROOT, 'dist/manifest.webmanifest');
    const distSw = path.resolve(ROOT, 'dist/sw.js');
    if (!fs.existsSync(distManifest) || !fs.existsSync(distSw)) {
      return; // Production build verification runs in final verification step.
    }
    const manifest = JSON.parse(fs.readFileSync(distManifest, 'utf8')) as Record<string, unknown>;
    assert.equal(manifest.name, 'VORKEI');
    assert.equal(manifest.theme_color, '#070708');
    assert.equal(manifest.background_color, '#070708');
    assert.equal(manifest.display, 'standalone');
    assert.equal(manifest.lang, 'sk');

    const sw = fs.readFileSync(distSw, 'utf8');
    assert.ok(sw.includes('NetworkOnly'), 'Expected NetworkOnly in generated dist/sw.js');
    assert.ok(sw.includes('/api/'), 'Expected /api/ guard in generated dist/sw.js');
    assert.ok(sw.includes('/auth/'), 'Expected /auth/ guard in generated dist/sw.js');
  });

  return suite.run();
}

if (isDirectRun(import.meta.url)) {
  void runPwaTests();
}

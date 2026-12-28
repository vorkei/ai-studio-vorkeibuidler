import { readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { expect, it } from 'vitest';
import { browserLaunchOptions } from '../../../tools/evals/browser';

it('uses the Playwright browser unless a path is given explicitly', () => {
  expect(browserLaunchOptions({})).toEqual({ headless: true, args: ['--no-sandbox'] });
  expect(browserLaunchOptions({ PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH: '' })).not.toHaveProperty('executablePath');
  expect(browserLaunchOptions({ PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH: '/opt/chrome' }).executablePath).toBe('/opt/chrome');
});

it('keeps machine-specific browser paths out of the eval tools', () => {
  const root = resolve(import.meta.dirname, '../../../tools/evals');
  const tools = readdirSync(root).filter(name => name.endsWith('.ts'));
  expect(tools.length).toBeGreaterThan(5);
  for (const name of tools) {
    const source = readFileSync(join(root, name), 'utf8');
    expect(source, name).not.toMatch(/\/Applications\/|Program Files|\/usr\/bin\/(?:google-)?chrom/);
    if (name !== 'browser.ts') expect(source, name).not.toMatch(/chromium\.launch/);
  }
});

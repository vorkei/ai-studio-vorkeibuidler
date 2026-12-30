import { expect, test } from '@playwright/test';
import { startSpoilingProxy, type Spoil } from '../scripts/tests/spoilingProxy.ts';
import { browserChecks } from '../scripts/smoke/browser.ts';
import { serveBuiltApp } from './support/built.ts';

test('smoke test: the browser part passes a good app and notices a broken one', async () => {
  test.setTimeout(120_000);
  const app = await serveBuiltApp();
  const proxy = await startSpoilingProxy(() => app.url);
  const states = async () => Object.fromEntries((await browserChecks({ origin: proxy.origin })).map(({ id, state }) => [id, state]));
  /** Adds code to the first page. The browser gets it uncompressed. */
  const pageWith = (code: string): Spoil => ({ path }, { headers, body }) => {
    if (path !== '/') return undefined;
    const { 'content-encoding': _encoding, ...rest } = headers;
    return { headers: rest, body: Buffer.from(body.toString().replace('</body>', `${code}</body>`)) };
  };
  try {
    expect(await states()).toEqual({ 'screen-390': 'ok', 'screen-1440': 'ok', offline: 'ok' });

    proxy.spoilWith(pageWith('<script>setTimeout(() => { throw new Error("pokazené"); })</script>'));
    expect(await states()).toEqual({ 'screen-390': 'fail', 'screen-1440': 'fail', offline: 'ok' });

    proxy.spoilWith(pageWith('<style>main { min-width: 900px }</style>'));
    expect(await states()).toEqual({ 'screen-390': 'fail', 'screen-1440': 'ok', offline: 'ok' });

    // A file that the page needs is missing after the deployment.
    proxy.spoilWith(({ path }) => (/vendor-react.*\.js$/.test(path) ? { status: 404 } : undefined));
    expect(await states()).toEqual({ 'screen-390': 'fail', 'screen-1440': 'fail', offline: 'fail' });
  } finally {
    proxy.close();
    await app.close();
  }
});

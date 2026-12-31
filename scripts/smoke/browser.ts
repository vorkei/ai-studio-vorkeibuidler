import { chromium, type Browser } from '@playwright/test';
import { must, runCheck, Unknown, Warn, type Result, type Target } from './checks.ts';

const SIZES = [
  { name: 'telefón', width: 390, height: 844 },
  { name: 'počítač', width: 1440, height: 900 },
];

async function openSignIn(browser: Browser, target: Target, size: (typeof SIZES)[number]) {
  const context = await browser.newContext({ viewport: { width: size.width, height: size.height }, serviceWorkers: 'allow' });
  const page = await context.newPage();
  const faults: string[] = [];
  const reported: string[] = [];
  page.on('pageerror', err => faults.push(err.message));
  page.on('console', message => {
    if (/\[Report Only\]|report-only/i.test(message.text())) reported.push(message.text());
  });
  page.on('response', res => {
    if (res.url().startsWith(`${target.origin}/`) && res.status() >= 400) faults.push(`${new URL(res.url()).pathname}: ${res.status()}`);
  });
  page.on('requestfailed', req => {
    if (req.url().startsWith(`${target.origin}/`)) faults.push(`${new URL(req.url()).pathname}: ${req.failure()?.errorText}`);
  });
  await page.goto(target.origin, { waitUntil: 'load' });
  // A slow network gets time, a page with a broken file does not get better by waiting.
  const signIn = page.getByRole('button', { name: /Google/ });
  await signIn.waitFor({ timeout: faults.length > 0 ? 5_000 : 30_000 }).catch(() => {
    throw new Error(`Tlačidlo na prihlásenie sa neukázalo. ${faults.join(' ')}`.trim());
  });
  return { context, page, faults, reported };
}

const firstLine = (err: unknown) => (err instanceof Error ? err.message : String(err)).split('\n')[0];

/** Opens the app as a stranger. Nobody signs in and nothing is sent to AI. */
export async function browserChecks(target: Target): Promise<Result[]> {
  let browser: Browser;
  try {
    browser = await chromium.launch();
  } catch (err) {
    const reason = new Unknown(`Prehliadač sa nespustil, nainštaluj ho cez npx playwright install chromium. ${firstLine(err)}`);
    return [await runCheck({ id: 'screen', name: 'Appka v prehliadači', run: () => Promise.reject(reason) }, target)];
  }
  const results: Result[] = [];
  try {
    for (const size of SIZES) {
      results.push(
        await runCheck(
          {
            id: `screen-${size.width}`,
            name: `Prihlasovacia obrazovka bez chýb (${size.name}, ${size.width} px)`,
            async run() {
              const { context, page, faults, reported } = await openSignIn(browser, target, size);
              try {
                // The page itself never scrolls sideways, so whatever sticks out is cut off.
                for (const part of [page.getByRole('heading', { level: 1 }), page.getByRole('button', { name: /Google/ })]) {
                  const box = await part.boundingBox();
                  must(box && box.x >= 0 && box.x + box.width <= size.width, 'Nadpis alebo tlačidlo presahuje cez okraj obrazovky.');
                }
                must(faults.length === 0, `Chyby na stránke: ${faults.join(' ')}`);
                if (reported.length > 0) throw new Warn(`Prehliadač hlási porušenie pravidiel obsahu: ${reported[0].slice(0, 200)}`);
              } finally {
                await context.close();
              }
            },
          },
          target,
        ),
      );
    }
    results.push(
      await runCheck(
        {
          id: 'offline',
          name: 'Po prvej návšteve sa appka otvorí aj bez internetu',
          async run() {
            const { context, page } = await openSignIn(browser, target, SIZES[0]);
            try {
              const ready = await page.evaluate(() =>
                Promise.race([
                  navigator.serviceWorker.ready.then(() => true),
                  new Promise<boolean>(resolve => setTimeout(resolve, 30_000, false)),
                ]),
              );
              must(ready, 'Service worker sa do 30 sekúnd nepripravil.');
              await context.setOffline(true);
              await page.reload().catch(err => {
                throw new Error(`Bez internetu sa appka neotvorila. ${firstLine(err)}`);
              });
              await page.getByText('Si bez pripojenia.').waitFor({ timeout: 15_000 });
            } finally {
              await context.close();
            }
          },
        },
        target,
      ),
    );
  } finally {
    await browser.close();
  }
  return results;
}

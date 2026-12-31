import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { createRequire } from 'node:module';
import type { Browser, BrowserContext, Page } from '@playwright/test';
import { createServer, type ViteDevServer } from 'vite';
import type { PreviewCheckResult } from '../../src/features/workspace/previewCheck.ts';
import { healthOf, type AppHealth } from '../../src/features/workspace/autoRepair.ts';
import { findLostParts } from '../../server/appStructure.ts';
import { App, CheckFailed } from './actions.ts';
import { askedNames, type EvalCase, type Step } from './cases.ts';

const AXE = fs.readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8');

/** The app may use only what is inside its own file. */
const POLICY =
  "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:";

export interface Measurement {
  /** One whole document that the server would accept. */
  complete: boolean;
  /** Errors in the console or in the code, in the preview and on its own page. */
  errors: string[];
  /** What the app's own preview check found between 360 and 1 280 px. */
  layout: string[];
  /** Why the main action does not work, or null when it does. */
  action: string | null;
  /** Parts that disappeared after an edit although nobody asked for it. */
  lost: string[];
  /** Serious and critical findings of axe. Counted separately, they do not decide about `ok`. */
  axe: string[];
  ok: boolean;
}

export const failedMeasurement = (reason: string): Measurement => ({
  complete: false,
  errors: [],
  layout: [],
  action: reason,
  lost: [],
  axe: [],
  ok: false,
});

export class Lab {
  private pages = new Map<string, string>();
  private count = 0;

  private constructor(
    private browser: Browser,
    private site: http.Server,
    private vite: ViteDevServer,
  ) {}

  /** Two local addresses: one plays the exported app, the other one holds the app's own preview check. */
  static async open(browser: Browser): Promise<Lab> {
    const vite = await createServer({
      configFile: false,
      root: process.cwd(),
      logLevel: 'error',
      appType: 'custom',
      optimizeDeps: { noDiscovery: true },
      server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    });
    const site = http.createServer((req, res) => {
      const html = lab.pages.get(req.url ?? '');
      if (html !== undefined) {
        res.writeHead(200, {
          'content-type': 'text/html; charset=utf-8',
          'content-security-policy': POLICY,
          'cache-control': 'no-store',
        });
        res.end(html);
      } else if (req.url === '/workshop') {
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
        res.end('<!doctype html><title>Kontrola</title><body></body>');
      } else if (req.url === '/favicon.ico') {
        res.writeHead(204).end();
      } else {
        vite.middlewares(req, res, () => res.writeHead(404).end());
      }
    });
    const lab = new Lab(browser, site, vite);
    await new Promise<void>(resolve => site.listen(0, '127.0.0.1', resolve));
    return lab;
  }

  async close(): Promise<void> {
    this.site.closeAllConnections();
    await new Promise(resolve => this.site.close(resolve));
    await this.vite.close();
  }

  private get address(): string {
    return `http://127.0.0.1:${(this.site.address() as AddressInfo).port}`;
  }

  /** `previous` is the version before the edit. */
  async measure(evalCase: EvalCase, step: Step, html: string, previous: string | null): Promise<Measurement> {
    const errors = new Set<string>();
    const context = await this.browser.newContext({
      locale: 'sk-SK',
      timezoneId: 'Europe/Bratislava',
      // Playwright's block adds its own script to every page, and that one fails in the sandbox.
      serviceWorkers: 'allow',
    });
    context.on('weberror', error => {
      const { message } = error.error();
      // The browser says this when the check changes the width; the app did nothing wrong.
      if (!message.startsWith('ResizeObserver loop')) errors.add(`chyba v kóde: ${message.slice(0, 200)}`);
    });
    context.on('console', message => {
      if (message.type() === 'error') errors.add(`konzola: ${message.text().slice(0, 200)}`);
    });
    try {
      const run = (this.count += 1);
      const layout = await this.checkLayout(context, html);
      const axe = await this.checkAccessibility(context, `/axe-${run}`, html);
      // The check itself breaks the stored data on purpose, and an app may write that to the console.
      const seen = [...errors];
      const action = await this.checkAction(context, `/app-${run}`, evalCase, step, html, previous);
      const crashed = [...errors].filter(error => error.startsWith('chyba v kóde') && !seen.includes(error));
      const lost = previous && step !== 'create' ? lostParts(evalCase, step, previous, html) : [];
      const all = [...seen, ...crashed];
      return {
        complete: true,
        errors: all,
        layout,
        action,
        lost,
        axe,
        ok: all.length === 0 && layout.length === 0 && action === null && lost.length === 0,
      };
    } finally {
      await context.close();
    }
  }

  /** What the app itself would find out about a new version, before it asks AI for a repair. */
  async health(html: string): Promise<AppHealth> {
    const context = await this.browser.newContext({ locale: 'sk-SK', serviceWorkers: 'allow' });
    try {
      return healthOf((await this.preview(context, html)).result);
    } finally {
      await context.close();
    }
  }

  private async preview(context: BrowserContext, html: string) {
    const page = await context.newPage();
    try {
      await page.goto(`${this.address}/workshop`);
      return await page.evaluate(async source => {
        const address = '/src/features/workspace/previewCheck.ts';
        const check = (await import(address)) as typeof import('../../src/features/workspace/previewCheck.ts');
        const found: PreviewCheckResult = await check.checkPreview(source);
        return { result: found, sentences: found.issues.map(check.describeIssue) };
      }, html);
    } finally {
      await page.close();
    }
  }

  private async checkLayout(context: BrowserContext, html: string): Promise<string[]> {
    const { result, sentences } = await this.preview(context, html);
    return result.status === 'not-tested' ? [`náhľad sa nedal skontrolovať: ${result.reason}`] : sentences;
  }

  private async checkAccessibility(context: BrowserContext, address: string, html: string): Promise<string[]> {
    const page = await this.openApp(context, address, html);
    try {
      await page.waitForTimeout(300);
      await page.evaluate(AXE);
      return await page.evaluate(async () => {
        const { axe } = window as unknown as { axe: typeof import('axe-core') };
        const { violations } = await axe.run(document, { resultTypes: ['violations'] });
        return violations
          .filter(rule => rule.impact === 'serious' || rule.impact === 'critical')
          .map(rule => `${rule.id} (${rule.nodes.length}×)`);
      });
    } finally {
      await page.close();
    }
  }

  private async checkAction(
    context: BrowserContext,
    address: string,
    evalCase: EvalCase,
    step: Step,
    html: string,
    previous: string | null,
  ): Promise<string | null> {
    const page = await this.openApp(context, address, html);
    // The preview in VORKEI does not show these windows, so an app that needs them does not work there.
    let browserWindow: string | null = null;
    page.on('dialog', dialog => {
      browserWindow ??= dialog.type();
      dialog.dismiss().catch(() => {});
    });
    const needsWindow = () => (browserWindow ? `appka otvára okno prehliadača ${browserWindow}(), ktoré náhľad nezobrazí` : null);
    try {
      const app = new App(page);
      const before = async (work: (app: App) => Promise<void>) => {
        if (!previous) throw new CheckFailed('chýba verzia pred úpravou');
        this.pages.set(address, previous);
        await page.evaluate(() => localStorage.clear());
        await app.reload();
        await work(app);
        this.pages.set(address, html);
        await app.reload();
      };
      const run = step === 'edit2' ? 'checkEdit2' : 'check';
      await evalCase[run]({ app, step, before });
      return needsWindow();
    } catch (err) {
      const window = needsWindow();
      if (window) return window;
      if (err instanceof CheckFailed) return err.message;
      return `kontrola sa nedokončila: ${err instanceof Error ? err.message.split('\n')[0].slice(0, 200) : 'neznáma chyba'}`;
    } finally {
      this.pages.delete(address);
      await page.close();
    }
  }

  private async openApp(context: BrowserContext, path: string, html: string): Promise<Page> {
    this.pages.set(path, html);
    const page = await context.newPage();
    await page.goto(this.address + path);
    return page;
  }
}

export function lostParts(evalCase: EvalCase, step: Step, previous: string, html: string): string[] {
  const lost = findLostParts(previous, html);
  if (!lost) return [];
  const allowed = step === 'edit2' ? (evalCase.mayDisappear ?? []) : [];
  // Ids are the app's own business; the names from the task are a promise to the person.
  const promised = new Set(askedNames(evalCase.create));
  return [
    ...lost.names.filter(name => promised.has(name) && !allowed.includes(name)).map(name => `zmizlo „${name}“`),
    ...lost.storageKeys.map(key => `appka už nečíta uložené dáta „${key}“`),
  ];
}

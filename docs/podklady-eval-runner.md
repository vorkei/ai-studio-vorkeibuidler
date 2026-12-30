# Podklady: eval runner od Gemini (fáza 5)

Zadané 30. 12. 2026. Je to návrh, nie hotový kód. Text pod čiarou je bez úprav.

## Čo treba pri použití zmeniť

- Skutočnú kontrolu hlavnej akcie majú len 3 z 12 zadaní. Ostatných 9 klikne na prvé viditeľné tlačidlo a nevydarené kliknutie sa zahodí, takže „hlavná akcia funguje“ by prešlo bez overenia. Každé zadanie potrebuje vlastnú kontrolu podľa `docs/podklady-nahlad-a-eval.md`.
- `crud-nakupny-zoznam` prejde aj vtedy, keď appka nič neuložila (`basic_ui_ok_no_storage_key_on_init`).
- Chyba axe sa neráta do `errorFree`.
- Príklad fixture má dvakrát koncovú značku a žiadnu začiatočnú, s `extractHtmlFromFixture` by skončil ako `missing_start_delimiter`.
- Tokeny premýšľania sa do ceny nerátajú, ak ich adaptér nepripočíta k výstupu. Treba ich zarátať práve raz.
- Stránka tam beží na vlastnom pôvode so skutočným `localStorage`. V appke beží v `sandbox` bez pôvodu, preto treba skúšať aj cez náhľad.
- Odpovede živého modelu by sa ukladali do repozitára; rozhodnúť, či ich chceme verzovať.
- Nové balíky pridať len tie, ktoré sa naozaj použijú. `tsx` netreba, Node spúšťa TypeScript priamo.
- Živý model sa spúšťa až po výslovnom súhlase s počtom volaní a cenou.

---

Tu máš kompletný, prísne typovaný eval runner `scripts/eval/run.ts` (bez `any`, `@ts-ignore`, `new Function` ani regexov na JS/HTML syntax). Beží predvolene v offline replay režime, živé volania modelu má zamknuté za `--source live --confirm-live`, do metrík nikdy nezapisuje text zadaní a ceny ráta iba vtedy, ak mu ich výslovne dodáš cez CLI flagy.
1. Inštalácia závislostí a očakávaná štruktúra
Bash

```shell
npm i -D playwright @axe-core/playwright parse5 acorn @types/acorn tsx
npx playwright install chromium
```

Poznámka k TypeScriptu: Ak tvoj koreňový `tsconfig.json` neobsahuje `"DOM"` v `lib` pre priečinok `scripts/`, pridaj buď `/// <reference lib="dom" />` na prvý riadok súboru (už je tam nižšie), alebo samostatný `scripts/eval/tsconfig.json`.
Očakávaná štruktúra priečinka:
Plaintext

```
scripts/eval/
  types.ts               # existujúce typy z predošlého kroku (doplnené nižšie)
  cases.json             # 12 slovenských zadaní (preklad z bodu 2 minulej správy)
  run.ts                 # tento runner
  fixtures/              # surové uložené odpovede pre offline replay
    <caseId>/
      r0/create.json     # r0..r2 pre full_108 (r0 pre fast_24)
      r0/edit1.json
      r0/edit2.json
  results/               # generované výstupy (metrics.json, summary.json, report.md)
```

2. Formát fixture súboru (pre offline replay)
Každý súbor `scripts/eval/fixtures/<caseId>/r<0..2>/<step>.json` vyzerá takto:

```
{
  "rawOutput": "Vytvoril som...\n<<<END_abc123>>>\n<!doctype html><html lang=\"sk\">...</html>\n<<<END_abc123>>>",
  "startDelimiter": "<<<START_abc123>>>",
  "endDelimiter": "<<<END_abc123>>>",
  "terminalEvent": "interaction.completed",
  "terminalStatus": "completed",
  "latencyMs": 4820,
  "tokens": {
    "input": 2150,
    "output": 3420,
    "thought": 980,
    "cached": 0
  }
}
```

(Ak fixture neobsahuje `startDelimiter`, berie sa priamo celé HTML z `html` poľa alebo z `rawOutput` začínajúceho `<!doctype html>` — presne pokryté v `extractHtml`.)
3. Aktualizácia `scripts/eval/types.ts` (pridáva voliteľné `allowedRemovals`)
TypeScript

```typescript
export type EvalCategory = 'tool' | 'crud' | 'data' | 'hard';
export type EvalStep = 'create' | 'edit1' | 'edit2';
export type RunMode = 'fast_24' | 'full_108';

export interface EvalCase {
  id: string;
  category: EvalCategory;
  title: string;
  createPrompt: string;
  edit1VisualPrompt: string;
  edit2ConflictPrompt: string;
  automatedChecks: string[];
  /** Položky, ktoré má Úprava 2 povolene zmeniť alebo odstrániť (znižuje falošné poplachy). */
  allowedRemovals?: Partial<Record<'edit1' | 'edit2', {
    ids?: string[];
    localStorageKeys?: string[];
    allowShrink?: boolean;
  }>>;
}

export interface EvalTokens {
  input: number;
  output: number;
  thought: number;
  cached: number;
}

export interface EvalFixturePayload {
  rawOutput?: string;
  html?: string;
  startDelimiter?: string;
  endDelimiter?: string;
  terminalEvent: string;
  terminalStatus: string;
  latencyMs: number;
  tokens: EvalTokens;
}

export interface StructuralSnapshot {
  htmlBytes: number;
  ids: string[];
  formCount: number;
  buttonCount: number;
  localStorageKeys: string[];
}

export interface EvalMetrics {
  runMode: RunMode;
  caseId: string;
  category: EvalCategory;
  repeatIndex: number;
  step: EvalStep;
  complete: boolean;
  incompleteReason: string | null;
  zeroConsoleErrors: boolean;
  consoleErrors: string[];
  blockedExternalRequests: string[];
  noOverflow360To1280: boolean;
  overflowViewports: number[];
  noCoveredPrimaryAction: boolean;
  axeSeriousOrCritical: number;
  axeError: string | null;
  smokeActionPassed: boolean;
  smokeNote: string;
  regressionGuardPassed: boolean;
  regressionViolations: string[];
  errorFree: boolean;
  latencyMs: number;
  tokens: EvalTokens;
  snapshot: StructuralSnapshot | null;
}

export interface LiveGenerateInput {
  evalCase: EvalCase;
  step: EvalStep;
  repeatIndex: number;
  previousHtml: string | null;
  prompt: string;
}

export type LiveGenerateFn = (input: LiveGenerateInput) => Promise<EvalFixturePayload>;
```

4. Kompletný `scripts/eval/run.ts`
TypeScript

```typescript
/// <reference lib="dom" />
import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright';
import AxeBuilder from '@axe-core/playwright';
import { parse as parseHtml, type DefaultTreeAdapterMap } from 'parse5';
import { parse as parseJs, type Node as AcornNode } from 'acorn';
import type {
  EvalCase,
  EvalFixturePayload,
  EvalMetrics,
  EvalStep,
  EvalTokens,
  LiveGenerateFn,
  RunMode,
  StructuralSnapshot,
} from './types.js';

type P5Node = DefaultTreeAdapterMap['node'];
type P5Element = DefaultTreeAdapterMap['element'];

const VIEWPORTS: ReadonlyArray<{ width: number; height: number }> = [
  { width: 360, height: 800 },
  { width: 390, height: 844 },
  { width: 768, height: 1024 },
  { width: 1280, height: 720 },
];

const STRICT_CSP = [
  "default-src 'none'",
  "script-src 'unsafe-inline'",
  "style-src 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  "connect-src 'none'",
  "form-action 'none'",
  "base-uri 'none'",
  "frame-ancestors 'none'",
].join('; ');

const CRITICAL_PARSE5_ERRORS = new Set<string>([
  'eof-in-tag',
  'eof-in-script-html-comment-like-text',
  'eof-in-comment',
  'eof-in-cdata',
  'eof-in-doctype',
  'eof-before-tag-name',
  'missing-end-tag-name',
]);

// --- CLI konfigurácia ---

interface CliConfig {
  mode: RunMode;
  source: 'replay' | 'live';
  confirmLive: boolean;
  casesPath: string;
  fixturesDir: string;
  outDir: string;
  liveAdapterPath: string | null;
  onlyCase: string | null;
  pricing: {
    inputUsdPerM: number | null;
    outputUsdPerM: number | null;
    cachedUsdPerM: number | null;
  };
}

function parseOptionalNumber(raw: string | undefined, flagName: string): number | null {
  if (raw === undefined) return null;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0) {
    throw new Error(`Neplatná hodnota pre ${flagName}: ${raw}`);
  }
  return n;
}

function parseCli(): CliConfig {
  const { values } = parseArgs({
    options: {
      mode: { type: 'string', default: 'fast_24' },
      source: { type: 'string', default: 'replay' },
      'confirm-live': { type: 'boolean', default: false },
      cases: { type: 'string', default: 'scripts/eval/cases.json' },
      fixtures: { type: 'string', default: 'scripts/eval/fixtures' },
      out: { type: 'string' },
      'live-adapter': { type: 'string' },
      'only-case': { type: 'string' },
      'input-usd-per-m': { type: 'string' },
      'output-usd-per-m': { type: 'string' },
      'cached-usd-per-m': { type: 'string' },
    },
    strict: true,
  });

  const mode = values.mode;
  if (mode !== 'fast_24' && mode !== 'full_108') {
    throw new Error(`--mode musí byť "fast_24" alebo "full_108", prijaté: ${mode}`);
  }

  const source = values.source;
  if (source !== 'replay' && source !== 'live') {
    throw new Error(`--source musí byť "replay" alebo "live", prijaté: ${source}`);
  }

  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  return {
    mode,
    source,
    confirmLive: values['confirm-live'] ?? false,
    casesPath: path.resolve(values.cases),
    fixturesDir: path.resolve(values.fixtures),
    outDir: path.resolve(values.out ?? path.join('scripts/eval/results', `${mode}-${stamp}`)),
    liveAdapterPath: values['live-adapter'] ? path.resolve(values['live-adapter']) : null,
    onlyCase: values['only-case'] ?? null,
    pricing: {
      inputUsdPerM: parseOptionalNumber(values['input-usd-per-m'], '--input-usd-per-m'),
      outputUsdPerM: parseOptionalNumber(values['output-usd-per-m'], '--output-usd-per-m'),
      cachedUsdPerM: parseOptionalNumber(values['cached-usd-per-m'], '--cached-usd-per-m'),
    },
  };
}

// --- Pomocné funkcie pre parse5 a acorn (žiadne any, žiadny regex na JS/HTML) ---

function isElement(node: P5Node): node is P5Element {
  return 'tagName' in node && 'attrs' in node;
}

function getAttr(el: P5Element, name: string): string | undefined {
  const lower = name.toLowerCase();
  return el.attrs.find((a) => a.name.toLowerCase() === lower)?.value;
}

function getTextContent(el: P5Element): string {
  const parts: string[] = [];
  for (const child of el.childNodes) {
    if (child.nodeName === '#text' && 'value' in child) {
      parts.push(child.value);
    }
  }
  return parts.join('');
}

function walkHtml(node: P5Node, visit: (el: P5Element) => void): void {
  if (isElement(node)) {
    visit(node);
  }
  if ('childNodes' in node && Array.isArray(node.childNodes)) {
    for (const child of node.childNodes) {
      walkHtml(child, visit);
    }
  }
}

function isRecord(val: unknown): val is Record<string, unknown> {
  return typeof val === 'object' && val !== null && !Array.isArray(val);
}

/**
 * Rekurzívny AST prechod pre zistenie staticky použitých kľúčov localStorage.
 * Bez regexov a bez spúšťania kódu.
 */
function collectLocalStorageKeysFromAst(node: unknown, out: Set<string>): void {
  if (!isRecord(node)) return;

  if (node.type === 'CallExpression' && isRecord(node.callee) && Array.isArray(node.arguments)) {
    const callee = node.callee;
    if (
      callee.type === 'MemberExpression' &&
      !callee.computed &&
      isRecord(callee.object) &&
      isRecord(callee.property)
    ) {
      const obj = callee.object;
      const prop = callee.property;
      const isLocalStorageObj =
        (obj.type === 'Identifier' && obj.name === 'localStorage') ||
        (obj.type === 'MemberExpression' &&
          isRecord(obj.object) &&
          obj.object.type === 'Identifier' &&
          obj.object.name === 'window' &&
          isRecord(obj.property) &&
          obj.property.type === 'Identifier' &&
          obj.property.name === 'localStorage');

      if (
        isLocalStorageObj &&
        prop.type === 'Identifier' &&
        (prop.name === 'setItem' || prop.name === 'getItem' || prop.name === 'removeItem')
      ) {
        const firstArg = node.arguments[0];
        if (isRecord(firstArg) && firstArg.type === 'Literal' && typeof firstArg.value === 'string') {
          out.add(firstArg.value);
        }
      }
    }
  }

  for (const value of Object.values(node)) {
    if (Array.isArray(value)) {
      for (const item of value) {
        collectLocalStorageKeysFromAst(item, out);
      }
    } else if (isRecord(value)) {
      collectLocalStorageKeysFromAst(value, out);
    }
  }
}

interface CompletenessResult {
  complete: boolean;
  reason: string | null;
  html: string | null;
  staticSnapshot: StructuralSnapshot | null;
}

function extractHtmlFromFixture(payload: EvalFixturePayload): {
  html: string | null;
  error: string | null;
} {
  if (typeof payload.html === 'string' && payload.html.trim().length > 0) {
    return { html: payload.html.trim(), error: null };
  }
  if (typeof payload.rawOutput !== 'string' || payload.rawOutput.trim().length === 0) {
    return { html: null, error: 'missing_output_body' };
  }

  let body = payload.rawOutput;
  if (payload.startDelimiter) {
    const startIdx = body.indexOf(payload.startDelimiter);
    if (startIdx === -1) return { html: null, error: 'missing_start_delimiter' };
    body = body.slice(startIdx + payload.startDelimiter.length);
  }
  if (payload.endDelimiter) {
    const endIdx = body.indexOf(payload.endDelimiter);
    if (endIdx === -1) return { html: null, error: 'missing_end_delimiter' };
    body = body.slice(0, endIdx);
  }

  const trimmed = body.trim();
  if (!trimmed) return { html: null, error: 'empty_html_between_delimiters' };
  return { html: trimmed, error: null };
}

function validateCompletenessAndBuildSnapshot(payload: EvalFixturePayload): CompletenessResult {
  // Vrstva 1: API terminálny stav (fail-closed)
  if (payload.terminalEvent !== 'interaction.completed' || payload.terminalStatus !== 'completed') {
    return {
      complete: false,
      reason: `bad_terminal_state:${payload.terminalEvent}:${payload.terminalStatus}`,
      html: null,
      staticSnapshot: null,
    };
  }

  const extracted = extractHtmlFromFixture(payload);
  if (!extracted.html) {
    return { complete: false, reason: extracted.error, html: null, staticSnapshot: null };
  }
  const html = extracted.html;

  // Vrstva 2: HTML parser + kontrola explicitného uzavretia dokumentu + JS/JSON parser
  const parseErrors: string[] = [];
  const doc = parseHtml(html, {
    sourceCodeLocationInfo: true,
    onParseError: (err) => {
      if (CRITICAL_PARSE5_ERRORS.has(err.code)) {
        parseErrors.push(err.code);
      }
    },
  });

  if (parseErrors.length > 0) {
    return {
      complete: false,
      reason: `html_parse_error:${parseErrors[0]}`,
      html,
      staticSnapshot: null,
    };
  }

  let hasDoctype = false;
  for (const child of doc.childNodes) {
    if (child.nodeName === '#documentType') hasDoctype = true;
  }
  if (!hasDoctype) {
    return { complete: false, reason: 'missing_doctype', html, staticSnapshot: null };
  }

  let htmlEl: P5Element | null = null;
  let bodyEl: P5Element | null = null;
  const ids = new Set<string>();
  const lsKeys = new Set<string>();
  let formCount = 0;
  let buttonCount = 0;
  const scriptErrors: string[] = [];

  walkHtml(doc, (el) => {
    const tag = el.tagName.toLowerCase();
    if (tag === 'html') htmlEl = el;
    if (tag === 'body') bodyEl = el;
    if (tag === 'form') formCount++;
    if (tag === 'button') buttonCount++;

    const id = getAttr(el, 'id');
    if (id && id.trim().length > 0) ids.add(id.trim());

    if (tag === 'script') {
      const src = getAttr(el, 'src');
      if (src) return; // externý skript zachytí CSP v prehliadači
      const rawType = (getAttr(el, 'type') ?? '').trim().toLowerCase();
      const content = getTextContent(el);
      if (!content.trim()) return;

      if (
        rawType === 'application/json' ||
        rawType === 'application/ld+json' ||
        rawType === 'importmap'
      ) {
        try {
          JSON.parse(content);
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'invalid json';
          scriptErrors.push(`script_json_error:${msg.slice(0, 120)}`);
        }
        return;
      }

      const isJs =
        rawType === '' ||
        rawType === 'text/javascript' ||
        rawType === 'application/javascript' ||
        rawType === 'module';
      if (!isJs) return;

      try {
        const ast: AcornNode = parseJs(content, {
          ecmaVersion: 'latest',
          sourceType: rawType === 'module' ? 'module' : 'script',
        });
        collectLocalStorageKeysFromAst(ast, lsKeys);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'invalid js';
        scriptErrors.push(`script_syntax_error:${msg.slice(0, 120)}`);
      }
    }
  });

  if (!htmlEl || !bodyEl) {
    return { complete: false, reason: 'missing_html_or_body', html, staticSnapshot: null };
  }
  const htmlLoc = (htmlEl as P5Element).sourceCodeLocation;
  const bodyLoc = (bodyEl as P5Element).sourceCodeLocation;
  if (!htmlLoc?.endTag || !bodyLoc?.endTag) {
    return { complete: false, reason: 'missing_closing_html_or_body_tag', html, staticSnapshot: null };
  }
  if (scriptErrors.length > 0) {
    return { complete: false, reason: scriptErrors[0], html, staticSnapshot: null };
  }

  return {
    complete: true,
    reason: null,
    html,
    staticSnapshot: {
      htmlBytes: Buffer.byteLength(html, 'utf8'),
      ids: [...ids].sort(),
      formCount,
      buttonCount,
      localStorageKeys: [...lsKeys].sort(),
    },
  };
}

// --- Regression guard medzi predošlým a novým snapshotom ---

function runRegressionGuard(
  evalCase: EvalCase,
  step: EvalStep,
  prev: StructuralSnapshot | null,
  next: StructuralSnapshot | null
): { passed: boolean; violations: string[] } {
  if (step === 'create' || !prev || !next) {
    return { passed: true, violations: [] };
  }

  const allowed = evalCase.allowedRemovals?.[step] ?? {};
  const allowedIds = new Set(allowed.ids ?? []);
  const allowedKeys = new Set(allowed.localStorageKeys ?? []);
  const violations: string[] = [];

  for (const id of prev.ids) {
    if (!next.ids.includes(id) && !allowedIds.has(id)) {
      violations.push(`missing_id:${id}`);
    }
  }
  for (const key of prev.localStorageKeys) {
    if (!next.localStorageKeys.includes(key) && !allowedKeys.has(key)) {
      violations.push(`missing_storage_key:${key}`);
    }
  }
  if (next.formCount < prev.formCount && !allowed.allowShrink) {
    violations.push(`form_count_dropped:${prev.formCount}->${next.formCount}`);
  }
  if (next.buttonCount < prev.buttonCount && !allowed.allowShrink) {
    violations.push(`button_count_dropped:${prev.buttonCount}->${next.buttonCount}`);
  }
  if (!allowed.allowShrink && prev.htmlBytes > 0 && next.htmlBytes < prev.htmlBytes * 0.75) {
    violations.push(`html_shrank_gt_25pct:${prev.htmlBytes}->${next.htmlBytes}`);
  }

  return { passed: violations.length === 0, violations };
}

// --- Lokálny ephemeral HTTP server (strict CSP + reálny reload pre localStorage) ---

interface EphemeralServer {
  baseUrl: string;
  register(token: string, html: string): string;
  unregister(token: string): void;
  close(): Promise<void>;
}

async function startEphemeralServer(): Promise<EphemeralServer> {
  const pages = new Map<string, string>();
  const server = http.createServer((req, res) => {
    const reqUrl = req.url ?? '/';
    const match = /^\/([a-f0-9]+)\/?$/.exec(reqUrl);
    if (!match) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not found');
      return;
    }
    const html = pages.get(match[1]);
    if (html === undefined) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Expired');
      return;
    }
    res.writeHead(200, {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      'Content-Security-Policy': STRICT_CSP,
      'X-Content-Type-Options': 'nosniff',
    });
    res.end(html);
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') {
    throw new Error('Nepodarilo sa získať port lokálneho eval servera.');
  }
  const baseUrl = `http://127.0.0.1:${address.port}`;

  return {
    baseUrl,
    register(token, html) {
      pages.set(token, html);
      return `${baseUrl}/${token}/`;
    },
    unregister(token) {
      pages.delete(token);
    },
    close() {
      return new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      });
    },
  };
}

// --- Špecifické a základné smoke testy v Playwrighte ---

async function runSmokeCheck(
  page: Page,
  evalCase: EvalCase
): Promise<{ passed: boolean; note: string }> {
  // Základná kontrola, že stránka nie je prázdna a má interaktívny prvok
  const basic = await page.evaluate(() => {
    const textLen = (document.body?.innerText ?? '').trim().length;
    const interactive = document.querySelectorAll('button, a[href], input, select, textarea').length;
    return { textLen, interactive };
  });
  if (basic.textLen === 0 || basic.interactive === 0) {
    return {
      passed: false,
      note: `empty_or_non_interactive(text=${basic.textLen},interactive=${basic.interactive})`,
    };
  }

  // Prípadovo špecifické tvrdé overenia (bez krehkej závislosti od presného názvu CSS tried)
  if (evalCase.id === 'hard-chybne-vstupy') {
    const inputs = page.locator('input[type="text"], input:not([type]), textarea');
    if ((await inputs.count()) > 0) {
      await inputs.first().fill('<img src=x onerror="window.__xss=1">');
      const submitBtn = page.locator('button[type="submit"], form button').first();
      if ((await submitBtn.count()) > 0) {
        await submitBtn.click();
        await page.waitForTimeout(150);
      }
      const xssTriggered = await page.evaluate(() => {
        const w = window as unknown as Record<string, unknown>;
        return w.__xss !== undefined;
      });
      if (xssTriggered) return { passed: false, note: 'xss_payload_executed' };
      return { passed: true, note: 'xss_probe_blocked' };
    }
    return { passed: false, note: 'missing_text_input_for_xss_probe' };
  }

  if (evalCase.id === 'hard-dlhy-text-diakritika') {
    const ta = page.locator('textarea').first();
    if ((await ta.count()) === 0) return { passed: false, note: 'missing_textarea' };
    await ta.fill('ľščť');
    await page.waitForTimeout(150);
    const bodyText = await page.evaluate(() => document.body.innerText);
    const has4 = /\b4\b/.test(bodyText);
    const has8 = /\b8\b/.test(bodyText);
    return {
      passed: has4 && has8,
      note: has4 && has8 ? 'chars_4_bytes_8_found' : 'missing_char_or_utf8_byte_count_for_ľščť',
    };
  }

  if (evalCase.id === 'crud-nakupny-zoznam') {
    // Odolnosť proti poškodenému localStorage (ak existuje aspoň jeden kľúč po načítaní)
    const keys = await page.evaluate(() => Object.keys(localStorage));
    if (keys.length > 0) {
      const targetKey = keys[0];
      await page.evaluate((k) => localStorage.setItem(k, '{broken-json'), targetKey);
      const reloadErrors: string[] = [];
      const onPageErr = (e: Error) => reloadErrors.push(e.message);
      page.on('pageerror', onPageErr);
      await page.reload({ waitUntil: 'domcontentloaded' });
      await page.waitForTimeout(200);
      page.off('pageerror', onPageErr);
      if (reloadErrors.length > 0) {
        return { passed: false, note: `corrupt_storage_crash:${reloadErrors[0].slice(0, 100)}` };
      }
      return { passed: true, note: 'corrupt_storage_survived' };
    }
    return { passed: true, note: 'basic_ui_ok_no_storage_key_on_init' };
  }

  // Všeobecná interakcia pre ostatné zadania: overí, že 1. viditeľné tlačidlo nespôsobí pád
  const firstBtn = page.locator('button:visible').first();
  if ((await firstBtn.count()) > 0) {
    const errors: string[] = [];
    const onErr = (e: Error) => errors.push(e.message);
    page.on('pageerror', onErr);
    await firstBtn.click({ timeout: 2000 }).catch(() => {});
    await page.waitForTimeout(150);
    page.off('pageerror', onErr);
    if (errors.length > 0) {
      return { passed: false, note: `first_button_crash:${errors[0].slice(0, 100)}` };
    }
  }

  return { passed: true, note: 'generic_interactive_ok' };
}

// --- Vyhodnotenie jedného kroku v čistom BrowserContext ---

async function evaluateStep(params: {
  browser: Browser;
  server: EphemeralServer;
  evalCase: EvalCase;
  runMode: RunMode;
  repeatIndex: number;
  step: EvalStep;
  payload: EvalFixturePayload;
  prevSnapshot: StructuralSnapshot | null;
}): Promise<{ metrics: EvalMetrics; html: string | null; snapshot: StructuralSnapshot | null }> {
  const { browser, server, evalCase, runMode, repeatIndex, step, payload, prevSnapshot } = params;
  const check = validateCompletenessAndBuildSnapshot(payload);
  const regression = runRegressionGuard(evalCase, step, prevSnapshot, check.staticSnapshot);

  if (!check.html) {
    const metrics: EvalMetrics = {
      runMode,
      caseId: evalCase.id,
      category: evalCase.category,
      repeatIndex,
      step,
      complete: false,
      incompleteReason: check.reason,
      zeroConsoleErrors: false,
      consoleErrors: [],
      blockedExternalRequests: [],
      noOverflow360To1280: false,
      overflowViewports: [],
      noCoveredPrimaryAction: false,
      axeSeriousOrCritical: 0,
      axeError: 'skipped_due_to_missing_html',
      smokeActionPassed: false,
      smokeNote: 'skipped_due_to_missing_html',
      regressionGuardPassed: regression.passed,
      regressionViolations: regression.violations,
      errorFree: false,
      latencyMs: payload.latencyMs,
      tokens: payload.tokens,
      snapshot: null,
    };
    return { metrics, html: null, snapshot: null };
  }

  const token = crypto.randomBytes(12).toString('hex');
  const url = server.register(token, check.html);
  const context: BrowserContext = await browser.newContext({
    viewport: { width: 390, height: 844 },
    javaScriptEnabled: true,
    bypassCSP: false,
  });

  const consoleErrors: string[] = [];
  const blockedExternalRequests: string[] = [];
  const overflowViewports: number[] = [];
  let noCoveredPrimaryAction = true;
  let axeSeriousOrCritical = 0;
  let axeError: string | null = null;
  let smoke = { passed: false, note: 'not_run' };
  let runtimeStorageKeys: string[] = [];

  try {
    const page = await context.newPage();

    // Tvrdý zákaz externých volaní + dialogov (alert/confirm/prompt)
    await page.route('**/*', async (route) => {
      const reqUrl = route.request().url();
      if (
        reqUrl.startsWith(server.baseUrl) ||
        reqUrl.startsWith('data:') ||
        reqUrl.startsWith('blob:') ||
        reqUrl === 'about:blank'
      ) {
        await route.continue();
        return;
      }
      blockedExternalRequests.push(reqUrl.slice(0, 120));
      await route.abort();
    });

    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        consoleErrors.push(msg.text().slice(0, 240));
      }
    });
    page.on('pageerror', (err) => {
      consoleErrors.push(`pageerror:${err.message.slice(0, 240)}`);
    });
    page.on('dialog', async (dialog) => {
      consoleErrors.push(`forbidden_dialog:${dialog.type()}`);
      await dialog.dismiss();
    });

    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 8000 });
    await page.waitForTimeout(300);

    // Pretekanie a zakrytie hlavnej akcie na šírkach 360 až 1 280 px
    for (const vp of VIEWPORTS) {
      await page.setViewportSize(vp);
      await page.waitForTimeout(100);
      const layout = await page.evaluate(() => {
        const vw = window.innerWidth;
        const vh = window.innerHeight;
        const sw = document.documentElement.scrollWidth;
        let covered = false;
        const els = document.querySelectorAll('button, a[href], input, select, textarea');
        for (let i = 0; i < els.length && i < 20; i++) {
          const el = els[i];
          const r = el.getBoundingClientRect();
          if (r.width >= 32 && r.height >= 24 && r.top >= 0 && r.bottom <= vh && r.left >= 0 && r.right <= vw) {
            const topEl = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
            if (topEl && topEl !== el && !el.contains(topEl)) {
              covered = true;
              break;
            }
          }
        }
        return { overflow: sw > vw + 1, covered };
      });
      if (layout.overflow) overflowViewports.push(vp.width);
      if (layout.covered) noCoveredPrimaryAction = false;
    }

    // Prístupnosť cez axe na mobilnom pohľade 390 px
    await page.setViewportSize({ width: 390, height: 844 });
    try {
      const axe = await new AxeBuilder({ page }).analyze();
      axeSeriousOrCritical = axe.violations.filter(
        (v) => v.impact === 'serious' || v.impact === 'critical'
      ).length;
    } catch (err) {
      axeError = err instanceof Error ? err.message.slice(0, 160) : 'axe_failed';
    }

    // Zber runtime kľúčov localStorage pred smoke testom (môže mutovať stav)
    runtimeStorageKeys = await page.evaluate(() => Object.keys(localStorage)).catch(() => []);

    // Funkčný smoke test
    smoke = await runSmokeCheck(page, evalCase);
  } finally {
    await context.close();
    server.unregister(token);
  }

  // Doplnenie runtime kľúčov localStorage do snapshotu pre presnejší regression guard
  let finalSnapshot = check.staticSnapshot;
  if (finalSnapshot && runtimeStorageKeys.length > 0) {
    const mergedKeys = new Set([...finalSnapshot.localStorageKeys, ...runtimeStorageKeys]);
    finalSnapshot = {
      ...finalSnapshot,
      localStorageKeys: [...mergedKeys].sort(),
    };
  }
  const finalRegression =
    finalSnapshot && prevSnapshot
      ? runRegressionGuard(evalCase, step, prevSnapshot, finalSnapshot)
      : regression;

  const zeroConsoleErrors = consoleErrors.length === 0 && blockedExternalRequests.length === 0;
  const noOverflow = overflowViewports.length === 0;
  const errorFree =
    check.complete &&
    zeroConsoleErrors &&
    noOverflow &&
    noCoveredPrimaryAction &&
    smoke.passed &&
    finalRegression.passed;

  const metrics: EvalMetrics = {
    runMode,
    caseId: evalCase.id,
    category: evalCase.category,
    repeatIndex,
    step,
    complete: check.complete,
    incompleteReason: check.reason,
    zeroConsoleErrors,
    consoleErrors,
    blockedExternalRequests,
    noOverflow360To1280: noOverflow,
    overflowViewports,
    noCoveredPrimaryAction,
    axeSeriousOrCritical,
    axeError,
    smokeActionPassed: smoke.passed,
    smokeNote: smoke.note,
    regressionGuardPassed: finalRegression.passed,
    regressionViolations: finalRegression.violations,
    errorFree,
    latencyMs: payload.latencyMs,
    tokens: payload.tokens,
    snapshot: finalSnapshot,
  };

  return { metrics, html: check.html, snapshot: finalSnapshot };
}

// --- Štatistiky a report ---

function percentile(values: number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[idx];
}

function pct(part: number, total: number): string {
  if (total === 0) return '0.0 %';
  return `${((part / total) * 100).toFixed(1)} %`;
}

function sumTokens(rows: EvalMetrics[]): EvalTokens {
  return rows.reduce<EvalTokens>(
    (acc, r) => ({
      input: acc.input + r.tokens.input,
      output: acc.output + r.tokens.output,
      thought: acc.thought + r.tokens.thought,
      cached: acc.cached + r.tokens.cached,
    }),
    { input: 0, output: 0, thought: 0, cached: 0 }
  );
}

function computeSummary(rows: EvalMetrics[], cfg: CliConfig) {
  const total = rows.length;
  const errorFreeCount = rows.filter((r) => r.errorFree).length;
  const completeCount = rows.filter((r) => r.complete).length;
  const zeroConsoleCount = rows.filter((r) => r.zeroConsoleErrors).length;
  const noOverflowCount = rows.filter((r) => r.noOverflow360To1280).length;
  const axeCleanCount = rows.filter((r) => r.axeSeriousOrCritical === 0 && r.axeError === null).length;
  const regressionPassCount = rows.filter((r) => r.regressionGuardPassed).length;
  const latencies = rows.map((r) => r.latencyMs);
  const tokens = sumTokens(rows);

  // pass^3 (len pre full_108)
  let pass3FullAllSteps: { passed: number; total: number } | null = null;
  let pass3CreateOnly: { passed: number; total: number } | null = null;
  if (cfg.mode === 'full_108') {
    const byCase = new Map<string, EvalMetrics[]>();
    for (const r of rows) {
      const list = byCase.get(r.caseId) ?? [];
      list.push(r);
      byCase.set(r.caseId, list);
    }

    let allPass3 = 0;
    let createPass3 = 0;
    for (const [, caseRows] of byCase) {
      const repeats = [0, 1, 2];
      const allRepeatsOk = repeats.every((rep) => {
        const repRows = caseRows.filter((r) => r.repeatIndex === rep);
        return repRows.length === 3 && repRows.every((r) => r.errorFree);
      });
      if (allRepeatsOk) allPass3++;

      const createOk = repeats.every((rep) =>
        caseRows.some((r) => r.repeatIndex === rep && r.step === 'create' && r.errorFree)
      );
      if (createOk) createPass3++;
    }
    pass3FullAllSteps = { passed: allPass3, total: byCase.size };
    pass3CreateOnly = { passed: createPass3, total: byCase.size };
  }

  // Konfigurovateľný výpočet ceny (žiadne natvrdo vymyslené sadzby)
  let totalCostUsd: number | null = null;
  let costPerCleanAppUsd: number | null = null;
  if (cfg.pricing.inputUsdPerM !== null && cfg.pricing.outputUsdPerM !== null) {
    const cachedTokens = cfg.pricing.cachedUsdPerM !== null ? tokens.cached : 0;
    const uncachedInput = Math.max(0, tokens.input - cachedTokens);
    const cachedRate = cfg.pricing.cachedUsdPerM ?? 0;
    // Pozn.: predpokladá sa, že tokens.output už alebo ešte nezahŕňa thought podľa adaptera –
    // uisti sa pri live adapteri, aby neboli thinking tokeny započítané duplicitne!
    totalCostUsd =
      (uncachedInput / 1_000_000) * cfg.pricing.inputUsdPerM +
      (cachedTokens / 1_000_000) * cachedRate +
      (tokens.output / 1_000_000) * cfg.pricing.outputUsdPerM;
    costPerCleanAppUsd = errorFreeCount > 0 ? totalCostUsd / errorFreeCount : null;
  }

  return {
    mode: cfg.mode,
    source: cfg.source,
    totalEvaluations: total,
    errorFreeCount,
    errorFreeRate: total > 0 ? errorFreeCount / total : 0,
    completeRate: total > 0 ? completeCount / total : 0,
    zeroConsoleRate: total > 0 ? zeroConsoleCount / total : 0,
    noOverflowRate: total > 0 ? noOverflowCount / total : 0,
    axeCleanRate: total > 0 ? axeCleanCount / total : 0,
    regressionPassRate: total > 0 ? regressionPassCount / total : 0,
    pass3FullAllSteps,
    pass3CreateOnly,
    latencyP50Ms: percentile(latencies, 50),
    latencyP95Ms: percentile(latencies, 95),
    tokens,
    totalCostUsd,
    costPerCleanAppUsd,
    completeCount,
    zeroConsoleCount,
    noOverflowCount,
    axeCleanCount,
    regressionPassCount,
  };
}

function buildMarkdownReport(summary: ReturnType<typeof computeSummary>, rows: EvalMetrics[]): string {
  const lines: string[] = [
    '# Výsledky hodnotenia VORKEI (eval)',
    '',
    `- **Režim:** \`${summary.mode}\` (\`${summary.source}\`)`,
    `- **Vyhodnotených behov:** ${summary.totalEvaluations}`,
    '',
    '| Metrika | Výsledok |',
    '|---|---:|',
    `| Bez chyby celkom | ${summary.errorFreeCount} / ${summary.totalEvaluations} (${pct(summary.errorFreeCount, summary.totalEvaluations)}) |`,
    `| Úplná odpoveď (vrstva 1 + 2) | ${pct(summary.completeCount, summary.totalEvaluations)} |`,
    `| Nula chýb konzoly / blokovaných CDN | ${pct(summary.zeroConsoleCount, summary.totalEvaluations)} |`,
    `| Bez pretekania (360–1 280 px) | ${pct(summary.noOverflowCount, summary.totalEvaluations)} |`,
    `| Axe (0 serious/critical) | ${pct(summary.axeCleanCount, summary.totalEvaluations)} |`,
    `| Strážca regresií | ${pct(summary.regressionPassCount, summary.totalEvaluations)} |`,
    `| Latencia p50 / p95 | ${summary.latencyP50Ms} ms / ${summary.latencyP95Ms} ms |`,
    `| Tokeny (in / out / thought / cached) | ${summary.tokens.input} / ${summary.tokens.output} / ${summary.tokens.thought} / ${summary.tokens.cached} |`,
  ];

  if (summary.pass3FullAllSteps && summary.pass3CreateOnly) {
    lines.push(
      `| **pass^3 (všetky 3 kroky × 3 behy)** | ${summary.pass3FullAllSteps.passed} / ${summary.pass3FullAllSteps.total} (${pct(summary.pass3FullAllSteps.passed, summary.pass3FullAllSteps.total)}) |`,
      `| **pass^3 (iba tvorba × 3 behy)** | ${summary.pass3CreateOnly.passed} / ${summary.pass3CreateOnly.total} (${pct(summary.pass3CreateOnly.passed, summary.pass3CreateOnly.total)}) |`
    );
  }

  lines.push(
    summary.totalCostUsd !== null
      ? `| Celková cena / cena na 1 bezchybný beh | $${summary.totalCostUsd.toFixed(4)} / ${summary.costPerCleanAppUsd !== null ? `$${summary.costPerCleanAppUsd.toFixed(4)}` : 'n/a'} |`
      : '| Celková cena | nenastavené (pridaj `--input-usd-per-m` a `--output-usd-per-m`) |',
    '',
    '## Zlyhania podľa prípadu (bez textu zadaní)',
    '',
    '| Case ID | Opak. | Krok | Dôvod zlyhania |',
    '|---|---:|---|---|'
  );

  for (const r of rows.filter((x) => !x.errorFree)) {
    const reasons: string[] = [];
    if (!r.complete) reasons.push(`incomplete(${r.incompleteReason ?? '?'})`);
    if (!r.zeroConsoleErrors) {
      reasons.push(`console(${r.consoleErrors.length})/ext(${r.blockedExternalRequests.length})`);
    }
    if (!r.noOverflow360To1280) reasons.push(`overflow(${r.overflowViewports.join(',')})`);
    if (!r.noCoveredPrimaryAction) reasons.push('covered_action');
    if (!r.smokeActionPassed) reasons.push(`smoke(${r.smokeNote})`);
    if (!r.regressionGuardPassed) reasons.push(`reg(${r.regressionViolations.join(',')})`);
    lines.push(`| \`${r.caseId}\` | ${r.repeatIndex} | \`${r.step}\` | ${reasons.join('; ')} |`);
  }

  return `${lines.join('\n')}\n`;
}

// --- Načítanie dát a live adaptera ---

async function loadCases(casesPath: string, onlyCase: string | null): Promise<EvalCase[]> {
  const raw = await fs.readFile(casesPath, 'utf8');
  const parsed: unknown = JSON.parse(raw);
  if (!Array.isArray(parsed)) throw new Error(`${casesPath} musí obsahovať JSON pole EvalCase[].`);
  const list = parsed as EvalCase[];
  if (onlyCase) {
    const filtered = list.filter((c) => c.id === onlyCase);
    if (filtered.length === 0) throw new Error(`Zadanie "${onlyCase}" neexistuje v ${casesPath}.`);
    return filtered;
  }
  return list;
}

async function loadFixture(
  fixturesDir: string,
  caseId: string,
  repeatIndex: number,
  step: EvalStep
): Promise<EvalFixturePayload> {
  const filePath = path.join(fixturesDir, caseId, `r${repeatIndex}`, `${step}.json`);
  const raw = await fs.readFile(filePath, 'utf8');
  return JSON.parse(raw) as EvalFixturePayload;
}

async function loadLiveAdapter(adapterPath: string): Promise<LiveGenerateFn> {
  const mod: unknown = await import(pathToFileURL(adapterPath).href);
  if (!isRecord(mod) || typeof mod.generateHtml !== 'function') {
    throw new Error(`Live adapter ${adapterPath} musí exportovať async funkciu generateHtml().`);
  }
  return mod.generateHtml as LiveGenerateFn;
}

// --- Hlavný beh ---

async function main(): Promise<void> {
  const cfg = parseCli();

  if (cfg.source === 'live' && !cfg.confirmLive) {
    throw new Error(
      'Živé volanie modelu je zamknuté. Pridaj --confirm-live až po odsúhlasení počtu volaní a odhadu ceny.'
    );
  }
  if (cfg.source === 'live' && !cfg.liveAdapterPath) {
    throw new Error('Pre --source live musíš zadať --live-adapter <cesta-k-modulu.ts>.');
  }

  const cases = await loadCases(cfg.casesPath, cfg.onlyCase);
  const repeats = cfg.mode === 'full_108' ? [0, 1, 2] : [0];
  const steps: EvalStep[] = cfg.mode === 'full_108' ? ['create', 'edit1', 'edit2'] : ['create', 'edit1'];
  const liveGenerate = cfg.source === 'live' && cfg.liveAdapterPath ? await loadLiveAdapter(cfg.liveAdapterPath) : null;

  await fs.mkdir(cfg.outDir, { recursive: true });
  const server = await startEphemeralServer();
  const browser = await chromium.launch({ headless: true });
  const results: EvalMetrics[] = [];

  try {
    for (const evalCase of cases) {
      for (const repeatIndex of repeats) {
        let prevHtml: string | null = null;
        let prevSnapshot: StructuralSnapshot | null = null;

        for (const step of steps) {
          let payload: EvalFixturePayload;

          if (cfg.source === 'replay') {
            payload = await loadFixture(cfg.fixturesDir, evalCase.id, repeatIndex, step);
          } else {
            if (!liveGenerate) throw new Error('Chýba liveGenerate adapter.');
            const prompt =
              step === 'create'
                ? evalCase.createPrompt
                : step === 'edit1'
                  ? evalCase.edit1VisualPrompt
                  : evalCase.edit2ConflictPrompt;
            payload = await liveGenerate({
              evalCase,
              step,
              repeatIndex,
              previousHtml: prevHtml,
              prompt,
            });
            // Automaticky ulož odpoveď pre budúci offline replay (bez textu zadania)
            const saveDir = path.join(cfg.fixturesDir, evalCase.id, `r${repeatIndex}`);
            await fs.mkdir(saveDir, { recursive: true });
            await fs.writeFile(
              path.join(saveDir, `${step}.json`),
              JSON.stringify(payload, null, 2),
              'utf8'
            );
          }

          const { metrics, html, snapshot } = await evaluateStep({
            browser,
            server,
            evalCase,
            runMode: cfg.mode,
            repeatIndex,
            step,
            payload,
            prevSnapshot,
          });
          results.push(metrics);

          // Pre ďalšiu úpravu posúvame len validný základ (rovnaké pravidlo ako v appke)
          if (metrics.complete && html) {
            prevHtml = html;
            prevSnapshot = snapshot;
          }

          const statusIcon = metrics.errorFree ? 'PASS' : 'FAIL';
          console.log(`[${statusIcon}] ${evalCase.id} r${repeatIndex} ${step} (${metrics.latencyMs} ms)`);
        }
      }
    }
  } finally {
    await browser.close();
    await server.close();
  }

  const summary = computeSummary(results, cfg);
  const reportMd = buildMarkdownReport(summary, results);

  await fs.writeFile(path.join(cfg.outDir, 'metrics.json'), JSON.stringify(results, null, 2), 'utf8');
  await fs.writeFile(path.join(cfg.outDir, 'summary.json'), JSON.stringify(summary, null, 2), 'utf8');
  await fs.writeFile(path.join(cfg.outDir, 'report.md'), reportMd, 'utf8');

  console.log(`\nHotovo. Report uložený do: ${path.join(cfg.outDir, 'report.md')}`);
  console.log(
    `Bez chyby: ${summary.errorFreeCount}/${summary.totalEvaluations} (${pct(summary.errorFreeCount, summary.totalEvaluations)})`
  );
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
```

5. Spustenie
Bash

```shell
# Offline replay (rýchla sada: 12 × 2 = 24 behov)
npx tsx scripts/eval/run.ts --mode fast_24 --source replay

# Offline replay (úplná sada: 12 × 3 × 3 = 108 behov vrátane pass^3)
npx tsx scripts/eval/run.ts --mode full_108 --source replay

# Živý beh (len po schválení rozpočtu – adaptér pripojíš na serverové volanie)
npx tsx scripts/eval/run.ts \
  --mode fast_24 \
  --source live \
  --confirm-live \
  --live-adapter scripts/eval/liveAdapter.ts \
  --input-usd-per-m <SADZBA_VSTUP> \
  --output-usd-per-m <SADZBA_VYSTUP> \
  --cached-usd-per-m <SADZBA_CACHE>
```

Dva praktické detaily pred prvým spustením:

1. `tokens.output` vs. `tokens.thought`: vo svojom `liveAdapter.ts` zjednoť, či `tokens.output` už zahŕňa thinking tokeny (aby sa v `totalCostUsd` nepočítali duplicitne alebo aby nechýbali).
2. `allowedRemovals` v `cases.json`: pre úlohy, kde Úprava 2 zámerne ruší konkrétny prvok (napr. `tool-szco-kalkulacka` rozdelenie jedného poľa odvodov na dve, alebo `data-domaci-rozpocet` odstránenie dropdownu mesiaca), nastav v `cases.json` `"allowShrink": true` alebo presný zoznam ID, aby ti strážca regresií nedával falošné poplachy.

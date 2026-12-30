import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { chromium } from '@playwright/test';
import { estimateReservation } from '../../server/usageLimits.ts';
import { BudgetSpent, liveSource, referenceSource, replaySource, type Source, type Task } from './answers.ts';
import { CASES, type Step } from './cases.ts';
import { failedMeasurement, Lab } from './measure.ts';
import { summarize, writeReport, type Row } from './report.ts';

const HELP = `Meranie kvality appiek z AI. Predvolene nevolá model.

  npm run eval                                   vzorové appky, zadarmo
  npm run eval -- --source replay --name pred    uložené odpovede znova
  npm run eval -- --source live --name pred      ukáže počet volaní a cenu, nič nespustí
  Živý beh sa spustí až s --confirm-live a --max-usd <strop>, a iba so súhlasom majiteľa.

  --set quick|full   12 × (tvorba + nová funkcia) = 24, alebo 12 × 3 × 3 = 108 odpovedí
  --only <id>        iba jedno zadanie
  --parallel <n>     koľko zadaní naraz (predvolene 3)`;

const { values } = parseArgs({
  options: {
    source: { type: 'string', default: 'reference' },
    set: { type: 'string', default: 'quick' },
    name: { type: 'string', default: 'vzor' },
    only: { type: 'string' },
    parallel: { type: 'string', default: '3' },
    'max-usd': { type: 'string' },
    'confirm-live': { type: 'boolean', default: false },
    help: { type: 'boolean', default: false },
  },
});

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

if (values.help) {
  console.log(HELP);
  process.exit(0);
}
if (!/^[\w-]+$/.test(values.name)) fail('--name môže mať iba písmená bez diakritiky, čísla a pomlčky.');
if (values.set !== 'quick' && values.set !== 'full') fail('--set musí byť quick alebo full.');

const steps: Step[] = values.set === 'full' ? ['create', 'edit1', 'edit2'] : ['create', 'edit2'];
const repeats = values.set === 'full' ? 3 : 1;
const cases = values.only ? CASES.filter(item => item.id === values.only) : CASES;
if (cases.length === 0) fail(`Zadanie „${values.only}“ neexistuje. Sú: ${CASES.map(item => item.id).join(', ')}.`);
const calls = cases.length * steps.length * repeats;
const dir = path.resolve('eval-results', values.name);

/** Assumed sizes, not measured ones: an app of about 45 000 characters, and a third more for thinking. */
const EXPECTED = { appTokens: 15_000, thinkingTokens: 5_000, promptTokens: 1_500 };
const PRICE_USD = { input: 1.5e-6, output: 7.5e-6 };

function chooseSource(): Source {
  if (values.source === 'reference') return referenceSource;
  if (values.source === 'replay') return replaySource(dir);
  if (values.source !== 'live') fail('--source musí byť reference, replay alebo live.');

  const creates = cases.length * repeats;
  const output = calls * (EXPECTED.appTokens + EXPECTED.thinkingTokens);
  const input = calls * EXPECTED.promptTokens + (calls - creates) * EXPECTED.appTokens;
  const expected = input * PRICE_USD.input + output * PRICE_USD.output;
  // Every answer may need one automatic repair. A repeated patch is paid from the same budget.
  const most = (2 * calls * estimateReservation(60_000, 0)) / 1e6;
  console.log(
    `Živý model: ${calls} volaní a najviac toľko isto automatických opráv. Odhad bez opráv ${expected.toFixed(2)} USD, najviac ${most.toFixed(2)} USD, keby každá odpoveď potrebovala opravu a využila celý limit výstupu.`,
  );
  const maxUsd = Number(values['max-usd']);
  if (!values['confirm-live'] || !(maxUsd > 0)) {
    console.log('Nič sa nespustilo. Na spustenie treba súhlas majiteľa, --confirm-live a --max-usd <strop>.');
    process.exit(0);
  }
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) fail('Chýba GEMINI_API_KEY v prostredí.');
  return liveSource(dir, apiKey, maxUsd, html => lab.health(html));
}

const source = chooseSource();
const browser = await chromium.launch();
const lab = await Lab.open(browser);
const rows: Row[] = [];
let stopped: string | null = null;

async function runOne(evalCase: (typeof CASES)[number], repeat: number): Promise<void> {
  let previous: string | null = null;
  const history: Task['history'] = [];
  const row = { caseId: evalCase.id, category: evalCase.category, repeat };
  for (const step of steps) {
    if (step !== 'create' && !previous) {
      const tokens = { input: 0, cached: 0, output: 0, thought: 0 };
      const answer = { error: 'chýba verzia na úpravu', ms: 0, usd: 0, repairs: 0, lostParts: false, tokens };
      rows.push({ ...row, step, answer, result: failedMeasurement('nebolo čo upraviť, tvorba sa nepodarila') });
      continue;
    }
    const { html, text, ...answer } = await source({ evalCase, step, repeat, previous, history });
    const result = html
      ? await lab.measure(evalCase, step, html, previous)
      : failedMeasurement(answer.error ?? 'AI odpovedala bez appky');
    rows.push({ ...row, step, answer, result });
    console.log(
      `${result.ok ? 'OK   ' : 'CHYBA'} ${evalCase.id} ${repeat + 1} ${step}${result.action ? `: ${result.action}` : ''}`,
    );
    if (html) {
      previous = html;
      history.push({ role: 'user', content: evalCase[step] }, { role: 'assistant', content: text.trim() || 'Hotovo.' });
    }
  }
}

const queue = cases.flatMap(evalCase => Array.from({ length: repeats }, (_, repeat) => ({ evalCase, repeat })));
async function work(): Promise<void> {
  for (let next = queue.shift(); next && !stopped; next = queue.shift()) {
    try {
      await runOne(next.evalCase, next.repeat);
    } catch (err) {
      if (!(err instanceof BudgetSpent)) throw err;
      stopped = err.message;
    }
  }
}

try {
  await Promise.all(Array.from({ length: Math.max(1, Number(values.parallel) || 3) }, work));
} finally {
  await lab.close();
  await browser.close();
  const order = (row: Row) =>
    CASES.findIndex(item => item.id === row.caseId) * 100 + row.repeat * 10 + steps.indexOf(row.step);
  rows.sort((a, b) => order(a) - order(b));
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(
    path.join(dir, 'metrics.json'),
    JSON.stringify({ set: values.set, summary: summarize(rows), rows }, null, 1),
  );
  fs.writeFileSync(path.join(dir, 'report.md'), writeReport(`${values.name} (${values.set})`, rows));
}

const total = summarize(rows);
console.log(
  `\nBez chyby ${total.ok} z ${total.answers}. Cena ${total.usd.toFixed(2)} USD. Správa: ${path.relative('.', path.join(dir, 'report.md'))}`,
);
if (stopped || rows.length < calls) {
  console.error(`Meranie nie je celé (${rows.length} z ${calls}). ${stopped ?? ''}`);
  process.exitCode = 1;
}

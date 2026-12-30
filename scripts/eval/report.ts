import type { Answer } from './answers.ts';
import type { EvalCase, Step } from './cases.ts';
import type { Measurement } from './measure.ts';

export interface Row {
  caseId: string;
  category: EvalCase['category'];
  repeat: number;
  step: Step;
  answer: Omit<Answer, 'html' | 'text'>;
  result: Measurement;
}

const percent = (part: number, whole: number) => (whole === 0 ? '–' : `${Math.round((part / whole) * 1000) / 10} %`);
const decimal = (value: number, places = 2) => value.toFixed(places).replace('.', ',');

export function quantile(values: number[], share: number): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.max(0, Math.ceil(sorted.length * share) - 1)] ?? 0;
}

export function summarize(rows: Row[]) {
  const good = rows.filter(row => row.result.ok);
  const cases = [...new Set(rows.map(row => row.caseId))];
  const usd = rows.reduce((sum, row) => sum + row.answer.usd, 0);
  const times = rows.filter(row => row.answer.ms > 0).map(row => row.answer.ms / 1000);
  return {
    answers: rows.length,
    ok: good.length,
    /** Tasks where every answer in every repetition was fine. */
    allRepeatsOk: cases.filter(id => rows.filter(row => row.caseId === id).every(row => row.result.ok)).length,
    cases: cases.length,
    repeats: new Set(rows.map(row => row.repeat)).size,
    axe: rows.reduce((sum, row) => sum + row.result.axe.length, 0),
    // Answers saved before the automatic repair existed do not have the number.
    repairs: rows.reduce((sum, row) => sum + (row.answer.repairs ?? 0), 0),
    p50: quantile(times, 0.5),
    p95: quantile(times, 0.95),
    usd,
    usdPerGood: good.length > 0 ? usd / good.length : null,
  };
}

function problems({ result }: Row): string {
  const list = [
    ...(result.action ? [result.action] : []),
    ...result.errors,
    ...result.layout,
    ...result.lost,
    ...(result.axe.length > 0 ? [`prístupnosť: ${result.axe.join(', ')}`] : []),
  ];
  return list.join('; ').replace(/\|/g, '/').replace(/\s+/g, ' ') || 'bez chyby';
}

const STEP_NAMES: Record<Step, string> = { create: 'tvorba', edit1: 'drobná úprava', edit2: 'nová funkcia' };

export function writeReport(title: string, rows: Row[]): string {
  const total = summarize(rows);
  const steps = (Object.keys(STEP_NAMES) as Step[]).filter(step => rows.some(row => row.step === step));
  const share = (own: Row[]) => {
    const ok = own.filter(row => row.result.ok).length;
    return `${ok} z ${own.length} (${percent(ok, own.length)})`;
  };
  return `# Meranie: ${title}

| Ukazovateľ | Hodnota |
|---|---|
| Bez chyby spolu | ${share(rows)} |
${steps.map(step => `| Bez chyby, ${STEP_NAMES[step]} | ${share(rows.filter(row => row.step === step))} |`).join('\n')}
| Zadania, kde prešli všetky odpovede (opakovania: ${total.repeats}) | ${total.allRepeatsOk} z ${total.cases} |
| Vážne nálezy prístupnosti | ${total.axe} |
| Automatické opravy | ${total.repairs} |
| Čas odpovede p50 / p95 | ${decimal(total.p50, 1)} s / ${decimal(total.p95, 1)} s |
| Cena spolu | ${decimal(total.usd)} USD |
| Cena na jednu bezchybnú odpoveď | ${total.usdPerGood === null ? '–' : `${decimal(total.usdPerGood, 3)} USD`} |

| Zadanie | Beh | Krok | Výsledok |
|---|---|---|---|
${rows.map(row => `| ${row.caseId} | ${row.repeat + 1} | ${STEP_NAMES[row.step]} | ${problems(row)} |`).join('\n')}
`;
}

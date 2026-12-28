import { spawn } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { APPROVED_DEPS } from '../sandbox/policy';

/* Overenie pred „hotovo“: typová kontrola v samostatnom procese (verify-worker.mjs).
   Fatálne sú syntaktické chyby TS1xxx a vybrané sémantické kódy; ostatné sú varovania. */
export const FATAL_TS_CODES = new Set([2304, 2305, 2307, 2528, 2552, 2613, 2614, 2724]);
export const VERIFY_TIMEOUT_MS = 20_000;
/* Cesta k workeru sa rieši pri spustení (v niektorých testových prostrediach import.meta.url nie je file: URL). */
function workerPath(): string {
  const here = import.meta.url.startsWith('file:') ? dirname(fileURLToPath(import.meta.url)) : join(process.cwd(), 'server', 'agent');
  return join(here, 'verify-worker.mjs');
}

export interface TypeDiagnostic { file: string; code: number; message: string; line: number | null }
/** Použitie natívneho dialógu prehliadača; v izolovanom okne appky je zablokovaný a nič neurobí. */
export interface BlockedDialog { file: string; kind: 'alert' | 'confirm' | 'prompt'; text: string; line: number;
  /** Pomenované miesto volania od vonkajšieho po najbližšie (funkcia, vlastnosť, obsluha prvku). */
  owner: string[];
  /** Odtlačok okolitej funkcie bez samotných dialógov. */
  scope: string;
  /** V okolitej funkcii nebeží okrem dialógu nič iné, odtlačok preto akciu sám neodlíši. */
  bare: boolean }
export interface VerifyResult { ok: boolean; fatal: TypeDiagnostic[]; warnings: TypeDiagnostic[]; reads: string[]; dialogs: BlockedDialog[] }

export const isFatalDiagnostic = (d: Pick<TypeDiagnostic, 'code'>) =>
  (d.code >= 1000 && d.code < 2000) || FATAL_TS_CODES.has(d.code);

/** Balíky z schváleného zoznamu sú pre kontrolu `any`; chyby v kóde projektu sa kontrolujú normálne. */
export function ambientModuleNames(): string[] {
  const names = new Set<string>(['@radix-ui/*', 'react/*', 'react-dom/*']);
  for (const n of APPROVED_DEPS) if (!n.startsWith('@radix-ui/')) { names.add(n); names.add(`${n}/*`); }
  return [...names];
}

let queue: Promise<unknown> = Promise.resolve();

/** Jedna kontrola naraz; každá s limitom 20 s a pamäťou 384 MB. Prostredie procesu je prázdne. */
export function verifyTypes(files: Array<{ path: string; content: string }>): Promise<VerifyResult> {
  // Jeden opakovaný pokus len keď proces vôbec nenaštartoval (preťaženie systému). Chyba typov alebo exit kód sa neopakuje.
  const run = queue.then(async () => {
    try { return await runWorker(files); }
    catch (error) { if (error instanceof Error && error.message === 'verify_spawn_failed') return runWorker(files); throw error; }
  });
  queue = run.catch(() => undefined);
  return run;
}

function runWorker(files: Array<{ path: string; content: string }>): Promise<VerifyResult> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['--max-old-space-size=384', workerPath()], { env: {}, stdio: ['pipe', 'pipe', 'pipe'] });
    let out = ''; let err = '';
    child.stderr.setEncoding('utf8'); child.stderr.on('data', chunk => { if (err.length < 2000) err += chunk; });
    const timer = setTimeout(() => { child.kill('SIGKILL'); reject(new Error('verify_timeout')); }, VERIFY_TIMEOUT_MS);
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', chunk => { out += chunk; if (out.length > 4_000_000) child.kill('SIGKILL'); });
    child.on('error', () => { clearTimeout(timer); reject(new Error('verify_spawn_failed')); });
    child.on('close', code => {
      clearTimeout(timer);
      if (code !== 0) return reject(new Error(`verify_failed code=${code} ${err.slice(0, 300)}`));
      try {
        const parsed = JSON.parse(out) as { diagnostics: TypeDiagnostic[]; reads: string[]; dialogs: BlockedDialog[] };
        const fatal = parsed.diagnostics.filter(isFatalDiagnostic);
        const warnings = parsed.diagnostics.filter(d => !isFatalDiagnostic(d));
        resolve({ ok: fatal.length === 0, fatal, warnings, reads: parsed.reads, dialogs: parsed.dialogs });
      } catch { reject(new Error('verify_invalid_output')); }
    });
    child.stdin.end(JSON.stringify({ files, ambientModules: ambientModuleNames() }));
  });
}

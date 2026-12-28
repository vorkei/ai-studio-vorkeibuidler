import { redactSecrets } from '../security/secrets';
import { verifyTypes, type BlockedDialog } from './verify';
import { requestBuildPatch, PatchError } from './patches';
import { validateFiles as validateProjectFiles } from '../sandbox/policy';
import type { AIProvider } from '../providers/types';

/* Brána pred stage/done: typová kontrola, potom sandbox build. Pri chybe najviac `maxRepairs`
   cielených opráv cez requestBuildPatch. Rovnako sa opravia natívne dialógy (alert/confirm/prompt),
   ktoré izolované okno blokuje. Pri úprave (editing) blokujú iba NOVÉ chyby a dialógy oproti
   pôvodnému projektu. Ak sa nepodarí, vráti reason a volajúci nevydá stage ani done. */

export type ProjectFile = { path: string; content: string };
export type BuildCheck = (files: ProjectFile[], signal?: AbortSignal) => Promise<{ ok: boolean; errors: Array<{ file: string; message: string }> }>;
export type GateFile = { path: string; content: string; action: 'create' | 'modify' | 'delete' };
export type GateResult = { ok: true; files: GateFile[]; repairs: number } | { ok: false; reason: string };

const key = (d: { file: string; code: number; message: string }) => `${d.file}|${d.code}|${d.message}`;

const DIALOG_REPLACEMENT: Record<BlockedDialog['kind'], string> = {
  confirm: 'Nahraď ho vlastným dialógom v appke (React stav, role="dialog", tlačidlá na potvrdenie a zrušenie, Escape zruší) a akciu vykonaj až po potvrdení.',
  alert: 'Nahraď ho správou priamo v stránke (role="status" alebo role="alert") alebo vlastným dialógom v appke.',
  prompt: 'Nahraď ho vlastným dialógom v appke s textovým poľom, tlačidlami na potvrdenie a zrušenie; hodnotu použi až po potvrdení.',
};
const dialogProblem = (d: BlockedDialog) => ({ file: d.file, message: `Riadok ${d.line}: natívny ${d.kind}() je v izolovanom okne appky zablokovaný a nič neurobí. ${DIALOG_REPLACEMENT[d.kind]}${/\.html?$/i.test(d.file) ? ' Kód z HTML presuň do komponentu v src/.' : ''}` });

/* Volanie je staré iba vtedy, keď patrí tej istej akcii: okolitá funkcia či obsluha je okrem dialógu a svojho mena rovnaká.
   Samotný súbor ani samotný text nestačí. Pri pochybnosti je nové: zbytočná náhrada je menšia škoda než tlačidlo, ktoré nič neurobí. */
const sameOwner = (a: BlockedDialog, b: BlockedDialog) => a.owner.join('\n') === b.owner.join('\n');
const SAME_DIALOG: Array<(old: BlockedDialog, now: BlockedDialog) => boolean> = [
  (a, b) => a.file === b.file && sameOwner(a, b) && a.text === b.text, // nedotknuté
  (a, b) => a.text === b.text && (!a.bare || (!!a.owner.at(-1) && a.owner.at(-1) === b.owner.at(-1))), // presunuté alebo premenované
  (a, b) => a.file === b.file && sameOwner(a, b) && (!a.bare || !!a.owner.at(-1)), // zmenený iba text otázky
];

/** Dialógy, ktoré v pôvodnom projekte neboli. Každé staré volanie ospravedlní najviac jedno nové. */
function newDialogs(before: BlockedDialog[], after: BlockedDialog[]): BlockedDialog[] {
  const old = [...before];
  return SAME_DIALOG.reduce((rest, same) => rest.filter(d => {
    const at = old.findIndex(o => o.kind === d.kind && o.scope === d.scope && same(o, d));
    if (at >= 0) old.splice(at, 1);
    return at < 0;
  }), after);
}

function mergeProject(base: ProjectFile[], changes: GateFile[]): ProjectFile[] {
  const map = new Map(base.map(f => [f.path, f.content] as const));
  for (const f of changes) { if (f.action === 'delete') map.delete(f.path); else map.set(f.path, f.content); }
  return [...map].map(([path, content]) => ({ path, content }));
}

function diffProject(base: ProjectFile[], project: ProjectFile[]): GateFile[] {
  const before = new Map(base.map(f => [f.path, f.content] as const));
  const after = new Map(project.map(f => [f.path, f.content] as const));
  const out: GateFile[] = [];
  for (const [path, content] of after) {
    if (!before.has(path)) out.push({ path, content, action: 'create' });
    else if (before.get(path) !== content) out.push({ path, content, action: 'modify' });
  }
  for (const path of before.keys()) if (!after.has(path)) out.push({ path, content: '', action: 'delete' });
  return out;
}

/* Interný záznam bez obsahu projektu: krok, pokus, trieda chyby a skrátená redigovaná správa. */
function logGateError(step: string, error: unknown, attempt: number): void {
  const e = error instanceof Error ? error : new Error(String(error));
  console.error(JSON.stringify({ ev: 'agent_gate_error', step, attempt, error: e.name, message: redactSecrets(e.message).slice(0, 120) }));
}

/* Jediné texty, ktoré vidí používateľ pri zlyhaní overenia. SSE aj úlohy (jobs) používajú tie isté. */
export const VERIFY_UNAVAILABLE_REASON = 'Kontrola zostavenia sa nedokončila (sandbox neodpovedal alebo vypršal limit). Výstup nebol uložený a jednotka sa neúčtuje. Skús to znova.';

export async function verifyBeforeDone(args: {
  files: GateFile[];
  base: ProjectFile[];
  provider: AIProvider;
  signal?: AbortSignal;
  buildCheck?: BuildCheck;
  /** Najviac toľko pokusov o opravu (vrátane prvého). */
  maxRepairs?: number;
}): Promise<GateResult> {
  const maxRepairs = args.maxRepairs ?? 3;
  const editing = args.base.length > 0;
  /* Bez úspešného buildu nikdy stage ani done: chýbajúca kontrola buildu znamená zlyhanie, nie úspech. */
  if (!args.buildCheck) return { ok: false, reason: VERIFY_UNAVAILABLE_REASON };
  const before = editing ? await verifyTypes(args.base) : null;
  const baseline = new Set((before?.fatal ?? []).map(key));
  let files = args.files;
  let repairs = 0;
  let hint: string | undefined;
  for (;;) {
    args.signal?.throwIfAborted();
    const project = mergeProject(args.base, files);
    let problems: Array<{ file: string; message: string }> = [];
    try {
      const types = await verifyTypes(project);
      problems = types.fatal.filter(d => !baseline.has(key(d))).map(d => ({ file: d.file, message: `TS${d.code} ${d.message}` }));
      problems.push(...newDialogs(before?.dialogs ?? [], types.dialogs).map(dialogProblem));
      if (!problems.length) {
        const build = await args.buildCheck(project, args.signal);
        if (!build.ok) problems = build.errors.length ? build.errors : [{ file: '-', message: 'build zlyhal' }];
      }
    } catch (error) {
      if (args.signal?.aborted) throw error;
      logGateError('types_or_build', error, repairs);
      return { ok: false, reason: VERIFY_UNAVAILABLE_REASON };
    }
    if (!problems.length) return { ok: true, files, repairs };
    if (repairs >= maxRepairs) {
      const why = hint ? ` Posledný pokus zlyhal: ${hint}` : '';
      return { ok: false, reason: `Overenie zlyhalo po ${repairs} ${repairs === 1 ? 'pokuse' : 'pokusoch'}: ${problems.slice(0, 3).map(p => `${p.file}: ${p.message}`).join('; ')}.${why}`.slice(0, 400) };
    }
    repairs++;
    try {
      const patch = await requestBuildPatch(args.provider, project, problems.slice(0, 20), { signal: args.signal, hint });
      const candidate = new Map(project.map(f => [f.path, f] as const));
      for (const f of patch.files) {
        if (f.action === 'delete') candidate.delete(f.path);
        else candidate.set(f.path, { path: f.path, content: f.content });
      }
      const next = [...candidate.values()];
      if (validateProjectFiles(next as never).length) throw new PatchError('invalid_patch', 'návrh porušuje pravidlá projektu (cesty alebo veľkosti); oprav iba dotknuté súbory.');
      files = diffProject(args.base, next);
      hint = undefined;
    } catch (error) {
      if (args.signal?.aborted) throw error;
      /* Neplatný návrh AI: ďalší pokus dostane presný dôvod. Chyba enginu alebo tajomstvo: ďalší platený pokus sa nespúšťa. */
      if (error instanceof PatchError && error.hint) { hint = error.hint; continue; }
      logGateError('repair_engine', error, repairs);
      return { ok: false, reason: VERIFY_UNAVAILABLE_REASON };
    }
  }
}

export { diffProject, mergeProject };

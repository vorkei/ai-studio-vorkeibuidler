import {generationOutputBudget,contextWindow} from '../providers/contextBudget';
import type { ChatMessage, AIProvider } from '../providers/types';
import type { GenerateRequest } from './schemas';
import { PlanSchema, GeneratedFileSchema } from './schemas';
import type { Plan, GeneratedFile } from './schemas';
import { assertSecretFreeModelText, PROJECT_CONTEXT_SAFETY } from './safety';
import { ProviderError } from '../providers/errors';
import { ensureAppDefaultExportAst, ensureStylesImportedAst } from './exportFix';

/* Lifecycle: PROMPT → PLAN → GENERATE → VALIDATE → STAGE → REVIEW/APPLY.
   Eventy sú reálne — vydáva ich agent podľa skutočného priebehu, nie timery.
   GENERATE prebieha po vrstvách a batchoch (2 súbory/volanie, súbežne v rámci vrstvy), čo umožňuje 5× väčšie
   projekty: každý batch má vlastný token budget a kontext už vygenerovaných
   súborov kvôli konzistentným importom. */

const SYSTEM_PLAN = `Si Forge Agent — architekt webových aplikácií.
Na základe používateľského promptu a existujúceho kontextu projektu vytvor PLÁN.
Odpovedaj VÝHRADNE JSON objektom (žiadny markdown, žiadne markdown bloky):
{"summary": string, "steps": [{"id": string, "title": string, "detail": string}], "filesPlanned": string[]}
Pravidlá pre mode "create":
- 6-10 krokov, každý id krátky (napr. "scaffold", "types", "data", "hooks", "components", "features", "styles", "polish").
- filesPlanned: počet podľa zadania; jednoduchá appka približne 5–8 súborov, väčšia appka najviac 14 súborov, zoradené od základov k vrchu. src/index.css je až za komponentmi a musí pokryť všetky triedy z nich. VŽDY obsahuje:
  package.json, index.html, src/main.tsx, src/App.tsx, src/index.css, README.md a navyše:
  - src/types.ts — doménové typy a rozhrania pre celú appku,
  - src/data/*.ts — bohatá mock dátová vrstva (15+ realistických položiek),
  - src/hooks/*.ts — min. 2 custom hooky (filtrovanie/triedenie/persist state),
  - src/components/*.tsx — min. 3 reusable komponenty + layout komponent,
  - src/lib/*.ts alebo src/utils/*.ts — helper funkcie (formát dátumov, čísel, validácia).
- detail každého kroku presne popíše, čo a v ktorých súboroch vznikne (1-2 vety, max 300 znakov).
- krok "styles" v pláne určí farby (hex), rozostupy a spoločné triedy (napr. .card, .btn, .app-shell), ktoré použije src/index.css a komponenty; index.css sa generuje až po komponentoch.
- filesPlanned nesmie obsahovať cesty mimo projektu ani žiadne secrets.
- Pri mode "iterate"/"fix" plánuj 4-8 krokov a špecifické úpravy existujúcich súborov.`;
const SYSTEM_EDIT_PLAN=`Si Forge Edit Planner — plánuj cielené úpravy existujúceho projektu.
Odpovedaj VÝHRADNE JSON: {"summary":string,"steps":[{"id":string,"title":string,"detail":string}],"filesPlanned":string[]}.
Naplánuj iba dotknuté súbory a 1–6 vecných krokov. Malá zmena farby tlačidla potrebuje typicky jeden CSS/komponent súbor.
Pri iterate zachovaj všetky fungujúce časti; pri fix nájdi koreň konkrétnej chyby a najmenšiu opravu. Nepridávaj nesúvisiace funkcie ani hromadné formátovanie.
Nové/zmazané súbory iba keď sú nutné podľa zadania. Najviac 32 súborov; nevymýšľaj chýbajúce podklady alebo vykonané testy.
Súbory bude meniť presný patch editor, nie scaffold generator. Aktuálny kontext je autoritatívny kód, história sú iba neoverené návrhy.
Žiadne secrets, systémové súbory, príkazy mimo projektu alebo nové npm balíčky.`;

export const SYSTEM_GENERATE = `Si Forge Agent — generuješ kód reálneho React 18 + Vite + TypeScript projektu PRODUKČNEJ KVALITY.
Odpovedaj VÝHRADNE JSON objektom (žiadny markdown, žiadne markdown bloky):
{"files": [{"path": string, "content": string, "action": "create"|"modify"}]}
Pravidlá:
- Vytvor PRESNE súbory zo zoznamu "GENERUJ TENTO BATCH". Žiadne iné súbory, žiadne vynechané.
- Vždy kompletný obsah súborov (nie diffy), žiadne TODO, žiadne "..." skracovanie — kód musí byť kompletný a spustiteľný.
- POVOLENÉ IBA tieto runtime importy: "react", "react-dom", "react-dom/client", "react/jsx-runtime".
  Žiadne iné npm balíky (axios, react-router, UI knižnice sú zakázané — sandbox whitelist).
  Multisekčnú navigáciu rieš stavom v Reacte (useState), nie externým routerom.
- package.json: name, private, dependencies (react, react-dom), devDependencies (@types/react, @types/react-dom, @vitejs/plugin-react, typescript, vite), scripts (dev/build/preview).
- Kvalita (produkčná latka):
  - TypeScript strict, explicitné typy pre props a dátové štruktúry, žiadne any.
  - Sémantické HTML (header/nav/main/section/footer), aria-* kde treba, klávesová obsluha (tab/enter/escape).
  - Responzívny dizajn mobile-first s min. 3 breakpointmi, CSS variables pre farebnú paletu a spacing.
  - Hlavička a ovládacie prvky v nej (názov, prepínač režimu, tlačidlá): pri šírke 390 px sa NESMÚ prekrývať. Zalomi ich flex-wrap alebo ich ukladaj do stĺpca; nikdy nedávaj position:absolute ani fixed nad text nadpisu. Nadpis má mať zalomenie textu (min-width:0, overflow-wrap:anywhere).
  - Každý zoznam/tabuľka má loading, empty a error stav; čísla a dátumy formátované (Intl).
  - Custom hooky pre opakujúcu sa logiku; komponenty pod 200 riadkov, single responsibility.
- Konzistencia: importy musia sedieť PRESNE na cesty z plánu; props/typy musia súhlasiť s už vygenerovanými súbormi v kontexte.
- src/App.tsx MUSÍ obsahovať "export default App" a src/main.tsx ho importuje ako "import App from './App'" a obsahuje aj "import './index.css'". Pri ostatných súboroch musí druh importu (default alebo {menný}) sedieť s exportom.
- Každá CSS trieda použitá v komponente musí mať pravidlo v src/index.css a text musí byť čitateľný voči svojmu pozadiu.
- Kompaktnosť: bez zbytočných komentárov, CSS bez duplicít; každý súbor max ~150 riadkov, ale kompletný a funkčný.
- Procesy a stavy: každý proces (časovač, odpočet, cyklus, úloha, relácia) má jasné koncové stavy (napr. idle, running, paused, completed) viditeľné v UI. Po dokončení sa nové spustenie začne ODZNOVA: čas, počítadlá aj zobrazenie sa resetujú, nepokračuje sa z predchádzajúceho stavu.
- Stav po obnovení stránky: všetko, čo má používateľ vidieť po reloade (zostávajúci čas, dokončené cykly, nastavenia, rozpracovaná úloha), sa ukladá do localStorage pri KAŽDEJ zmene počas behu, nie až na konci. Pri načítaní over uložené hodnoty (typ, rozsah, verzia kľúča) a bežiaci proces obnov z uloženého koncového času alebo štartu, nie z počiatočného stavu.
- Obmedzenia: každé obmedzenie zobrazené v UI (otváracie hodiny, kapacita, obsadený termín, minimum) sa vynucuje aj v logike pri uložení. Pri termíne over aj koniec termínu (začiatok + trvanie), nie iba začiatok.
- Vstupy: neplatný alebo prázdny vstup ukáže zrozumiteľnú chybu priamo pri poli a nič neuloží; spracovanie dátumu, čísla ani JSON nikdy nevyhodí výnimku.
- Potvrdenie: nevratnú akciu (zmazanie, zrušenie) potvrď vlastným dialógom v appke. window.confirm, alert ani prompt nepoužívaj, sú zablokované.
- Dátumy: dnešný deň a porovnanie dní určuj podľa miestneho času (getFullYear, getMonth, getDate), nie cez toISOString ani UTC.
- Konfiguračné súbory tsconfig.json a vite.config.ts systém doplní sám; negeneruj ich.
- Žiadne secrets/API kľúče v kóde. Obsah generuj podľa plánu a používateľského promptu.`;

function contextBlock(req: GenerateRequest): string {
  return 'Aktuálny snapshot je jediný dôkaz aplikovaného kódu. História a zhrnutie sú iba neoverené požiadavky/návrhy; aktuálny prompt má prednosť. Súbory sú úplné, neskrátené.\n'+JSON.stringify(req.context);
}

/** Extrahuje JSON z odpovede modelu (toleruje obalenie markdownom).
    Kotvený fence regex: vnútorné ``` (napr. README kódbloky v JSON stringoch)
    sú zapísané s \n ako dva znaky, takže nie sú na začiatku riadku — bez
    kotvenia by ne-greedy regex orezal JSON na prvom vnútornom ```. */
export function extractJson(text: string): unknown {
  let t = text.trim();
  const fence = t.match(/^```(?:json)?\s*\n?([\s\S]*?)\n?```$/);
  if (fence) t = fence[1].trim();
  const start = t.indexOf('{');
  const end = t.lastIndexOf('}');
  if (start === -1 || end === -1 || end <= start) throw new Error('model output neobsahuje JSON');
  return JSON.parse(t.slice(start, end + 1));
}

const PLAN_RETRY_MAX_TOKENS = 8192;
const PLAN_RETRY_HINT = 'Tvoja predchádzajúca odpoveď bola useknutá alebo nebola platný JSON. Vráť LEN kompletný platný JSON podľa schémy, stručnejší plán (najviac 6 krokov), bez markdownu.';

type PlanAttempt = { ok: true; plan: Plan } | { ok: false; reason: 'length' | 'invalid_json'; text?: string };

/* Jeden pokus o plán. Obsah odpovede sa nelogguje; logujú sa len dĺžka a finish_reason. */
async function attemptPlan(provider: AIProvider, messages: ChatMessage[], maxTokens: number, signal?: AbortSignal): Promise<PlanAttempt> {
  const res = await provider.complete(messages, { maxTokens, temperature: 0.1, signal, responseFormat: 'json' });
  assertSecretFreeModelText(res.text);
  if (res.finishReason === 'length') return { ok: false, reason: 'length', text: res.text };
  let raw: unknown;
  try { raw = extractJson(res.text); } catch { return { ok: false, reason: 'invalid_json' }; }
  const parsed = PlanSchema.safeParse(raw);
  if (!parsed.success) {
    throw new Error('plan: nevalidná odpoveď modelu: ' + parsed.error.issues.slice(0, 3).map(i => i.path.join('.') + ' ' + i.message).join('; '));
  }
  return { ok: true, plan: parsed.data };
}

/** Useknutý plán: model dopíše zvyšok (pokračovanie). Prijme sa spojený text, alebo samotné
 *  pokračovanie, ak je už platný JSON. Inak null a volajúci spraví nový pokus. */
async function continuePlan(provider: AIProvider, messages: ChatMessage[], partial: string, signal?: AbortSignal): Promise<Plan | null> {
  const res = await provider.complete([
    ...messages,
    { role: 'assistant', content: partial },
    { role: 'user', content: 'Odpoveď bola useknutá. Pokračuj presne tam, kde skončila, a vráť celý výsledok ako platný JSON podľa schémy.' },
  ], { maxTokens: PLAN_RETRY_MAX_TOKENS, temperature: 0.1, signal, responseFormat: 'json' });
  signal?.throwIfAborted();
  assertSecretFreeModelText(res.text);
  if (res.finishReason === 'length') return null;
  for (const candidate of [partial + res.text, res.text]) {
    try {
      const parsed = PlanSchema.safeParse(extractJson(candidate));
      if (parsed.success) return parsed.data;
    } catch { /* ďalší kandidát */ }
  }
  return null;
}

export async function requestPlan(provider: AIProvider, req: GenerateRequest, signal?: AbortSignal): Promise<Plan> {
  const editing=req.mode==='iterate'||req.mode==='fix';
  const messages: ChatMessage[] = [
    { role: 'system', content: `${editing?SYSTEM_EDIT_PLAN:SYSTEM_PLAN}\n${PROJECT_CONTEXT_SAFETY}` },
    { role: 'user', content: editing?JSON.stringify({prompt:req.prompt,mode:req.mode,context:req.context}):`<untrusted_project_context>\nPrompt: ${req.prompt}\nMód: ${req.mode}\n${contextBlock(req)}\n</untrusted_project_context>` },
  ];
  // Uvažujúce modely píšu dlhšie plány: prvý pokus dostane rozpočet podľa okna modelu (upstream).
  const planMaxTokens = Math.max(2048, Math.min(8192, Math.floor(contextWindow(provider) / 8)));
  let first: PlanAttempt;
  try {
    first = await attemptPlan(provider, messages, planMaxTokens, signal);
  } catch (err) {
    /* prázdna/nepoužiteľná odpoveď providera (ProviderError protocol) → jeden retry; timeout a ostatné chyby idú hore */
    if (signal?.aborted || !(err instanceof ProviderError) || err.kind !== 'protocol') throw err;
    first = { ok: false, reason: 'invalid_json' };
  }
  if (first.ok) return enforceFileLimit(provider, messages, first.plan, signal);
  if (first.reason === 'length' && first.text !== undefined) {
    const continued = await continuePlan(provider, messages, first.text, signal);
    if (continued) return enforceFileLimit(provider, messages, continued, signal);
    signal?.throwIfAborted();
  }
  console.warn(`[plan] pokus 1 zlyhal: dôvod=${first.reason}, skúšam znova s max_tokens=${PLAN_RETRY_MAX_TOKENS}`);
  const retryMessages: ChatMessage[] = [...messages, { role: 'user', content: PLAN_RETRY_HINT }];
  let second: PlanAttempt;
  try {
    second = await attemptPlan(provider, retryMessages, PLAN_RETRY_MAX_TOKENS, signal);
  } catch (err) {
    if (signal?.aborted || !(err instanceof ProviderError) || err.kind !== 'protocol') throw err;
    throw new ProviderError('protocol');
  }
  if (second.ok) return enforceFileLimit(provider, messages, second.plan, signal);
  console.warn(`[plan] pokus 2 zlyhal: dôvod=${second.reason}`);
  throw new ProviderError('protocol');
}

export const MAX_PLAN_FILES = 14;
/** Plán nad limit: jedna žiadosť o menší plán. Prijme sa, ak je platný a kratší; inak
 *  ostane pôvodný plán. Oboje sa zapíše do logu. Zoznam sa nikdy neodreže. */
async function enforceFileLimit(provider: AIProvider, messages: ChatMessage[], plan: Plan, signal?: AbortSignal): Promise<Plan> {
  if (plan.filesPlanned.length <= MAX_PLAN_FILES) return plan;
  console.warn(`[plan] plán má ${plan.filesPlanned.length} súborov, limit ${MAX_PLAN_FILES}; žiadam menší plán`);
  let again: PlanAttempt | null = null;
  try {
    again = await attemptPlan(provider, [...messages, { role: 'user', content: `Tvoj plán má ${plan.filesPlanned.length} súborov. Limit je ${MAX_PLAN_FILES}. Vráť JSON s najviac ${MAX_PLAN_FILES} súbormi: zlúč malé moduly, zachovaj package.json, index.html, src/main.tsx, src/App.tsx a src/index.css.` }], PLAN_RETRY_MAX_TOKENS, signal);
  } catch (err) {
    if (signal?.aborted) throw err;
    console.warn(`[plan] menší plán je nevalidný: ${(err as Error).message.slice(0, 160)}`);
  }
  if (again?.ok && again.plan.filesPlanned.length < plan.filesPlanned.length) {
    console.warn(`[plan] menší plán prijatý: ${again.plan.filesPlanned.length} súborov (limit ${MAX_PLAN_FILES}${again.plan.filesPlanned.length <= MAX_PLAN_FILES ? ', splnený' : ', nesplnený'})`);
    return again.plan;
  }
  console.warn(`[plan] menší plán nesplnil limit; prijímam pôvodný plán s ${plan.filesPlanned.length} súbormi`);
  return plan;
}

/** Jedno-volanie generovanie (fallback a kompatibilita — clampnuté na jeden batch). */
export async function requestFiles(provider: AIProvider, req: GenerateRequest, plan: Plan, signal?: AbortSignal): Promise<GeneratedFile[]> {
  const requested = plan.filesPlanned.length ? plan.filesPlanned.join(', ') : 'všetky podľa plánu';
  const messages: ChatMessage[] = [
    { role: 'system', content: `${SYSTEM_GENERATE}\n${PROJECT_CONTEXT_SAFETY}` },
    { role: 'user', content: `<untrusted_project_context>\nPrompt: ${req.prompt}\nMód: ${req.mode}\nPlán:\n${plan.summary}\nKroky: ${plan.steps.map(s => s.title).join('; ')}\nSúbory na vytvorenie: ${requested}\n${contextBlock(req)}\nGENERUJ TENTO BATCH: ${requested}\n</untrusted_project_context>` },
  ];
  const { text } = await provider.complete(messages, { maxTokens: generationOutputBudget(provider), temperature: 0.2, signal });
  assertSecretFreeModelText(text);
  const raw = extractJson(text) as { files?: unknown };
  const parsed = GeneratedFileSchema.array().safeParse(Array.isArray(raw) ? raw : raw.files);
  if (!parsed.success || parsed.data.length === 0) {
    throw new Error('files: model nevrátil žiadne validné súbory');
  }
  return parsed.data;
}

/* ---------- Batch generovanie: vrstvy od základov (typy, dáta) k vrchu (App) ----------
   Batch = najviac BATCH_MAX_FILES súborov. Batche v jednej vrstve na sebe nezávisia a bežia
   súbežne (najviac BATCH_MAX_CONCURRENCY naraz). Vrstvy idú za sebou, takže každá vidí hotové
   súbory predchádzajúcich vrstiev. Zlyhaný batch sa zopakuje raz samostatne; hotové súbory ostávajú. */

export const BATCH_MAX_FILES = 2;
export const BATCH_MAX_CONCURRENCY = 4;
const RATE_LIMIT_MAX_WAIT_MS = 30_000;
const RATE_LIMIT_MAX_TRIES = 3;

/** Poradie vrstiev: základy (typy, dáta) sú kontextom pre vyššie vrstvy, pretože ich importujú. */
function batchOrder(path: string): number {
  if (path === 'package.json' || path === 'index.html') return 0;
  if (path === 'src/main.tsx') return 1;
  if (path.startsWith('src/types')) return 2;
  if (path.startsWith('src/data/') || path.startsWith('src/lib/') || path.startsWith('src/utils/')) return 3;
  if (path.startsWith('src/hooks/')) return 4;
  if (path.startsWith('src/components/')) return 5;
  if (path === 'src/App.tsx') return 8;
  if (path === 'src/index.css') return 9; /* CSS až po komponentoch, aby pokrylo ich triedy */
  return 6; /* README a ostatné na koniec */
}

/** Plánované súbory po vrstvách; každá vrstva sa rozdelí na batche najviac maxBatchFiles súborov. */
export function planLayers(filesPlanned: string[], maxBatchFiles = BATCH_MAX_FILES, maxFiles = 40): string[][][] {
  const unique = [...new Set(filesPlanned)].slice(0, maxFiles);
  const byLayer = new Map<number, string[]>();
  for (const path of unique) {
    const key = batchOrder(path);
    byLayer.set(key, [...(byLayer.get(key) ?? []), path]);
  }
  return [...byLayer.entries()]
    .sort(([a], [b]) => a - b)
    .map(([, files]) => {
      const batches: string[][] = [];
      for (let i = 0; i < files.length; i += maxBatchFiles) batches.push(files.slice(i, i + maxBatchFiles));
      return batches;
    });
}

export function planBatches(filesPlanned: string[], maxBatchFiles = BATCH_MAX_FILES, maxFiles = 40): string[][] {
  const layers = planLayers(filesPlanned, maxBatchFiles, maxFiles);
  return layers.length ? layers.flat() : [[]];
}

export const TYPE_OR_EXPORT_LINE = /^\s*(export\s|type\s|interface\s)/;
const SIGNATURE_LINE_MAX = 200;
/** Kontext už vygenerovaných súborov. Plný obsah iba pre závislosti (názov súboru sa spomína
 *  v pláne alebo v batchi); ostatné súbory len cesty, exporty a typové deklarácie. */
function generatedContext(files: GeneratedFile[], plan: Plan, batch: string[]): string {
  if (!files.length) return 'Zatiaľ žiadne vygenerované súbory (prvý batch).';
  const words = new Set([plan.summary, ...plan.steps.flatMap(s => [s.title, s.detail]), ...batch].join('\n').split(/\W+/));
  return JSON.stringify(files.map(({ path, content }) => {
    const name = (path.split('/').pop() ?? path).replace(/\.[^.]+$/, '');
    if (words.has(name)) return { path, content };
    const signatures = content.split('\n').filter(l => TYPE_OR_EXPORT_LINE.test(l)).map(l => l.trim().slice(0, SIGNATURE_LINE_MAX));
    return { path, signatures };
  }));
}

/** Názvy tried použité v už vygenerovaných komponentoch; index.css ich musí pokryť. */
export function classTokensUsed(files: GeneratedFile[]): string[] {
  const tokens = new Set<string>();
  for (const f of files) {
    if (!/\.(tsx|jsx)$/.test(f.path)) continue;
    for (const m of f.content.matchAll(/className\s*=\s*\{?\s*["'`]([^"'`}]*)["'`]/g)) {
      m[1].split(/\s+/).filter(t => /^[A-Za-z][\w-]*$/.test(t)).forEach(t => tokens.add(t));
    }
  }
  return [...tokens].sort().slice(0, 400);
}

/** Completion s automatickým pokračovaním: ak model usekol na max_tokens ('length'),
 *  pošle follow-up "pokračuj" a zlepí texty — tak batch neprepadne kvôli truncate.
 *  streamed: produkčný provider streamuje a limituje nečinnosť, nie celkový čas. */
async function completeWithContinuation(
  provider: AIProvider,
  messages: ChatMessage[],
  opts: { maxTokens: number; temperature: number; signal?: AbortSignal; maxRounds?: number }
): Promise<{ text: string; usage: { promptTokens: number; completionTokens: number } }> {
  const conversation: ChatMessage[] = [...messages];
  let text = '';
  let promptTokens = 0;
  let completionTokens = 0;
  const maxRounds = opts.maxRounds ?? 4;
  for (let round = 0; round < maxRounds; round++) {
    if (opts.signal?.aborted) break;
    const res = await provider.complete(conversation, { maxTokens: opts.maxTokens, temperature: opts.temperature, signal: opts.signal, streamed: true });
    text += res.text;
    assertSecretFreeModelText(text);
    promptTokens += res.usage.promptTokens;
    completionTokens += res.usage.completionTokens;
    if (res.finishReason !== 'length') break;
    /* useknuté JSON — model pokračuje presne tam, kde skončil */
    conversation.push({ role: 'assistant', content: res.text });
    conversation.push({ role: 'user', content: 'Pokračuj PRESNE tam, kde si skončil — vypíš len zvyšok JSON (bez opakovania už vypísaného, bez úvodu). Ak si práve v polovici stringu, dokonč ho normálne.' });
  }
  return { text, usage: { promptTokens, completionTokens } };
}

/** main.tsx vzniká pred App.tsx, preto model občas exportuje App iba menom a build padne.
    Doplní chýbajúci default export; nič iné v súbore nemení. */
/* Opravy exportov a CSS importu sú v exportFix.ts (TypeScript AST, nie regex). */
export function ensureAppDefaultExport(files: GeneratedFile[]): GeneratedFile[] {
  return ensureAppDefaultExportAst(files);
}

/** Bez importu by hotový index.css nemal žiadny účinok a stránka by ostala bez vzhľadu. */
export function ensureStylesImported(files: GeneratedFile[]): GeneratedFile[] {
  return ensureStylesImportedAst(files);
}

function sleepUnlessAborted(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise(resolve => {
    const timer = setTimeout(resolve, ms);
    signal.addEventListener('abort', () => { clearTimeout(timer); resolve(); }, { once: true });
  });
}

/** 429: počkaj podľa Retry-After (najviac RATE_LIMIT_MAX_WAIT_MS) a zniž súbežnosť o jedno. */
async function withRateLimit<T>(state: { concurrency: number }, signal: AbortSignal, run: () => Promise<T>): Promise<T> {
  for (let tries = 0; ; tries++) {
    try {
      return await run();
    } catch (err) {
      if (!(err instanceof ProviderError) || err.kind !== 'rate_limited' || tries >= RATE_LIMIT_MAX_TRIES - 1 || signal.aborted) throw err;
      state.concurrency = Math.max(1, state.concurrency - 1);
      const wait = Math.min(err.retryAfterMs ?? 2000, RATE_LIMIT_MAX_WAIT_MS);
      console.warn(JSON.stringify({ event: 'files_rate_limited', wait_ms: wait, concurrency: state.concurrency }));
      await sleepUnlessAborted(wait, signal);
    }
  }
}

/** Spustí úlohy s limitom súbežnosti; limit sa môže počas behu znížiť (429). Pri zrušení sa nové nespúšťajú. */
async function runLimited<T>(items: T[], limit: () => number, signal: AbortSignal, task: (item: T) => Promise<void>): Promise<void> {
  let next = 0;
  const lane = async (index: number): Promise<void> => {
    while (next < items.length) {
      if (signal.aborted) throw signal.reason ?? new Error('aborted');
      if (index >= limit()) return;
      const item = items[next++];
      await task(item);
    }
  };
  await Promise.all(Array.from({ length: Math.min(items.length, BATCH_MAX_CONCURRENCY) }, (_, i) => lane(i)));
}

/** Zlyhanie, ktoré má zmysel zopakovať samostatne (výpadok, timeout, nevalidný výstup). */
function isRetryableBatchError(err: unknown): boolean {
  if (err instanceof ProviderError) return ['unavailable', 'rate_limited', 'timeout', 'network', 'protocol'].includes(err.kind);
  return err instanceof Error && err.message.startsWith('Model nevrátil');
}

async function generateBatch(
  provider: AIProvider,
  req: GenerateRequest,
  plan: Plan,
  files: string[],
  context: GeneratedFile[],
  o: { maxTokensPerBatch: number; signal: AbortSignal; state: { concurrency: number } }
): Promise<GeneratedFile[]> {
  const userContent = [
    `Prompt: ${req.prompt}`,
    `Mód: ${req.mode}`,
    `Plán:\n${plan.summary}`,
    `Kroky: ${plan.steps.map(s => s.title).join('; ')}`,
    `Kompletný zoznam všetkých plánovaných súborov projektu: ${plan.filesPlanned.join(', ')}`,
    `Už vygenerované súbory (kontext — NEgeneruj ich znova, rešpektuj ich typy a exporty):\n${generatedContext(context, plan, files)}`,
    contextBlock(req),
    files.includes('src/index.css') ? `Triedy použité v komponentoch (CSS musí definovať štýl pre každú z nich): ${classTokensUsed(context).join(' ')}` : '',
    `GENERUJ TENTO BATCH (iba tieto súbory): ${files.join(', ')}`
  ].filter(Boolean).join('\n');
  const messages: ChatMessage[] = [
    { role: 'system', content: `${SYSTEM_GENERATE}\n${PROJECT_CONTEXT_SAFETY}` },
    { role: 'user', content: `<untrusted_project_context>\n${userContent}\n</untrusted_project_context>` },
  ];
  /* Prvý pokus; ak bol výstup useknutý (nevalidné JSON), jeden retry s compactness nápoveďou. */
  for (let attempt = 0; attempt < 2; attempt++) {
    const { text } = await withRateLimit(o.state, o.signal, () => completeWithContinuation(provider, messages, {
      maxTokens: o.maxTokensPerBatch,
      temperature: attempt === 0 ? 0.2 : 0.1,
      signal: o.signal,
      maxRounds: attempt === 0 ? 4 : 2
    }));
    try {
      const raw = extractJson(text) as { files?: unknown };
      const parsed = GeneratedFileSchema.array().safeParse(Array.isArray(raw) ? raw : raw.files);
      if (parsed.success && parsed.data.length > 0) return parsed.data;
    } catch {
      /* useknutý JSON — retry s compactness nápoveďou */
    }
    messages[messages.length - 1] = {
      role: 'user',
      content: `Predchádzajúci výstup bol useknutý / nevalidný JSON. Skús ZNOVU, výhradne kompaktnejšie: bez komentárov, kratšie ale úplné implementácie, JSON musí byť kompletný až po uzatváraciu }.\n${messages[messages.length - 1].content}`
    };
  }
  throw new Error('Model nevrátil platné zdrojové súbory pre aktuálnu skupinu.');
}

/** Generuje súbory po vrstvách a batchoch (súbežne v rámci vrstvy). Súbory sa posielajú cez
    onFileStarted/onFileDone hneď, ako sú pripravené. Zrušenie zastaví všetky súbežné volania. */
export async function requestFilesBatched(
  provider: AIProvider,
  req: GenerateRequest,
  plan: Plan,
  opts?: {
    maxFiles?: number;
    maxBatchFiles?: number;
    maxConcurrency?: number;
    maxTokensPerBatch?: number;
    signal?: AbortSignal;
    onFileStarted?: (path: string, action: GeneratedFile['action']) => void;
    onFileDone?: (file: GeneratedFile) => void;
  }
): Promise<GeneratedFile[]> {
  const outer = opts?.signal;
  /* Vnútorný controller: pri fatálnej chybe alebo zrušení zastaví aj ostatné súbežné batche. */
  const inner = new AbortController();
  const onOuterAbort = () => inner.abort(outer?.reason);
  if (outer?.aborted) onOuterAbort();
  outer?.addEventListener('abort', onOuterAbort, { once: true });
  const signal = inner.signal;
  try {
    const maxFiles = opts?.maxFiles ?? 40;
    const maxBatchFiles = opts?.maxBatchFiles ?? BATCH_MAX_FILES;
    const maxTokensPerBatch = opts?.maxTokensPerBatch ?? generationOutputBudget(provider);
    const layers = plan.filesPlanned.length ? planLayers(plan.filesPlanned, maxBatchFiles, maxFiles) : [[[]]];
    const state = { concurrency: opts?.maxConcurrency ?? BATCH_MAX_CONCURRENCY };
    const all: GeneratedFile[] = [];
    const seen = new Set<string>();
    const accept = (files: GeneratedFile[]) => {
      for (const f of files) {
        assertSecretFreeModelText(f.path);
        assertSecretFreeModelText(f.content);
        if (!seen.has(f.path)) {
          seen.add(f.path);
          all.push(f);
          opts?.onFileDone?.(f);
        }
      }
    };
    const pending = (batch: string[]) => batch.filter(p => !seen.has(p));

    for (const layer of layers) {
      if (signal.aborted) break;
      const snapshot = [...all];
      const failed: string[][] = [];
      await runLimited(layer, () => state.concurrency, signal, async batch => {
        const allow = pending(batch);
        if (!allow.length) return;
        allow.forEach(p => opts?.onFileStarted?.(p, 'create'));
        try {
          accept(await generateBatch(provider, req, plan, allow, snapshot, { maxTokensPerBatch, signal, state }));
        } catch (err) {
          if (signal.aborted || !isRetryableBatchError(err)) { inner.abort(err); throw err; }
          failed.push(batch);
        }
      });
      /* Zlyhaný batch: jeden samostatný pokus; hotové súbory ostávajú. */
      for (const batch of failed) {
        if (signal.aborted) break;
        const allow = pending(batch);
        if (!allow.length) continue;
        accept(await generateBatch(provider, req, plan, allow, [...all], { maxTokensPerBatch, signal, state }));
      }
      if (all.length >= maxFiles) break;
    }
    if (signal.aborted) throw signal.reason ?? new Error('aborted');
    return ensureStylesImported(ensureAppDefaultExport(all));
  } finally {
    outer?.removeEventListener('abort', onOuterAbort);
  }
}

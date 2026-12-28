/* Životný cyklus modelov Mistral: model → dátum vypnutia → náhrada, so zdrojom.
   Zdroj dátumov: https://docs.mistral.ai/models (prehľad modelov, stĺpce deprecation a retirement; overené 26. 12. 2026).
   Model s verified=false má dátum z tretej strany alebo nekompletný. Takýto dátum iba varuje a NIKDY neblokuje. */

export interface ModelLifecycleEntry {
  model: string;
  deprecatedOn: string;
  retiresOn: string;
  replacement: string;
  verified: boolean;
  source: string;
}

const MISTRAL_MODELS_SOURCE = 'https://docs.mistral.ai/models';

export const MODEL_LIFECYCLE: readonly ModelLifecycleEntry[] = Object.freeze([
  { model: 'codestral-latest', deprecatedOn: '2026-11-30', retiresOn: '2026-12-31', replacement: 'mistral-large-latest', verified: true, source: MISTRAL_MODELS_SOURCE + ' (codestral-2508 / codestral-latest)' },
  { model: 'codestral-2508', deprecatedOn: '2026-11-30', retiresOn: '2026-12-31', replacement: 'mistral-large-latest', verified: true, source: MISTRAL_MODELS_SOURCE + ' (codestral-2508)' },
  { model: 'devstral-latest', deprecatedOn: '2026-05-22', retiresOn: '2026-07-31', replacement: 'mistral-medium-latest', verified: true, source: MISTRAL_MODELS_SOURCE + ' (devstral-2512)' },
  { model: 'devstral-medium-latest', deprecatedOn: '2026-05-22', retiresOn: '2026-07-31', replacement: 'mistral-medium-latest', verified: true, source: MISTRAL_MODELS_SOURCE + ' (devstral-2512)' },
  { model: 'mistral-large-2512', deprecatedOn: '2026-10-31', retiresOn: '2027-04-30', replacement: 'mistral-large-latest', verified: false, source: 'dátum vypnutia z tretej strany; overiť na ' + MISTRAL_MODELS_SOURCE },
  { model: 'mistral-medium-3-5', deprecatedOn: '2026-10-31', retiresOn: '2027-04-30', replacement: 'mistral-medium-latest', verified: true, source: MISTRAL_MODELS_SOURCE + ' (Mistral Medium 3.5)' },
  { model: 'mistral-medium-latest', deprecatedOn: '2026-10-31', retiresOn: '2027-04-30', replacement: 'mistral-medium-latest', verified: true, source: MISTRAL_MODELS_SOURCE + ' (alias na Medium 3.5)' },
]);

/** Staré voľby v ponuke a v uloženom výbere používateľa → náhrada. Nikdy nespadnú, iba sa presmerujú. */
export const LEGACY_CHOICE_REDIRECTS: Readonly<Record<string, string>> = Object.freeze({
  codestral: 'mistral-large',
  devstral: 'mistral-large',
});

/** Historické id z routera → presný model v záznamoch o spotrebe. Iba na čítanie starých záznamov. */
export const HISTORICAL_ROUTE_MODELS: Readonly<Record<string, string>> = Object.freeze({
  codestral: 'codestral-latest',
});

export type ModelStatus = 'active' | 'deprecated' | 'retired' | 'unknown';

const DAY_MS = 86_400_000;
const isoDay = (today: Date) => today.toISOString().slice(0, 10);

function entryFor(model: string): ModelLifecycleEntry | undefined {
  return MODEL_LIFECYCLE.find(entry => entry.model === model);
}

/** Stav modelu k dátumu. Model bez záznamu je 'active' (nie je v tabuľke, nevieme o ňom nič zlé). */
export function modelStatus(model: string, today: Date = new Date()): ModelStatus {
  const entry = entryFor(model);
  if (!entry) return 'active';
  const day = isoDay(today);
  if (entry.verified && day >= entry.retiresOn) return 'retired';
  if (day >= entry.deprecatedOn) return 'deprecated';
  return 'active';
}

/** Model, ktorý sa smie ponúknuť alebo použiť. Vypnutý (overený) model vráti náhradu; inak pôvodný. */
export function replacementFor(model: string, today: Date = new Date()): string {
  if (modelStatus(model, today) !== 'retired') return model;
  return entryFor(model)!.replacement;
}

/** Presmerovanie starej voľby z klienta (napr. uložený výber 'devstral'). Neznáme voľby ostávajú nezmenené. */
export function redirectLegacyChoice(choice: string): string {
  return LEGACY_CHOICE_REDIRECTS[choice] ?? choice;
}

/** Varovania pre štart servera: deprecated modely a overené vypnutia do 60 dní. Neobsahuje žiadny kľúč. */
export function lifecycleWarnings(models: readonly string[], today: Date = new Date()): string[] {
  const out: string[] = [];
  for (const model of new Set(models)) {
    const entry = entryFor(model);
    if (!entry) continue;
    const status = modelStatus(model, today);
    if (status === 'retired') {
      out.push(`model ${model} je vypnutý od ${entry.retiresOn}; používa sa náhrada ${entry.replacement}`);
      continue;
    }
    const days = Math.ceil((Date.parse(entry.retiresOn) - today.getTime()) / DAY_MS);
    if (status === 'deprecated' || (entry.verified && days <= 60)) {
      out.push(`model ${model} je zastaraný, vypne sa ${entry.retiresOn}${entry.verified ? '' : ' (dátum neoverený)'}; náhrada ${entry.replacement}`);
    }
  }
  return out;
}

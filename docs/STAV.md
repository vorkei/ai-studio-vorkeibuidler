# Stav prác

Denník priebehu. Pri pokračovaní najprv tento súbor, potom `git status` a `git log -n 10`.

## Východiskový stav (30. 12. 2026, commit `c2ff0f2`)

| Kontrola | Výsledok |
|---|---|
| `npm install`, `npm ci` | zlyhá: priamy `esbuild ^0.25` je v rozpore s Vite 8 |
| `tsc --noEmit`, `vite build` | prejde |
| `npm test` | 55 testov prejde, ale pravidlá databázy kontrolujú len ako text a PWA test bez `dist/` potichu prejde |
| Playwright | 7 testov prejde, dva z nich občas spadnú |
| CI, README | chýbajú |

## Overené vopred

| Vec | Stav | Dôkaz |
|---|---|---|
| Duplikát so všetkými verziami, cloud pri plnom úložisku, práca bez spojenia, overený token pre `/api/generate` | UŽ SPLNENÉ | `e2e/critical.spec.ts` |
| `@google/genai` 2.32.0: `thinking_level` je `minimal`, `low`, `medium`, `high`, `xhigh` | overené | `node_modules/@google/genai/**/*.d.ts` |
| Konečné stavy: `completed`, `incomplete`, `failed`, `cancelled`, `budget_exceeded`, priebežný `requires_continuation` | overené | tamže |
| Server nemá žiadny prístup do Firestore (len overuje tokeny) | platí, týka sa fázy 3 | `server/firebaseAuth.ts` |

## Priebeh

| Fáza/bod | Stav | Dôkaz | Commit |
|---|---|---|---|

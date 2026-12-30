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
| 1. Základ: `npm ci`, oxlint, testy pravidiel v emulátore, CI, README | hotovo | CI `check` a `browser` na `11bfb13` prešli | `8a314b5` až `d26dcb6` |
| 2.1 Neuložený editor | hotovo | Playwright F2.1 | `5063d34` |
| 2.2, 2.3 Úplnosť odpovede a náhodný oddeľovač | hotovo | `npm run test:ai`, Playwright F2.2 | `5ae903d`, `5063d34` |
| 2.4 Poradie správ (`seq`) | hotovo | Playwright F2.4, 20 kôl vrátane 15 uložených naraz | `0804c7c` |
| 2.5 Šablóna vždy nový projekt | hotovo | Playwright F2.5 | `5063d34` |
| 2.6, 2.7 Limity 8 000 / 40 000, nič sa neskracuje, plán zvlášť | hotovo | Playwright F2.6, F2.7, `npm run test:unit` | `69eb6d9`, `0804c7c` |
| 2.8 Viac súborov, gzip nad 900 KiB, oznam pri väčšom | hotovo | Playwright F2.8, `npm run test:unit` | `69eb6d9`, `0804c7c` |
| 2.9 IndexedDB podľa účtu a presun starých dát | hotovo | Playwright F2.9, `npm run test:persistence` | `51d370b` |
| 2.10 Značky vymazaných projektov | hotovo | Playwright F2.10 (dva kontexty), `e2e/rules.spec.ts` | `69eb6d9`, `0804c7c` |

Osem nových testov (F2.4, F2.6, F2.7, F2.8, F2.10) na starom klientovi `11bfb13` zlyhalo a na novom prešlo. Starý klient s novými pravidlami prešiel všetkými staršími testami, takže pravidlá sa dajú nasadiť vopred.

## Rozhodnutia a zistenia

- **Verzia nad 1 MiB:** telo verzie je v jednom dokumente ako text do 900 KiB, inak zbalené cez gzip v poli `gz`. Keď sa nezmestí ani tak, ostane v zariadení a appka ponúkne Export.
- **`string.size()` v pravidlách:** v emulátore počíta znaky, nie bajty. Produkcia je NEOVERENÁ, preto majú pravidlá trojnásobok znakových limitov a platia v oboch prípadoch.
- **Poradie nasadenia:** najprv `firestore.rules`, potom klient. Nový klient so starými pravidlami by do cloudu neuložil.
- **Fáza 7:** nové ikony od používateľa robí samostatná vetva `pwa-ikony`. Pred fázou 7 treba pozrieť, či je v `main`. Ak nie, zdroj je v súboroch projektu `claudeprojekt/pwa-ikony/vorkei-pwa.zip`.

## NEOVERENÉ

- Skutočné prihlásenie cez Google a živé Gemini.
- Pravidlá a appka v produkcii.

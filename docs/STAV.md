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
| Server nemá žiadny prístup do Firestore (len overuje tokeny) | platilo do fázy 3 | `server/firebaseAuth.ts` |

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
| 3.1 GitHub relácie: úložisko, väzba na účet, AES-256-GCM | hotovo | `npm run test:github` (cudzí účet 403, bez prihlásenia 401) | `ab48a67` |
| 3.2 Limity a denný strop v transakcii | hotovo | `npm run test:limits`, `e2e/server-store.spec.ts` (dva procesy naraz) | `80e62b0` |
| 3.3 Odhlásenie a vyčistenie zariadenia | hotovo | `e2e/signout.spec.ts` | `54ced68` |
| 3.4 až 3.7 Hlavičky, HTTP kontrakty, kompresia, produkčný štart | hotovo, zobrazenie v AI Studiu NEOVERENÉ | `npm run test:server`, `critical.spec.ts` proti produkčnému zostaveniu | `7f9d804` |
| 3.8 Súbory a logy bez osobných údajov | hotovo | `npm run test:security` | `69c72f8`, `8d4ad8b` |
| 3.9 Jeden limit príloh | hotovo | `npm run test:contracts`, `e2e/attachments.spec.ts` | `4b8392a` |
| Navyše: export verzie načítanej z cloudu | hotovo | `e2e/export.spec.ts` | `4e96aab` |

Osem nových testov (F2.4, F2.6, F2.7, F2.8, F2.10) na starom klientovi `11bfb13` zlyhalo a na novom prešlo. Starý klient s novými pravidlami prešiel všetkými staršími testami, takže pravidlá sa dajú nasadiť vopred.

## Rozhodnutia a zistenia

- **Verzia nad 1 MiB:** telo verzie je v jednom dokumente ako text do 900 KiB, inak zbalené cez gzip v poli `gz`. Keď sa nezmestí ani tak, ostane v zariadení a appka ponúkne Export.
- **`string.size()` v pravidlách:** v emulátore počíta znaky, nie bajty. Produkcia je NEOVERENÁ, preto majú pravidlá trojnásobok znakových limitov a platia v oboch prípadoch.
- **Poradie nasadenia:** najprv `firestore.rules`, potom klient. Nový klient so starými pravidlami by do cloudu neuložil.
- **Fáza 3, koniec:** `npm run lint`, `lint:code`, `build`, `contracts:check` prešli, `npm test` 99 z 99, Playwright 56 z 56.
- **Limity AI:** 20 požiadaviek za minútu a 50 za deň na účet, 10 USD za deň pre všetkých. Deň sa mení o polnoci UTC. Cena sa počíta podľa cenníka `gemini-helium` (30. 12. 2026: vstup 1,50 USD, výstup vrátane premýšľania 7,50 USD za milión tokenov), pri zastavenej odpovedi je to odhad.
- **Úložisko servera:** kolekcia `serverState`, klientom zatvorená. Keď nie je dostupná, `/api/generate` odpovie 503 namiesto neobmedzeného míňania.
- **Prílohy:** 10 súborov, 5 MB obrázok, 200 KB text, spolu 12 MB, teda 16 MB v base64. Cloud Run prijme najviac 32 MiB.
- **CSP** len hlási (`Report-Only`), vynútené je iba `frame-ancestors`.
- **Vypršanie prihlásenia** zariadenie nečistí, čistí iba odhlásenie, ktoré spustil človek.
- **Fáza 7:** nové ikony od používateľa robí samostatná vetva `pwa-ikony`. Pred fázou 7 treba pozrieť, či je v `main`. Ak nie, zdroj je v súboroch projektu `claudeprojekt/pwa-ikony/vorkei-pwa.zip`.

## NEOVERENÉ

- Skutočné prihlásenie cez Google a živé Gemini.
- Pravidlá a appka v produkcii.
- Prístup servera do Firestore v produkcii (rola `roles/datastore.user`), správanie na Cloud Run, zobrazenie v ráme AI Studia.
- Presnosť odhadu ceny pri odpovediach zastavených uprostred.

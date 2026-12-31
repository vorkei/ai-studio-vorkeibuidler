# VORKEI

Webová aplikácia, v ktorej človek opíše po slovensky, čo potrebuje, a model Gemini mu vytvorí hotovú stránku alebo appku v jednom HTML súbore. Výsledok hneď vidí v náhľade, upravuje ho v chate alebo priamo v kóde a na konci si ho stiahne alebo pošle do GitHub repozitára.

**Stav:** kód je hotový a overený lokálne aj v CI. K 31. 12. 2026 appka nie je nasadená. Skutočné prihlásenie cez Google, živé Gemini, Cloud Run a export do skutočného GitHubu sú **neoverené**, úplný zoznam je v [docs/STAV.md](docs/STAV.md#neoverené).

## Čo appka vie

- **Tvorba z opisu.** Zadanie do 8 000 znakov, štyri šablóny na začiatok, rovno tvorba alebo najprv plán na schválenie. Dôkladnosť AI má tri stupne: Rýchly, Vyvážený, Detailný.
- **Prílohy.** Najviac 10 súborov, obrázok do 5 MB, text do 200 KB, spolu 12 MB.
- **Chat nad projektom.** Ďalšie úpravy, otázky bez zmeny kódu a zoznam rozhodnutí, ktoré platia pri každej úprave.
- **Náhľad.** Tri šírky, výber prvku, ktorý má AI zmeniť, a kontrola rozloženia. Každá nová verzia sa sama skontroluje a podľa režimu aj opraví (Rýchly nikdy, Vyvážený raz, Detailný dvakrát). Appka v náhľade je oddelená od VORKEI.
- **Verzie.** Každá zmena je nová verzia. Dá sa zobraziť, porovnať, pripnúť, premenovať, obnoviť aj zmazať.
- **Editor kódu** pre všetky súbory verzie.
- **Ukladanie.** Vždy v prehliadači, po prihlásení cez Google aj vo Firestore. Práca bez spojenia sa odošle neskôr a zmeny z dvoch zariadení sa spoja.
- **Export.** HTML, ZIP alebo GitHub. Pred zápisom do existujúceho repozitára človek vidí prehľad zmien.
- **Účet a údaje.** Export všetkých údajov, trvalé zmazanie účtu, odhlásenie, ktoré vyčistí zariadenie. Právny text na tejto stránke je návrh, ktorý musí skontrolovať právnik.
- **Inštalácia.** PWA, ktorá sa otvorí aj bez internetu. Na novú verziu prejde, až keď to človek potvrdí.

Tvorba s AI vyžaduje prihlásenie a má denné limity: 50 požiadaviek na účet a 10 USD spolu pre všetkých.

## Technológie

| Časť | Čo používa |
|---|---|
| Klient | React 19, TypeScript, Vite, Tailwind CSS 4, zustand, vite-plugin-pwa |
| Server | Node.js, ktorý púšťa TypeScript priamo, Express 4, `@google/genai` |
| Údaje a prihlásenie | Firebase Authentication, Firestore, v prehliadači IndexedDB |
| Spoločné schémy | zod, z nich vzniká `openapi.json` |
| Testy | vlastný spúšťač nad `node:assert`, Playwright, axe, emulátory Firebase |
| Prevádzka | Docker, Cloud Run, GitHub Actions |

## Lokálne spustenie

Potrebuješ Node.js 22.18 alebo novší. Jediný správca balíkov je npm.

```bash
npm ci
cp .env.example .env   # doplň hodnoty
npm run dev            # http://localhost:3000
```

Bez `GEMINI_API_KEY` sa appka spustí, iba tvorba s AI vypíše, že kľúč chýba. Prihlasovacia obrazovka používa skutočný projekt Firebase zo súboru `firebase-applet-config.json`.

Produkčné zostavenie:

```bash
npm run build
NODE_ENV=production npm start
```

V produkcii sa server bez `GEMINI_API_KEY`, `APP_URL` alebo `SESSION_SECRET` nespustí a napíše, čo chýba. Na skúšku na vlastnom počítači nastav `APP_URL=http://localhost:3000` a `SERVER_STORE=memory`. Či beží, povie `/healthz` alebo `/health`.

## Premenné prostredia

Vzor je v `.env.example`. Skutočné hodnoty do repozitára nepatria.

| Premenná | Načo je |
|---|---|
| `GEMINI_API_KEY` | volanie modelu Gemini na serveri |
| `GEMINI_MODEL` | názov modelu, predvolene `gemini-helium`. Denný strop nákladov počíta s jeho cenami |
| `APP_URL` | verejná adresa appky, z nej vzniká aj návratová adresa GitHub prihlásenia |
| `SESSION_SECRET` | šifruje GitHub tokeny a podpisuje cookies. V produkcii povinný, aspoň 32 náhodných bajtov (`openssl rand -hex 32`) |
| `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET` | GitHub OAuth aplikácia pre export, návratová adresa je `<APP_URL>/auth/callback` |
| `SERVER_STORE` | `firestore` alebo `memory`, kde sú GitHub pripojenia a limity. V produkcii predvolene `firestore`, pri vývoji `memory` |
| `DAILY_REQUESTS_PER_ACCOUNT` | požiadavky na AI za deň na jeden účet, predvolene 50 |
| `DAILY_COST_LIMIT_USD` | odhadovaná cena AI za deň pre všetkých spolu, predvolene 10 |
| `FRAME_ANCESTORS` | stránky, ktoré smú appku v produkcii zobraziť v ráme, oddelené čiarkou |
| `PORT` | port servera, predvolene 3000 |
| `NODE_ENV` | `production` zapne ostrý režim: zostavený klient, povinné nastavenia, logy ako JSON |
| `DISABLE_HMR` | `true` vypne živé obnovovanie, nastavuje ho AI Studio |
| `SSE_HEARTBEAT_MS` | ako často server počas tvorby udržiava spojenie, predvolene 15 sekúnd |
| `MODEL_SILENCE_MS`, `MODEL_TIMEOUT_MS` | ako dlho smie model mlčať a ako dlho smie odpovedať, predvolene 3 a 15 minút |

Premenné iba pre testy: `VITE_E2E` pripojí klienta na emulátory Firebase a **nikdy nepatrí do nasadenej appky**, `FIRESTORE_EMULATOR_HOST` pripojí na emulátor server, `GOOGLE_GEMINI_BASE_URL` nahradí Gemini miestnym serverom. `E2E_BASE_URL`, `E2E_CHANNEL`, `RULES_FILE` a `SNIMKY` vysvetľuje [e2e/README.md](e2e/README.md).

## Testy a kontroly

| Príkaz | Čo overí |
|---|---|
| `npm run check` | všetko okrem prehliadača: typy, lint, zostavenie, testy, kontrakty |
| `npm run lint` | typy (`tsc`) |
| `npm run lint:code` | oxlint pre TypeScript a React, ESLint pre `firestore.rules` |
| `npm test` | 15 kategórií testov. Najprv treba `npm run build`. Jednu kategóriu spustí napríklad `npm run test:unit`, všetky názvy sú v `package.json` |
| `npm run contracts:check` | spätná kompatibilita `openapi.json` |
| `npm run contracts:openapi` | nič neoveruje, po zmene schém znova vytvorí `openapi.json` |
| `npm run test:e2e` | prehliadač a pravidlá databázy v emulátore, pozri [e2e/README.md](e2e/README.md) |
| `npm run eval` | meranie kvality AI, predvolene na vzorových appkách a zadarmo, pozri [docs/HODNOTENIE.md](docs/HODNOTENIE.md) |
| `npm run smoke -- https://…` | kontrola nasadenej appky bez prihlásenia a bez platenia, pozri [docs/SMOKE-TEST.md](docs/SMOKE-TEST.md) |

TypeScript a React kontroluje oxlint, lebo `typescript-eslint` zatiaľ nepodporuje TypeScript 7. Rady pre React Compiler sú vypnuté, projekt ho nepoužíva.

## Štruktúra priečinkov

| Cesta | Obsah |
|---|---|
| `server.ts` | štart servera, bezpečnostné hlavičky, `/api/generate`, `/api/usage`, podávanie zostaveného klienta |
| `server/` | volanie Gemini a pokyny preň, kontrola odpovede, overenie prihlásenia, limity, GitHub, úložisko, logy |
| `shared/contracts/` | schémy spoločné pre klienta a server, `openapi.json` |
| `src/app/`, `src/components/` | rám appky, adresy obrazoviek, okná a spoločné prvky v `ui/` |
| `src/features/` | obrazovky: domov, chat, pracovisko s náhľadom, šablóny (`editor/`), účet |
| `src/stores/` | stav appky (zustand), jednotlivé časti sú v `app/` |
| `src/services/` | ukladanie (`persistence/`), prihlásenie, prúd odpovede, export, inštalácia, aktualizácia |
| `src/lib/` | Firebase, navigácia, porovnanie verzií, drobné pomôcky |
| `public/` | ikony a obrázky PWA |
| `scripts/tests/` | testy bez prehliadača |
| `scripts/eval/`, `scripts/smoke/` | meranie kvality AI a kontrola nasadenej appky |
| `e2e/` | testy v prehliadači a testy pravidiel databázy |
| `firestore.rules`, `security_spec.md` | pravidlá databázy a útoky, ktoré musia odmietnuť |
| `firebase*.json`, `firestore.indexes.json` | nastavenie Firebase a emulátorov. Konfigurácia klienta je verejná, nie je to tajomstvo |
| `Dockerfile`, `.github/workflows/ci.yml` | obraz pre Cloud Run a kontroly na GitHube |
| `aistudio/` | kópia inej aplikácie, nie je súčasťou tejto a nemení sa |

## Dokumentácia

| Súbor | Kedy ho otvoriť |
|---|---|
| [docs/NASADENIE.md](docs/NASADENIE.md) | nasadenie a návrat. Pravidlá databázy idú vždy pred appkou |
| [docs/SMOKE-TEST.md](docs/SMOKE-TEST.md) | kontrola po nasadení, skript a sedem ručných krokov |
| [docs/STAV.md](docs/STAV.md) | čo je hotové, dôkazy, rozhodnutia a čo je neoverené |
| [docs/HODNOTENIE.md](docs/HODNOTENIE.md) | meranie kvality AI |
| [e2e/README.md](e2e/README.md) | testy v prehliadači |
| [security_spec.md](security_spec.md) | zásady a útoky na pravidlá databázy (po anglicky) |
| `docs/podklady-*.md` | pôvodné návrhy od Gemini, z ktorých sa vychádzalo. Neopisujú súčasný kód |

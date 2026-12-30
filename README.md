# VORKEI

Webová aplikácia, v ktorej používateľ opíše po slovensky, čo potrebuje, a model Gemini mu vytvorí hotovú stránku alebo appku v jednom HTML súbore. Projekty, správy a verzie sa ukladajú v prehliadači a po prihlásení cez Google aj do Firestore. Výsledok sa dá stiahnuť alebo poslať do GitHub repozitára.

## Spustenie

Potrebuješ Node.js 22.18 alebo novší. Jediný správca balíkov je npm.

```bash
npm ci
cp .env.example .env   # doplň hodnoty
npm run dev            # http://localhost:3000
```

Produkčné zostavenie:

```bash
npm run build
NODE_ENV=production npm start
```

## Premenné prostredia

| Premenná | Načo je |
|---|---|
| `GEMINI_API_KEY` | volanie modelu Gemini na serveri |
| `APP_URL` | verejná adresa appky, z nej vzniká aj návratová adresa GitHub prihlásenia |
| `SESSION_SECRET` | podpis prihlasovacích cookies pre GitHub |
| `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET` | GitHub OAuth aplikácia pre export, návratová adresa je `<APP_URL>/auth/callback` |
| `PORT` | port servera, predvolene 3000 |
| `DISABLE_HMR` | `true` vypne živé obnovovanie, nastavuje ho AI Studio |

Verejná konfigurácia Firebase je v `firebase-applet-config.json`.

## Kontroly

| Príkaz | Čo overí |
|---|---|
| `npm run check` | všetko okrem prehliadača: typy, lint, zostavenie, testy, kontrakty |
| `npm run lint` | typy (`tsc`) |
| `npm run lint:code` | oxlint pre TypeScript a React, ESLint pre `firestore.rules` |
| `npm test` | jednotkové, kontraktové, serverové a PWA testy. Najprv treba `npm run build` |
| `npm run contracts:check` | spätná kompatibilita `openapi.json` |
| `npm run test:e2e` | prehliadač a pravidlá databázy v emulátore, pozri [e2e/README.md](e2e/README.md) |

TypeScript a React kontroluje oxlint, lebo `typescript-eslint` zatiaľ nepodporuje TypeScript 7. Rady pre React Compiler sú vypnuté, projekt ho nepoužíva.

## Kde čo je

| Cesta | Obsah |
|---|---|
| `server.ts`, `server/` | Express server: Gemini, overenie prihlásenia, GitHub |
| `src/` | React klient |
| `shared/contracts/` | spoločné schémy klienta a servera |
| `firestore.rules`, `security_spec.md` | pravidlá databázy a útoky, ktoré musia odmietnuť |
| `docs/STAV.md` | priebeh prác a dôkazy |
| `aistudio/` | kópia inej aplikácie, nie je súčasťou tejto a nemení sa |

Pravidlá databázy sa nasadzujú samostatne a vždy pred novým klientom.

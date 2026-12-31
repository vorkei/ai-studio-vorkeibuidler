# Smoke test nasadenej appky

**Stav:** skript je overený proti miestnemu produkčnému serveru. Nasadená adresa a ručné kroky sú NEOVERENÉ.

Rýchla odpoveď na otázku „žije to a dá sa to pustiť k ľuďom?“ Má dve časti: skript, ktorý nikoho neprihlási a nič nestojí, a sedem krokov, ktoré musí urobiť človek, lebo potrebujú skutočný Google a skutočné Gemini.

## 1. Skript

```bash
npm ci
npx playwright install chromium          # iba prvýkrát
npm run smoke -- https://adresa-appky
```

Spusti ho najprv na adrese kandidáta (`https://kandidat---…`, časť 2, krok 5 v [NASADENIE.md](NASADENIE.md)) a po prepnutí ešte raz na ostrej adrese. Pri úplne prvom nasadení kandidát nie je, vtedy ho spusti rovno na adrese appky. Trvá niekoľko sekúnd. Keď je všetko v poriadku, skončí kódom 0, pri chybe 1.

| Značka | Význam |
|---|---|
| ✓ | overené |
| ✗ | chyba, na takú verziu návštevnosť neprepínaj |
| ! | pozri sa na to. Pri kandidátovi je `!` pri `APP_URL` správne |
| ? | nedalo sa zistiť, over ručne |

Čo znamená ✗:

| Kontrola | Kde hľadať |
|---|---|
| Server beží | logy Cloud Run. Server sa nespustí, kým mu chýba nastavenie, a v logu ho pomenuje |
| `APP_URL` | premenná `APP_URL` |
| Súbory appky | zostavenie obrazu, `dist/` |
| Zostavenie je ostré | obraz je zostavený s `VITE_E2E`, alebo z iného repozitára |
| Hlavičky | `NODE_ENV=production`, `FRAME_ANCESTORS`, prípadne proxy pred appkou |
| Overenie prihlásenia | server sa nedostane na `www.googleapis.com` |
| Prístup k databáze | účtu servera chýba rola `roles/datastore.user` |
| Povolená adresa | Firebase Console, Authentication, Settings, Authorized domains |
| Obrazovka, bez internetu | otvor adresu a pozri konzolu prehliadača |

Skript **neoverí**: samotné prihlásenie, kľúč a odpovede Gemini, uloženie do cloudu, nasadené `firestore.rules` ani export na GitHub. Na to je druhá časť.

Čo skript posiela: iba čítanie stránok a zámerne neplatné požiadavky, ktoré server odmietne. Pri ostrej adrese sa raz opýta Firebase na zoznam povolených domén, rovnako ako tlačidlo Google. Účet nevytvorí a do databázy nič nepridá. CI ho púšťa iba proti skúšobnému kontajneru.

## 2. Ručne, asi 5 minút

Krok 2 je jedna platená požiadavka na AI. Koľko stála, uvidíš v logu servera v poli `usd` (odhad podľa cenníka v `server/usageLimits.ts`).

| Krok | Čo musíš vidieť | Keď nie |
|---|---|---|
| 1. Prihlás sa cez Google | domovskú obrazovku a svoj účet | appka vypíše dôvod. „Na tejto adrese ešte prihlásenie nie je povolené“ = Authorized domains |
| 2. Zvoľ **Rýchly**, napíš „Zoznam úloh s pridávaním a mazaním“ a odošli. V náhľade pridaj a zmaž úlohu | fungujúcu appku | „Server nemá platný kľúč GEMINI_API_KEY“ = tajomstvo alebo zapnuté Gemini API |
| 3. Počkaj na `Cloud` s časom v hornej lište a obnov stránku | projekt aj verzia ostali | „V zariadení“ alebo „Chyba uloženia“ znamená najčastejšie nenasadené `firestore.rules` |
| 4. Otvor appku v inom prehliadači pod tým istým účtom | ten istý projekt | ako krok 3 |
| 5. Export: stiahni ZIP, na ostrej adrese aj pripoj GitHub a nahraj do skúšobného repozitára | súbory v repozitári | návratová adresa v GitHub OAuth aplikácii musí byť `<APP_URL>/auth/callback` |
| 6. Odhlás sa | prihlasovaciu obrazovku, projekty zmizli | |
| 7. Logy: `severity>=ERROR` | nič | text chyby |

Keď zlyhá krok 1 až 4, vráť návštevnosť na predošlú revíziu ([NASADENIE.md](NASADENIE.md), časť 3) a až potom hľadaj príčinu.

## 3. Ten istý postup bez Googlu a bez Gemini

`e2e/whole-path.spec.ts` prejde kroky 1 až 4 pri každej zmene kódu. Tlačidlo, server, prúd odpovede aj ukladanie sú skutočné, nahradené sú iba konce: Gemini miestnym serverom, Firebase emulátormi. Zhoda so skutočnými službami tým overená nie je.

Každá kontrola skriptu má test, ktorý appku zámerne pokazí a čaká, že si to skript všimne: `npm run test:smoke` a `e2e/smoke.spec.ts`. Novú kontrolu bez takého testu `test:smoke` odmietne.

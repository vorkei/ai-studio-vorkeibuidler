# Stav prác

Čo je hotové, čím je to doložené, aké rozhodnutia platia a čo nikto neoveril. Pri pokračovaní najprv tento súbor, potom `git status` a `git log -n 10`.

**Dnes (31. 12. 2026):** všetkých 8 fáz je v `main`, nič nie je nasadené. Počty testov v tabuľkách platia pre uvedený commit, neskôr testy pribudli. Súčasný stav je v časti [Upratanie kódu a dokumentácie](#upratanie-kódu-a-dokumentácie-31-12-2026).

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
| 4.1 Prepínač „Vytvoriť“ / „Najprv plán“ | hotovo | `e2e/navigation.spec.ts` F4.1 | `6a52b58` |
| 4.2 `localStorage` v náhľade | hotovo | `e2e/preview.spec.ts`, `npm run test:unit` | `6f60872` |
| Navyše: formuláre v náhľade | hotovo | `e2e/preview.spec.ts` (pred opravou zlyhal) | `d48c34c` |
| 4.3 Adresy a Späť | hotovo | `e2e/navigation.spec.ts` F4.3 | `6a52b58` |
| 4.4 Pravdivé rozhranie, denný zostatok zo servera | hotovo | `e2e/navigation.spec.ts` F4.4, `npm run test:limits` | `159246d`, `6a52b58` |
| 4.5 Prehľad zmien pred exportom do GitHubu | hotovo, živý GitHub NEOVERENÝ | `npm run test:github`, `e2e/github.spec.ts` | `ff0f3e1` |
| 4 Hotovo podľa zadania: od prihlásenia po verziu 1 pri 390 a 1 440 px | hotovo | `e2e/navigation.spec.ts` F4 done | `6a52b58` |
| 4 Kontroly: prerušené mazanie projektu sa v cloude nedokončilo | opravené; zlyhávalo v 1 až 2 behoch z 5. Pravidlá odmietnu zmazať dokument, ktorý už neexistuje, a s ním celú dávku. Klient si po odmietnutí znova načíta, čo zostalo; `firestore.rules` sa nemenili | `e2e/critical.spec.ts` F2.10 „a deletion finishes…“ (pred opravou padal vždy), pôvodný test 24/24 | `fc0eff3` |
| 5A Meranie kvality: 12 zadaní, vlastná kontrola hlavnej akcie, cenový strop | hotovo offline, živý beh používateľ 30. 12. 2026 odložil | `npm run eval` 24/24, `e2e/eval.spec.ts` 24/24, `npm run test:eval` | `7a3498c` |
| 5B.1 Jedno zopakovanie pri 429, 5xx a výpadku siete, časové limity, záznam spotreby bez textu zadania | hotovo | `npm run test:ai` | `c603b76` |
| 5B.2 Každá nová verzia sa sama skontroluje a opraví (Rýchly 0, Vyvážený 1, Detailný 2 opravy), horšia oprava sa zahodí, chyba kódu sa hlási s textom | hotovo | `npm run test:unit`, `e2e/autorepair.spec.ts` | `a3fdc40`, `7129e98` |
| 5B.3 Upozornenie, keď úprava odstránila niečo, čo človek nežiadal; Porovnať a Vrátiť predošlú | hotovo | `npm run test:ai`, `e2e/autorepair.spec.ts` | `9245851` |
| 5B.4 Posledné 3 výmeny bez pôvodného zadania a zoznam rozhodnutí projektu (3 000 znakov) | hotovo | `npm run test:unit`, `e2e/decisions.spec.ts` | `60ddfe6` |
| 5B.5 Poradie vstupu od najstálejšej časti | hotovo; skutočný zásah cache NEOVERENÝ | `npm run test:ai` | `7d7cf87` |
| 5B.6 Nové systémové pokyny podľa prílohy zadania | hotovo; vplyv na kvalitu NEOVERENÝ | `npm run test:ai`, `test:api` | `d9dd3f9` |
| 5B.7 Očakávania podľa typu aplikácie, pri neistote nič | hotovo; vplyv na kvalitu NEOVERENÝ | `npm run test:ai` | `7c35dbc` |
| 5B.8 Od 30 000 znakov iba bloky hľadaj/nahraď, všetky alebo žiadny, jedno zopakovanie v limite; veľké vložené dáta sa neposielajú | hotovo; hranica čaká na meranie | `npm run test:ai` | `3fa5e2b` |
| 5B.9 Malá úprava vzhľadu s krátkym premýšľaním, otázka bez kódu, opravy v limitoch | hotovo | `npm run test:ai` | `8768b3d`, `d9dd3f9` |
| 5 Kontroly: posledná zmena dát appky sa stratila, keď sa appka v náhľade hneď obnovila | opravené, zlyhávalo 2× z 12 | `e2e/preview.spec.ts` F4.2, 30 z 30 | `d65f2fd` |
| 6.1 Snímky 19 obrazoviek pri 360, 390, 820 a 1 440 px pred zmenou aj po nej | hotovo | `SNIMKY=/priečinok npx playwright test e2e/design.spec.ts` | `3d28e09` |
| 6.2, 6.3 Tokeny farieb, 6 veľkostí písma, rozostupy, rádiusy a trvania; plochy 44 px, polia 16 px | hotovo | `npm run test:ui`, `e2e/design.spec.ts` | `9cc1263` |
| 6.4 Spoločné prvky v `src/components/ui/`, jedno okno pre celú appku | hotovo | `e2e/comfort.spec.ts` | `9cc1263` |
| 6.5 Prihlásenie, domov s náhľadmi projektov, projekty, rám appky | hotovo | `e2e/design.spec.ts`, `navigation.spec.ts`, `signout.spec.ts` | `25eb7ed` |
| 6.5 Chat s tlačidlom Zastaviť, export | hotovo | `e2e/autorepair.spec.ts`, `github.spec.ts`, `export.spec.ts` | `5614a79` |
| 6.5 Pracovisko: posúvateľná šírka chatu, šírky appky, história na skrytie | hotovo | `e2e/comfort.spec.ts` | `5614827` |
| 7.1 Aktualizácia čaká na dokončenie práce, oznam „Nová verzia je pripravená“ s tlačidlom Obnoviť; obnoví sa iba karta, ktorá o to požiadala | hotovo | `e2e/pwa.spec.ts`, `npm run test:pwa` | `5d0efc2`, `5f065f3` |
| 7.2 Písma v appke (`latin`, `latin-ext`), žiadna požiadavka na Google Fonts | hotovo | `e2e/pwa.spec.ts`, `npm run test:pwa` | `0ce0529` |
| 7.3 Ikony od používateľa, snímky, skratky, voľná orientácia, obrázok na zdieľanie; návod na inštaláciu až po prvej appke | hotovo, skutočná inštalácia NEOVERENÁ | `npm run test:pwa`, `test:server` | `c1f2e04`, `5d0efc2` |
| 7.4 Prihlásenie bez Firestore, editora a exportu | hotovo | `e2e/pwa.spec.ts` | `3ea5c46` |
| 7 Kontroly: uložený projekt sa po obnove prihlásenia ukázal ako neuložený, zmazaná verzia ako nezmazaná | opravené, dva testy predtým zlyhali | `e2e/critical.spec.ts` „sign-in was renewed“, 10 z 10 | `b901aa5` |
| 7 Kontroly: limity pri veľa požiadavkách naraz skončili chybou | opravené, zlyhávalo asi 1× zo 6 | `npm run test:limits`, `e2e/server-store.spec.ts` 45 z 45 | `c5af4f7` |
| 8.1 Stránka Účet a údaje: export všetkých údajov, trvalé zmazanie účtu, prehľad toho, čo odchádza do Gemini, Firebase a GitHubu | hotovo, opätovné prihlásenie cez skutočný Google NEOVERENÉ; právny text je `NÁVRH – na kontrolu právnikom` | `e2e/account.spec.ts` 6 zo 6 | `9d1486b` |
| 8.2 `useAppStore.ts` (2 434 riadkov) rozdelený na súbory v `src/stores/app/` | hotovo | porovnanie riadkov pred a po, celý Playwright 124 zo 124 | `a71f5eb` |
| 8.2 `cloudStore.ts` (1 247 riadkov) rozdelený na 9 súborov v `src/services/persistence/cloud/` | hotovo | porovnanie riadkov bez rozdielu, celý Playwright 124 zo 124 | `0eaafb4` |
| 8.2 `Workspace.tsx` (1 006 riadkov) rozdelený na 3 hooky a 4 časti obrazovky | hotovo | celý Playwright 123 zo 124, zvyšný test mal vlastnú chybu, pozri nižšie | `10b2485` |
| 8.3 Zraniteľnosti `glob` a `minimatch` | hotovo | `npm audit` aj `npm audit --omit=dev`: 0 | `7271471` |
| 8.4 `GEMINI_MODEL`, záznamy servera ako JSON bez zadaní a osobných údajov | hotovo | `npm run test:server`, `test:security`, `test:ai` | `9bced3f` |
| 8.4 `Dockerfile` pre Cloud Run | hotovo, samotný Cloud Run NEOVERENÝ | `docker build`, `id` = `uid=1000(node)`, `/healthz` 200, celý Playwright proti kontajneru 125 zo 125 | `3885696` |
| 8.4 `docs/NASADENIE.md` s návratom | hotovo, príkazy sa nespustili | dokumentácia Google Cloud a Firebase | `06afbea` |
| 8 Kontroly: Šablóny ukázali kód najnovšej verzie pod číslom staršej, ktorá sa nenačítala | opravené, test predtým zlyhal | `e2e/critical.spec.ts` „templates never show…“ | `ea7488c` |
| 5 Hodnotenie: slovo zo zadania („mesiac“) sa rátalo ako sľúbený prvok, zámerná zmena by bola chyba | opravené, test predtým zlyhal | `npm run test:eval` 8 z 8 | `b0f1103` |
| 5 Hodnotenie: kontroly z `cases.json` od Gemini, ktoré chýbali | hotovo, model sa nevolal | `e2e/eval.spec.ts` 25 z 25 | `142a4e4` |
| 5 Hodnotenie: test pexesa hral päť hier za sebou v skutočnom čase (tu 37 s) a na GitHube prekročil limit 60 s | rozdelený na samostatné testy, limit ani kontroly sa nemenili | `e2e/eval.spec.ts` pexeso a nákupný zoznam 8 z 8 v plnom Chromiu, najdlhší 25 s | `40b813a` |
| Testy v plnom Chrome: klik do náhľadu do 100 ms po jeho otvorení dostane stránka okolo neho, nie appka | iba v testoch, človek tak rýchlo neklikne; test najprv počká, kým náhľad prijíma myš | bez čakania sa stratili 3 kliky zo 117, s ním 0 zo 136 | `7aa8212` |

Osem nových testov (F2.4, F2.6, F2.7, F2.8, F2.10) na starom klientovi `11bfb13` zlyhalo a na novom prešlo. Starý klient s novými pravidlami prešiel všetkými staršími testami, takže pravidlá sa dajú nasadiť vopred.

## Po zlúčení fáz 1 až 8: smoke test a regresné testy

| Bod | Stav | Dôkaz | Commit |
|---|---|---|---|
| `npm run smoke -- <adresa>`: 12 kontrol servera a 3 v prehliadači, bez prihlásenia a bez AI | hotovo proti miestnemu produkčnému serveru, nasadená adresa NEOVERENÁ | `npm run test:smoke` (20 zámerných porúch), `e2e/smoke.spec.ts`, v CI proti kontajneru | `d2eb5e8` |
| Tlačidlo Google: úspech a 5 dôvodov zlyhania, doteraz bez testu | hotovo, skutočný Google NEOVERENÝ | `e2e/login.spec.ts` 6 zo 6 | `e0da8ea` |
| Nepovolená doména hlásila iba „Skúste to znova“ | opravené, test predtým zlyhal | `e2e/login.spec.ts` | `e0da8ea` |
| Prehliadač, server a ukladanie v jednom teste | hotovo, živé Gemini NEOVERENÉ | `e2e/whole-path.spec.ts` 3 z 3; keď klient neposlal stránku alebo token, zlyhal | `b84e702` |
| Odobratý prístup na GitHube: prehľad a nahratie ponúkali opakovanie, ktoré nemohlo prejsť, zoznam ostal prázdny | opravené, oba testy predtým zlyhali | `npm run test:github` 15 z 15, `e2e/github.spec.ts` | `21f5c52` |
| Log účtoval odhad ceny aj za volanie, ktoré Google odmietol (limity nie) | opravené, test predtým zlyhal | `npm run test:ai` 37 z 37 | `7b1d8e7` |
| Stav „uložené v cloude“ sa ukázal, kým sa nová verzia ešte len posielala (našla to kontrola kontajnera na `main`, 1 zo 136) | opravené, test predtým zlyhal | `e2e/critical.spec.ts` „not called saved“ 10 z 10, duplikát 40 zo 40, celý Playwright 137 zo 137 | `0776c28` |
| Rozšírenie prehliadača, ktoré v náhľade spadne, spustilo platenú opravu a panel s chybou na dobrej appke | opravené, test predtým zlyhal; rozšírenie, ktoré odmietne sľub bez objektu `Error`, sa rozoznať nedá | `e2e/autorepair.spec.ts` so skutočným rozšírením | `9c06c38` |
| Šírka chatu sa v plnom Chrome nedala potiahnuť myšou | opravené, test predtým zlyhal 4 zo 4, Chrome na Macu NEOVERENÝ | `e2e/comfort.spec.ts` 5 z 5 v plnom Chromiu | `ed0f87b` |
| Audit na Macu: 11 zlyhaní v systémovom Chrome. Skript Playwrightu zo `serviceWorkers: 'block'` padal v náhľade a kontrola ho pripísala appke | opravené v testoch, CI púšťa kontajner v plnom Chromiu | tých 11 testov 3× po sebe v plnom Chromiu bez chyby | `954c7a2` |
| Obmedzovač podľa IP prechádza celú mapu | nemení sa: 0,6 ms na požiadavku pri 8 000 adresách za minútu | jednorazové meranie | |
| Kontrola náhľadu sa raz zasekla na 15 s a dobrú appku označila za zamrznutú, v appke by to spustilo platenú opravu (CI, `container`, commit `f2875de`) | opravené, za zamrznutú platí až po dvoch neúspechoch; test predtým zlyhal. Prečo sa prehliadač na GitHube zasekol, je NEOVERENÉ: tu sa to nezopakovalo ani raz z 5 251 kontrol | `e2e/autorepair.spec.ts` 9 z 9 | `28273ae` |

## Výsledky kontrol

Pri každom riadku prešli aj `lint`, `lint:code`, `build` a `contracts:check`.

| Kedy | `npm test` | Playwright |
|---|---|---|
| Koniec fázy 3 | 99 z 99 | 56 z 56 |
| Koniec fázy 4 (`da0f65f`) | 107 z 107 | prešiel v CI |
| Koniec fázy 6 | 137 z 137 | 112 z 112 |
| Koniec fázy 7 | 143 z 143 | prešiel v CI |
| Koniec fázy 8 | 145 zo 145 | 125 zo 125, proti kontajneru |
| Pred upratovaním (`5aeda18`) | 153 zo 153 | 144 zo 144 |
| Po upratovaní | 155 zo 155 | 145 zo 145 |

## Upratanie kódu a dokumentácie (31. 12. 2026)

| Bod | Dôkaz | Commit |
|---|---|---|
| Zmazaný kód, ktorý nikto nepoužíval | `knip`, prehľadanie celého repozitára, `npm run check`, celý Playwright | `88da58b` |
| Rovnaká logika na jednom mieste | tie isté kontroly | `7577c79` |
| Kroky AI z vymazaného projektu ostávali v prehliadači, aj po „Vyčistiť lokálne zálohy“ | opravené, `npm run test:persistence`, test predtým zlyhal | `5a4b4aa` |
| Obnovená rozpracovaná práca stratila poradie správ | opravené, `npm run test:persistence`, test predtým zlyhal | tamže |
| „Zobraziť“ pri verzii, ktorej kód v cloude chýba, neurobilo nič | opravené, `e2e/critical.spec.ts` „no longer has“, test predtým zlyhal | tamže |

## Rozhodnutia a zistenia

- **Verzia nad 1 MiB:** telo verzie je v jednom dokumente ako text do 900 KiB, inak zbalené cez gzip v poli `gz`. Keď sa nezmestí ani tak, ostane v zariadení a appka ponúkne Export.
- **`string.size()` v pravidlách:** v emulátore počíta znaky, nie bajty. Produkcia je NEOVERENÁ, preto majú pravidlá trojnásobok znakových limitov a platia v oboch prípadoch.
- **Fáza 6, meranie:** pred zmenou 712 malých plôch, 53 vážnych a kritických chýb `axe`, 48 polí s písmom pod 16 px, 44 obrazoviek bez práve jedného `h1` a 3 s posunom do strán. Po zmene vo všetkom 0 na všetkých štyroch šírkach.
- **Okná a ponuky** idú cez `useLayer` (`src/components/ui/layers.ts`): Escape počuje iba vrchná vrstva, fokus z okna neutečie a vráti sa na spúšťač. Nové okno nerob mimo `Dialog`.
- **Nová verzia na telefóne** panel sama neprepne, pri Náhľade sa ukáže bodka. Človek tak nestratí miesto v chate.
- **Limity AI:** 20 požiadaviek za minútu a 50 za deň na účet, 10 USD za deň pre všetkých. Deň sa mení o polnoci UTC. Cena sa počíta podľa cenníka `gemini-helium` (30. 12. 2026: vstup 1,50 USD, výstup vrátane premýšľania 7,50 USD za milión tokenov), pri zastavenej odpovedi je to odhad.
- **Úložisko servera:** kolekcia `serverState`, klientom zatvorená. Keď nie je dostupná, `/api/generate` odpovie 503 namiesto neobmedzeného míňania.
- **Prílohy:** 10 súborov, 5 MB obrázok, 200 KB text, spolu 12 MB, teda 16 MB v base64. Cloud Run prijme najviac 32 MiB.
- **CSP** len hlási (`Report-Only`), vynútené je iba `frame-ancestors`.
- **`localStorage` v náhľade:** náhrada v pamäti, najviac 100 kľúčov a 2 MiB na projekt. Ostáva pri obnovení náhľadu aj pri novej verzii, po zatvorení karty alebo odhlásení zmizne. Do exportu nejde.
- **Formuláre v náhľade:** `sandbox="allow-scripts"` zahodil každé odoslanie formulára bez toho, aby o ňom appka vedela. Pribudlo `allow-forms`, nikdy nie `allow-same-origin`. Formulár, ktorý appka neobslúži sama, sa v náhľade neodošle nikam.
- **Export do existujúceho repozitára:** bez videného prehľadu ho server odmietne (409), rovnako keď sa repozitár medzitým zmenil. Na zmazanie sa ponúkajú iba súbory z `.vorkei-manifest.json`, ktoré odvtedy nikto neupravil. Prepísaný cudzí súbor ostáva cudzím. README človeka sa samo neprepíše.
- **Vypršanie prihlásenia** zariadenie nečistí, čistí iba odhlásenie, ktoré spustil človek.
- **Zoznam rozhodnutí** je obyčajná správa s rolou `system`, ktorú `firestore.rules` už povoľujú. Platí najnovšia. Pravidlá sa preto nemenili. Vety ako „Nikdy nepoužívaj červenú“ sa pridajú samy, človek ich vidí a upraví.
- **Automatická kontrola** beží v prehliadači. Keď je karta v pozadí alebo sieť vypadne, výsledok sa berie ako neznámy a za opravu sa neplatí.
- **Schválený plán** ide do prvej tvorby celý, nie skrátený na 6 000 znakov, aby sa z neho nič nestratilo.
- **Veľké dáta:** zástupcu dostanú `data:` adresy od 400 znakov a súvislý base64 od 2 000 znakov. JSON a texty ostávajú, AI ich potrebuje vidieť.
- **Ikony:** vetva `pwa-ikony` v repozitári nevznikla, ikony od používateľa sú preto osadené rovno v `public/icons/`.
- **Fáza 7, meranie** (4× spomalený procesor, 1,6 Mbit/s, odozva 150 ms): prvé vykreslenie 2 328 ms pred a asi 720 ms po, prihlásenie použiteľné 2 482 a asi 1 330 ms, prenesené 413 a 176 kB, posun rozloženia 0,000.
- **Obnova tokenu a zápisy:** Firestore po každej obnove prihlásenia (raz za hodinu) pošle rozbehnutý zápis znova. Keď server prvú kópiu už prijal, pravidlá druhú odmietnu. Po odmietnutí preto rozhoduje, čo v cloude naozaj je, nie samotná chyba. Nové zápisy musia rátať s tým istým.
- **Transakcie servera** nad tým istým záznamom idú v jednom procese po sebe. Zatvorenú transakciu server zopakuje, najviac 5×.
- **Firestore v prehliadači** je v `src/lib/firestore.ts`. Kód prihlasovacej obrazovky ho nesmie importovať, stráži to `e2e/pwa.spec.ts`.
- **Rozdelenie súborov:** `useAppStore.ts` a `cloudStore.ts` ostali vstupnými súbormi, importy v appke sa nemenili. Čo store potrebuje medzi akciami, je v `src/stores/app/session.ts`. Testy, ktoré čítajú zdrojový kód, čítajú celý priečinok.
- **Test odhlásenia raz zlyhal** pri prvom celom behu po rozdelení store: stránka nedostala `AppShell.tsx` v tej istej sekunde, keď sa na stroji spustil Docker a pribudlo sieťové rozhranie. Ďalší celý beh s tým istým kódom prešiel. Počas testov nemeň sieť.
- **Test „Skočiť na koniec“** posielal druhú otázku skôr, než sa pracovisko načítalo, čo človek nevie. Po rozdelení `Workspace.tsx` sa v dev režime načítava viac súborov, preto zlyhal 6× zo 40. So spomaleným načítaním zlyhal aj na kóde pred rozdelením. Test teraz počká na chat a prešiel 40 zo 40.
- **Kontajner** má 195 MB na stiahnutie. Väčšinu tvoria knižnice prehliadača, ktoré ostávajú v `dependencies` kvôli AI Studiu.

## NEOVERENÉ

- Skutočné prihlásenie cez Google, aj opätovné pred zmazaním účtu, a živé Gemini.
- Vplyv krokov 5B na kvalitu a cenu. Merať sa dá až so živým modelom, pozri [HODNOTENIE.md](HODNOTENIE.md).
- Presnosť odhadu ceny pri odpovediach zastavených uprostred.
- Export do skutočného GitHub repozitára (testy bežia proti náhrade v pamäti).
- Nasadenie: príkazy z [NASADENIE.md](NASADENIE.md), pravidlá databázy v produkcii, Cloud Run, prístup servera do Firestore (rola `roles/datastore.user`) a zobrazenie v ráme AI Studia.
- Vzhľad na skutočnom iPhone a Androide, čítačka obrazovky a skutočná virtuálna klávesnica (testy ju napodobňujú nižším oknom).
- Inštalácia appky na skutočnom telefóne, tablete a počítači.

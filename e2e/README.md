# Testy v prehliadači a testy pravidiel databázy

`npm run test:e2e` spustí:

- `critical.spec.ts`: ukladanie, duplikovanie, prácu bez spojenia a prihlásenie v skutočnom prehliadači,
- `design.spec.ts`: každú obrazovku v štyroch šírkach (axe, dotykové plochy, písmo polí, nadpis, posun do strán), so `SNIMKY=/priečinok` uloží aj snímky,
- `comfort.spec.ts`: ovládanie iba klávesnicou, okná a fokus, oznámenia, rozloženie pracoviska a pohyb,
- `pwa.spec.ts`: zostavenú appku, teda rýchlosť prvého otvorenia, otvorenie bez spojenia a prechod na novú verziu,
- `whole-path.spec.ts`: celú cestu od tlačidla Google po uloženú appku so skutočným serverom, nahradené je iba Gemini a Firebase,
- `login.spec.ts`: tlačidlo Google a každý dôvod, prečo sa prihlásenie nepodarí,
- `smoke.spec.ts`: či si smoke test všimne pokazenú stránku,
- `account.spec.ts`: stránku účtu, export všetkých údajov a zmazanie účtu,
- `rules.spec.ts`: `firestore.rules` v emulátore, teda 16 útokov zo `security_spec.md` a operácie, ktoré vlastník potrebuje.

Produkčnej databázy ani modelu Gemini sa nedotknú.

Potrebujú `npm ci`, Javu 11 alebo novšiu (emulátory Firebase) a `npx playwright install chromium`.

Predvolene bežia v zjednodušenom Chromiu, ktoré si Playwright stiahne. `E2E_CHANNEL=chromium npm run test:e2e` použije plné Chromium a `E2E_CHANNEL=chrome` Chrome nainštalovaný v počítači. Kontexty nevytváraj so `serviceWorkers: 'block'`: Playwright tým vloží skript aj do náhľadu, kde v plnom Chrome spadne a kontrola ho pripíše appke.

Zmenené pravidlá vyskúšaš bez prepísania súboru: `RULES_FILE=cesta/k/pravidlam npx playwright test rules`.

Tie isté testy proti hotovému kontajneru spúšťa job `container` v CI. Ručne: `E2E_BASE_URL=http://localhost:3000 npm run test:e2e`, obraz musí byť zostavený s `--build-arg VITE_E2E=1`.

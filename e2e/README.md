# Testy v prehliadači a testy pravidiel databázy

`npm run test:e2e` spustí:

- `critical.spec.ts`: ukladanie, duplikovanie, prácu bez spojenia a prihlásenie v skutočnom prehliadači,
- `rules.spec.ts`: `firestore.rules` v emulátore, teda 16 útokov zo `security_spec.md` a operácie, ktoré vlastník potrebuje.

Produkčnej databázy ani modelu Gemini sa nedotknú.

Potrebujú `npm ci`, Javu 11 alebo novšiu (emulátory Firebase) a `npx playwright install chromium`.

Zmenené pravidlá vyskúšaš bez prepísania súboru: `RULES_FILE=cesta/k/pravidlam npx playwright test rules`.

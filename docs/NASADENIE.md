# Nasadenie a návrat

Postup pre Cloud Run. Príkazy spúšťa majiteľ projektu, žiadny z nich sa v rámci vývoja nespustil. Zostavenie obrazu, beh bez práv správcu, `/healthz` a testy v prehliadači proti kontajneru sú overené lokálne a stráži ich job `container` v CI. Samotný Cloud Run je **NEOVERENÝ**.

V príkazoch doplň:

```bash
PROJEKT=…      # Google Cloud projekt
REGION=…       # región služby
SLUZBA=vorkei  # názov služby v Cloud Run
UCET=…         # e-mail servisného účtu, pod ktorým server beží
DB=…           # firestoreDatabaseId z firebase-applet-config.json
```

## 1. Raz pred prvým nasadením

**Servisný účet** potrebuje rolu `roles/datastore.user` (limity a GitHub pripojenia sú vo Firestore) a `roles/secretmanager.secretAccessor` na každé tajomstvo.

**Tajomstvá** patria do Secret Managera, nie do príkazov ani do repozitára: `GEMINI_API_KEY`, `SESSION_SECRET` a pre export aj `GITHUB_CLIENT_SECRET`. Prvé `SESSION_SECRET` vytvor cez `openssl rand -hex 32` a potom ho nemeň, zmena odpojí GitHub všetkým.

**Premenné**, ktoré nie sú tajné:

| Premenná | Hodnota |
|---|---|
| `APP_URL` | verejná adresa appky, `https://…` |
| `GITHUB_CLIENT_ID` | z GitHub OAuth aplikácie s návratovou adresou `<APP_URL>/auth/callback` |
| `FRAME_ANCESTORS` | iba ak sa má appka ukazovať v ráme inej stránky, napríklad AI Studia |
| `GEMINI_MODEL` | nechaj prázdne pre `gemini-helium`. Pri inom modeli najprv uprav ceny v `server/usageLimits.ts`, inak denný strop počíta nesprávne |
| `DAILY_REQUESTS_PER_ACCOUNT`, `DAILY_COST_LIMIT_USD` | nechaj prázdne pre 50 požiadaviek a 10 USD |

`SERVER_STORE` nenastavuj. Hodnota `memory` je len na skúšanie s jedným serverom.

**Prihlásenie:** adresu appky pridaj vo Firebase Console medzi autorizované domény (Authentication, Settings).

**Upratovanie starých záznamov servera** (nepovinné, bez neho appka funguje rovnako):

```bash
gcloud firestore fields ttls update ttl --collection-group=serverState --enable-ttl --database="$DB" --project="$PROJEKT"
```

## 2. Každé nasadenie

Poradie je dôležité: **najprv pravidlá databázy, potom appka.** Nové pravidlá prijmú údaje starej aj novej appky. Naopak nová appka so starými pravidlami by do cloudu neuložila.

1. **Kontroly.** CI na nasadzovanom commite musí byť zelené (`check`, `browser`, `container`).

2. **Záloha pravidiel.** Vo Firebase Console otvor Firestore, vyber databázu `$DB`, záložku Rules, a skopíruj si súčasné znenie.

3. **Pravidlá**, ak sa `firestore.rules` zmenili. `firebase.json` už ukazuje na správnu databázu:

   ```bash
   npx firebase-tools deploy --only firestore:rules --project "$PROJEKT"
   ```

   Potom v starej appke ulož projekt a skontroluj, že je v stave uložené v cloude.

4. **Appka bez návštevnosti.** `--source .` použije `Dockerfile` z repozitára:

   ```bash
   gcloud run deploy "$SLUZBA" --source . --project "$PROJEKT" --region "$REGION" \
     --service-account "$UCET" --timeout=1860 --no-traffic --tag kandidat \
     --update-env-vars "APP_URL=https://…,GITHUB_CLIENT_ID=…" \
     --update-secrets "GEMINI_API_KEY=GEMINI_API_KEY:1,SESSION_SECRET=SESSION_SECRET:1,GITHUB_CLIENT_SECRET=GITHUB_CLIENT_SECRET:1"
   ```

   - `--timeout=1860`: jedna odpoveď AI má najviac 15 minút a server ju smie raz zopakovať. Predvolených 5 minút by dlhé odpovede uťalo.
   - Úplne prvé nasadenie služby nemá predošlú revíziu, preto pri ňom vynechaj `--no-traffic --tag kandidat`.
   - Nikdy nepridávaj `VITE_E2E`. Taká appka sa pripája na testovaciu databázu.

5. **Skúška kandidáta** na adrese, ktorú príkaz vypíše (začína `https://kandidat---`):
   - Spusti `npm run smoke -- https://kandidat---…`. Nikoho neprihlási a nič nestojí, čo znamenajú výsledky, je v [SMOKE-TEST.md](SMOKE-TEST.md).
   - `/health` odpovie `{"ok":true}`. Dokumentácia Cloud Run neodporúča cesty končiace na `z`, preto zvonka používaj `/health`, nie `/healthz`.
   - Prihlásenie cez Google funguje, iba ak je aj táto adresa medzi autorizovanými doménami. GitHub sa vracia na `APP_URL`, ten sa skúša až po prepnutí.
   - V logoch nie je záznam `ERROR`. Text „Server nemá prístup k Firestore“ znamená chýbajúcu rolu `roles/datastore.user`.

6. **Prepnutie návštevnosti.** Najprv si zapíš súčasnú revíziu, na ňu sa budeš vracať:

   ```bash
   gcloud run revisions list --service "$SLUZBA" --project "$PROJEKT" --region "$REGION"
   gcloud run services update-traffic "$SLUZBA" --to-latest --project "$PROJEKT" --region "$REGION"
   ```

7. **Skúška naostro:** `npm run smoke` na ostrej adrese a sedem ručných krokov zo [SMOKE-TEST.md](SMOKE-TEST.md): prihlásenie, jedna appka v režime Rýchly, uloženie do cloudu, export, odhlásenie, logy.

Otvorené karty na novú verziu samy neprejdú. Človek uvidí „Nová verzia je pripravená“ a obnoví ju, keď chce.

## 3. Návrat

**Appka.** Vráti návštevnosť hneď, nič sa nezostavuje:

```bash
gcloud run services update-traffic "$SLUZBA" --to-revisions NAZOV-PREDOSLEJ-REVIZIE=100 --project "$PROJEKT" --region "$REGION"
```

Ďalšie nasadenia potom návštevnosť samy nedostanú, kým nespustíš `--to-latest`.

**Pravidlá nevracaj.** Nové prijmú aj starú appku. Vrátiť ich má zmysel, len ak je chyba v nich samých. Vtedy najprv vráť appku a až potom vo Firebase Console vlož zálohu z kroku 2. Rovnaké znenie daj aj do repozitára, inak ho ďalšie nasadenie prepíše.

**Údaje** sa pri návrate nemenia. Appka spred fázy 2 však nevie otvoriť verzie väčšie ako 900 KiB, ktoré uložila nová (sú zbalené). Ostanú v cloude a po opätovnom nasadení sa otvoria.

**Rýchle zastavenie AI** bez návratu: `--update-env-vars DAILY_COST_LIMIT_USD=…` s nižšou hodnotou, alebo zruš kľúč Gemini. Appka, uložené projekty a export fungujú ďalej.

## 4. Logy

V produkcii je každý riadok JSON s poľami `severity` a `message`, Cloud Logging ich číta priamo. O odpovedi AI sa zapisuje výsledok, trvanie, počet tokenov a odhad ceny. Zadania, vytvorené stránky, e-maily, UID, tokeny ani kľúče sa nezapisujú, stráži to `npm run test:security` a `npm run test:ai`.

Užitočné filtre: `severity>=WARNING` a `jsonPayload.message="[api/generate]"`.

## 5. Vyskúšanie obrazu na počítači

```bash
docker build -t vorkei .
docker run --rm -p 3000:3000 -e APP_URL=http://localhost:3000 -e SERVER_STORE=memory \
  -e GEMINI_API_KEY=… -e SESSION_SECRET="$(openssl rand -hex 32)" vorkei
curl http://localhost:3000/healthz
```

Server beží pod používateľom `node`, svoje súbory nemôže prepísať a na `SIGTERM` dokončí rozbehnuté odpovede do 9 sekúnd (Cloud Run dáva 10).

## Zdroje

[Návštevnosť a návrat](https://docs.cloud.google.com/run/docs/rollouts-rollbacks-traffic-migration), [tajomstvá](https://docs.cloud.google.com/run/docs/configuring/services/secrets), [časový limit](https://docs.cloud.google.com/run/docs/configuring/request-timeout), [známe obmedzenia](https://docs.cloud.google.com/run/docs/known-issues), [TTL](https://docs.cloud.google.com/firestore/native/docs/ttl), [pravidlá](https://firebase.google.com/docs/rules/manage-deploy). Čítané 30. 12. 2026.

# Nasadenie a návrat

Postup pre Cloud Run. Príkazy spúšťa majiteľ projektu.

| Čo | Stav |
|---|---|
| Všetky príkazy `gcloud` a `firebase-tools` v častiach 1 až 3 | **NEOVERENÉ**, pri vývoji sa nespustili. Sú napísané podľa dokumentácie zo [zdrojov](#zdroje) |
| Samotný Cloud Run, prihlásenie cez Google a živé Gemini | **NEOVERENÉ** |
| Zostavenie obrazu, beh bez práv správcu, `/healthz` a testy v prehliadači proti kontajneru | overené, stráži ich job `container` v CI |

Poradie platí vždy: **najprv pravidlá databázy, potom appka.** Nové pravidlá prijmú údaje starej aj novej appky. Naopak nová appka so starými pravidlami by do cloudu neuložila.

Nasadzuješ prvýkrát? Choď po poradí časťou 1. Appka už beží a nasadzuješ novú verziu? Spusti prípravu (kroky 1.1 a 1.2) a pokračuj časťou 2.

## 1. Úplne prvé nasadenie (NEOVERENÉ)

Potrebuješ počítač s macOS alebo Linuxom, [Node.js](https://nodejs.org) 22.18 alebo novší, git, [Google Cloud CLI](https://docs.cloud.google.com/sdk/docs/install) a Google účet, ktorý je vlastníkom (Owner) projektu so zapnutou fakturáciou. Bloky kopíruj po jednom a pokračuj, až keď predošlý skončil bez chyby. Všetko spúšťaj v tom istom okne Terminálu, nové okno hodnoty z kroku 1.2 nepozná.

### 1.1 Stiahni si presne to, čo prešlo kontrolami

Oba príkazy na nasadenie posielajú **súbory z tvojho počítača**, nie z GitHubu. Čerstvá kópia zaručí, že v nich nie je nič staré ani rozrobené:

```bash
git clone https://github.com/vorkei/ai-studio-vorkeibuidler.git vorkei-nasadenie
cd vorkei-nasadenie
git log -1 --oneline
```

Posledný riadok začína číslom commitu. Porovnaj ho s najvyšším commitom na [stránke vetvy main](https://github.com/vorkei/ai-studio-vorkeibuidler/commits/main). Musí byť rovnaký a mať zelenú značku.

Keď ten priečinok už máš z minula, namiesto toho v ňom spusti:

```bash
git switch main
git pull --ff-only
git status --short
git log -1 --oneline
```

`git status --short` nesmie nič vypísať.

### 1.2 Prihlás sa a nastav hodnoty

```bash
gcloud auth login
```

```bash
PROJEKT=$(node -p "require('./firebase-applet-config.json').projectId")
DB=$(node -p "require('./firebase-applet-config.json').firestoreDatabaseId")
REGION=europe-west1
SLUZBA=vorkei
UCET="vorkei-server@$PROJEKT.iam.gserviceaccount.com"
CISLO=$(gcloud projects describe "$PROJEKT" --format='value(projectNumber)')
APP_URL="https://$SLUZBA-$CISLO.$REGION.run.app"
echo "$APP_URL"
```

Posledný riadok je **adresa, na ktorej appka bude**. Cloud Run ju skladá z názvu služby, čísla projektu a regiónu, preto ju poznáš ešte pred nasadením. Server ju potrebuje v premennej `APP_URL`, bez nej sa nespustí. Zapíš si ju.

- Ak číslo projektu chýba alebo príkaz vypíše chybu prístupu, si prihlásený iným účtom, než ktorému projekt patrí. Ďalej nechoď.
- `europe-west1` je Belgicko. Kde leží databáza, ukáže `gcloud firestore databases describe --database="$DB" --project="$PROJEKT" --format='value(locationId)'`. Čím bližšie, tým rýchlejšie ukladanie. Región aj názov služby si vyber teraz, ich zmena neskôr znamená inú adresu.

Pozri, či služba s týmto názvom už neexistuje:

```bash
gcloud run services list --project "$PROJEKT"
```

Ak je v zozname `vorkei`, nie je to prvé nasadenie, pokračuj časťou 2. Iné služby, napríklad z AI Studia, nechaj tak.

### 1.3 Zapni služby Google Cloud

```bash
gcloud services enable run.googleapis.com cloudbuild.googleapis.com \
  artifactregistry.googleapis.com secretmanager.googleapis.com --project "$PROJEKT"
```

### 1.4 Vytvor účet, pod ktorým server pobeží

```bash
gcloud iam service-accounts create vorkei-server --display-name="VORKEI server" --project "$PROJEKT"
```

Prvé právo dovolí serveru čítať a zapisovať databázu, druhé dovolí Googlu zostaviť appku z tvojich súborov:

```bash
gcloud projects add-iam-policy-binding "$PROJEKT" --condition=None \
  --member="serviceAccount:$UCET" --role="roles/datastore.user"
gcloud projects add-iam-policy-binding "$PROJEKT" --condition=None \
  --member="serviceAccount:$CISLO-compute@developer.gserviceaccount.com" --role="roles/run.builder"
```

Ak niektorý napíše, že účet neexistuje, počkaj minútu a zopakuj ho.

### 1.5 Ulož tajomstvá

Tajomstvá patria do Secret Managera, nie do príkazov ani do repozitára. Kľúč Gemini vlož takto, na obrazovke ani v histórii príkazov sa neukáže. Spusti prvý riadok, vlož kľúč a stlač Enter:

```bash
read -rs KLUC
```

Potom:

```bash
printf '%s' "$KLUC" | gcloud secrets create GEMINI_API_KEY --data-file=- --project "$PROJEKT"
unset KLUC
openssl rand -hex 32 | tr -d '\n' | gcloud secrets create SESSION_SECRET --data-file=- --project "$PROJEKT"
```

`SESSION_SECRET` si nemusíš nikam písať a už ho nemeň, zmena odpojí GitHub všetkým.

Dovoľ serveru obe tajomstvá čítať:

```bash
gcloud secrets add-iam-policy-binding GEMINI_API_KEY --project "$PROJEKT" \
  --member="serviceAccount:$UCET" --role="roles/secretmanager.secretAccessor"
gcloud secrets add-iam-policy-binding SESSION_SECRET --project "$PROJEKT" \
  --member="serviceAccount:$UCET" --role="roles/secretmanager.secretAccessor"
```

### 1.6 Povoľ prihlásenie na novej adrese

Vo [Firebase Console](https://console.firebase.google.com) otvor projekt, potom Authentication:

1. V záložke **Sign-in method** musí byť zapnutý Google.
2. V záložke **Settings**, časť **Authorized domains**, pridaj adresu z kroku 1.2 **bez** `https://`.

### 1.7 Nasaď pravidlá databázy

Najprv záloha: vo Firebase Console otvor Firestore, vyber databázu s názvom z `echo "$DB"`, záložku Rules, a súčasné znenie si skopíruj do súboru. Potom:

```bash
npx -y firebase-tools login
npx -y firebase-tools deploy --only firestore:rules --project "$PROJEKT"
```

Prihlás sa tým istým účtom ako v kroku 1.2. Na konci musí byť `Deploy complete!`. Bez toho nepokračuj.

### 1.8 Nasaď appku

```bash
gcloud run deploy "$SLUZBA" --source . --project "$PROJEKT" --region "$REGION" \
  --service-account "$UCET" --timeout=1860 --allow-unauthenticated \
  --update-env-vars "APP_URL=$APP_URL" \
  --update-secrets "GEMINI_API_KEY=GEMINI_API_KEY:1,SESSION_SECRET=SESSION_SECRET:1"
```

Na otázku o vytvorení úložiska `cloud-run-source-deploy` odpovedz `y`. Zostavenie trvá niekoľko minút.

- `--allow-unauthenticated` znamená, že stránku otvorí každý, kto pozná adresu. Bez toho by ju neotvoril nikto, ani ty v prehliadači. Tvoriť s AI sa dá až po prihlásení.
- `--timeout=1860`: jedna odpoveď AI má najviac 15 minút a server ju smie raz zopakovať. Predvolených 5 minút by dlhé odpovede uťalo.
- Prvé nasadenie nemá predošlú verziu, preto tu nie je `--no-traffic`. **Adresu zatiaľ nikomu neposielaj**, kým neprejde krok 1.9.

Príkaz nakoniec vypíše `Service URL`. Má to byť presne adresa z kroku 1.2. Ak je iná, oprav premennú a rovnakú adresu pridaj aj v kroku 1.6:

```bash
gcloud run services update "$SLUZBA" --project "$PROJEKT" --region "$REGION" \
  --update-env-vars "APP_URL=https://adresa-ktoru-vypisal-prikaz"
```

**Keď nasadenie zlyhá** s textom, že kontajner sa nespustil, server v logu napíše po slovensky, čo mu chýba. Oprav to a príkaz na nasadenie zopakuj:

```bash
gcloud run services logs read "$SLUZBA" --project "$PROJEKT" --region "$REGION" --limit=30
```

### 1.9 Vyskúšaj ju skôr než ostatní

```bash
npm ci
npx playwright install chromium
npm run smoke -- "$APP_URL"
```

Ani jeden riadok nesmie mať ✗. Potom urob ručné kroky zo [SMOKE-TEST.md](SMOKE-TEST.md), hlavne prihlásenie cez Google a jednu appku v režime Rýchly. Tá jediná niečo stojí. Export do GitHubu vyskúšaš až po kroku 1.10.

Ak niečo nejde a chceš appku stiahnuť z internetu, zmaž službu. Projekty v databáze, pravidlá aj tajomstvá ostanú a krok 1.8 môžeš kedykoľvek zopakovať:

```bash
gcloud run services delete "$SLUZBA" --project "$PROJEKT" --region "$REGION"
```

**Pred pustením ľudí** doplň a daj skontrolovať právnikovi text na stránke účtu, zatiaľ je to návrh s prázdnymi miestami.

### 1.10 Export do GitHubu (môže počkať)

Bez neho funguje všetko ostatné vrátane stiahnutia ZIP. Na GitHube otvor [Settings, Developer settings, OAuth Apps](https://github.com/settings/developers) a vytvor aplikáciu:

- Homepage URL: adresa z kroku 1.2
- Authorization callback URL: tá istá adresa a za ňou `/auth/callback`

Vytvor v nej Client secret. Spusti prvý riadok, vlož secret a stlač Enter:

```bash
read -rs KLUC
```

Potom doplň Client ID do posledného príkazu:

```bash
printf '%s' "$KLUC" | gcloud secrets create GITHUB_CLIENT_SECRET --data-file=- --project "$PROJEKT"
unset KLUC
gcloud secrets add-iam-policy-binding GITHUB_CLIENT_SECRET --project "$PROJEKT" \
  --member="serviceAccount:$UCET" --role="roles/secretmanager.secretAccessor"
```

```bash
gcloud run services update "$SLUZBA" --project "$PROJEKT" --region "$REGION" \
  --update-env-vars "GITHUB_CLIENT_ID=sem-vloz-client-id" \
  --update-secrets "GITHUB_CLIENT_SECRET=GITHUB_CLIENT_SECRET:1"
```

### Ďalšie nastavenia

Nič z toho na začiatok netreba. Význam všetkých premenných je v [README](../README.md#premenné-prostredia).

| Premenná | Hodnota |
|---|---|
| `FRAME_ANCESTORS` | iba ak sa má appka ukazovať v ráme inej stránky, napríklad AI Studia |
| `GEMINI_MODEL` | nechaj nenastavené. Pri inom modeli najprv uprav ceny v `server/usageLimits.ts`, inak denný strop počíta nesprávne |
| `DAILY_REQUESTS_PER_ACCOUNT`, `DAILY_COST_LIMIT_USD` | nechaj nenastavené, platí 50 požiadaviek a 10 USD |

`SERVER_STORE` nenastavuj. Hodnota `memory` je len na skúšanie s jedným serverom.

**Vlastná doména:** po jej pripojení zmeň `APP_URL`, pridaj ju medzi Authorized domains a uprav návratovú adresu v GitHub aplikácii.

**Upratovanie starých záznamov servera** (nepovinné, bez neho appka funguje rovnako):

```bash
gcloud firestore fields ttls update ttl --collection-group=serverState --enable-ttl --database="$DB" --project="$PROJEKT"
```

## 2. Každé nasadenie (NEOVERENÉ)

1. **Kontroly.** Stiahni si súčasný `main` a nastav hodnoty podľa krokov 1.1 a 1.2. CI na tomto commite musí byť zelené (`check`, `browser`, `container`).

2. **Záloha pravidiel.** Vo Firebase Console otvor Firestore, vyber databázu `$DB`, záložku Rules, a skopíruj si súčasné znenie.

3. **Pravidlá**, ak sa `firestore.rules` zmenili. `firebase.json` už ukazuje na správnu databázu:

   ```bash
   npx -y firebase-tools deploy --only firestore:rules --project "$PROJEKT"
   ```

   Potom v starej appke ulož projekt a skontroluj, že je v stave uložené v cloude.

4. **Appka bez návštevnosti.** `--source .` použije `Dockerfile` z repozitára:

   ```bash
   gcloud run deploy "$SLUZBA" --source . --project "$PROJEKT" --region "$REGION" \
     --timeout=1860 --no-traffic --tag kandidat
   ```

   - Premenné, tajomstvá aj účet servera si služba pamätá z minula. Pridávaj iba to, čo sa mení, cez `--update-env-vars` alebo `--update-secrets`.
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

## 3. Návrat (NEOVERENÉ)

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

Tieto príkazy nič nenasadzujú. Potrebujú spustený Docker, v CI ich rovnako púšťa job `container`.

Server beží pod používateľom `node`, svoje súbory nemôže prepísať a na `SIGTERM` dokončí rozbehnuté odpovede do 9 sekúnd (Cloud Run dáva 10).

## Zdroje

[Návštevnosť a návrat](https://docs.cloud.google.com/run/docs/rollouts-rollbacks-traffic-migration), [tajomstvá](https://docs.cloud.google.com/run/docs/configuring/services/secrets), [časový limit](https://docs.cloud.google.com/run/docs/configuring/request-timeout), [známe obmedzenia](https://docs.cloud.google.com/run/docs/known-issues), [TTL](https://docs.cloud.google.com/firestore/native/docs/ttl), [pravidlá](https://firebase.google.com/docs/rules/manage-deploy). Čítané 30. 12. 2026. K prvému nasadeniu: [adresa služby vopred](https://docs.cloud.google.com/run/docs/triggering/https-request), [nasadenie zo zdrojov](https://docs.cloud.google.com/run/docs/deploying-source-code), [verejný prístup](https://docs.cloud.google.com/run/docs/authenticating/public), [vytvorenie tajomstva](https://docs.cloud.google.com/sdk/gcloud/reference/secrets/create), [Firebase CLI](https://firebase.google.com/docs/cli). Čítané 31. 12. 2026.

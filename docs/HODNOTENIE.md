# Hodnotenie kvality AI

Všetky percentá v tomto súbore sú namerané. Kým beh neprebehol, je tu napísané, že čaká.

## Čo sa meria

12 pevných slovenských zadaní v `scripts/eval/cases.ts`: 3 nástroje, 3 appky s ukladaním, 3 prehľady, 3 náročné. Každé má tvorbu, drobnú vizuálnu úpravu a novú funkciu, ktorá mení staršie rozhodnutie.

Odpoveď je **bez chyby**, len keď platí všetko naraz:

| Podmienka | Ako sa overuje |
|---|---|
| Úplná odpoveď | tá istá kontrola ako na serveri (`server/generatedHtml.ts`) |
| Žiadna chyba v konzole ani v kóde | izolovaný náhľad aj samostatná stránka bez prístupu na internet |
| Nič nepreteká ani sa neprekrýva, 360 až 1 280 px | `checkPreview`, teda kontrola, ktorú používa samotná appka |
| Hlavná akcia funguje | každé zadanie má vlastný postup, napríklad pridať, obnoviť stránku, skontrolovať |
| Žiadne okno `alert`, `confirm` ani `prompt` | náhľad ich nezobrazí, appka by v ňom nefungovala |
| Po úprave nič nezmizlo | prvky, ktoré zadanie žiada v `data-testid`, a kľúče uložených dát (`server/appStructure.ts`) |

Čo má druhá úprava zámerne odstrániť, nie je chyba. Vlastné `id`, ktoré si AI vymyslela, sa nehlásia vôbec. Prvok zo zadania, ktorý úprava nahrádza, je vo `mayDisappear`, dnes iba `odvody`. Zoznam teda netreba dopĺňať podľa prvého behu a počet formulárov ani dĺžka kódu o chybe nerozhodujú.

Zvlášť sa meria: zadania, kde prešli všetky opakovania, vážne nálezy `axe`, čas p50 a p95, cena a cena na jednu bezchybnú odpoveď.

Zadania žiadajú pri dôležitých prvkoch presné `data-testid`. Bez toho by sa nedalo rozoznať, či chybuje appka, alebo kontrola. Platí to rovnako pred zmenami aj po nich.

## Dá sa meraniu veriť?

`e2e/eval.spec.ts` má ku každému zadaniu ručne napísanú správnu appku, jej verziu po úprave a pokazenú verziu. Kontrola musí správne prijať a pokazenú aj neupravenú odmietnuť. Pexeso a nákupný zoznam majú každú pokazenú verziu v samostatnom teste. Výsledok: 29 z 29 testov.

## Ako sa spúšťa

```bash
npm run eval                                  vzorové appky, zadarmo
npm run eval -- --source replay --name pred   uložené odpovede znova, zadarmo
npm run eval -- --source live --name pred     iba vypíše počet volaní a cenu
npx tsx scripts/eval/compare.ts pred po       stránka na slepé porovnanie vzhľadu, zadarmo
```

Druhý príkaz potrebuje uložené odpovede v `eval-results/pred/`, posledný výsledky dvoch behov. Živý beh je **NEOVERENÝ**, model sa zatiaľ nevolal.

Živý beh potrebuje súhlas majiteľa, `--confirm-live`, `--max-usd <strop>` a `GEMINI_API_KEY`. Pred každým volaním sa overí, či by ani pri najdlhšej odpovedi neprekročil strop. Prerušený beh pokračuje tam, kde skončil. Odpovede ostávajú v `eval-results/` mimo repozitára.

| Sada | Volania | Odhad | Najviac |
|---|---|---|---|
| rýchla | 24 | 3,92 USD | 12,88 USD |
| úplná | 108 | 18,06 USD | 57,94 USD |

Čísla platia pre kód „pred“. Nový kód vie appku po kontrole sám raz opraviť, preto je jeho najvyššia cena dvojnásobná: 25,75 USD pri rýchlej sade. Strop `--max-usd` platí aj pre opravy.

Odhad počíta s 20 000 tokenmi na odpoveď vrátane premýšľania. Je to predpoklad, nie meranie.

## Výsledky

Východiskový stav: **čaká na súhlas so živým behom.** Kód „pred“ je commit `7a3498c`. Má už merací skript, ale žiadne vylepšenie fázy 5, takže sa dá zmerať kedykoľvek neskôr:

```bash
git worktree add ../vorkei-pred 7a3498c && cd ../vorkei-pred && npm ci
cp <nový kód>/scripts/eval/cases.ts scripts/eval/cases.ts
npm run eval -- --source live --name pred
```

Bez skopírovania `cases.ts` by mala každá strana trochu iné zadanie pre Pexeso. Odpovede potom skopíruj do `eval-results/pred` pri novom kóde a skontroluj ich cez `--source replay --name pred`, aby obe strany merali tie isté kontroly.

## Čo sa od kódu „pred“ zmenilo

Každý krok je samostatný commit, takže sa dá zmerať a vrátiť osobitne. Vplyv žiadneho z nich zatiaľ nie je zmeraný.

| Krok | Commit |
|---|---|
| Kontrola a oprava novej verzie | `a3fdc40` |
| Upozornenie na stratené časti | `9245851` |
| Kratší kontext a rozhodnutia projektu | `60ddfe6` |
| Nové pokyny | `d9dd3f9` |
| Poradie vstupu | `7d7cf87` |
| Očakávania podľa typu | `7c35dbc` |
| Krátke premýšľanie pri malej úprave | `8768b3d` |
| Úpravy po častiach od 30 000 znakov | `3fa5e2b` |

Slepé porovnanie ukáže dve verzie tej istej appky bez označenia. Ktorá je ktorá, prezradí až na konci.

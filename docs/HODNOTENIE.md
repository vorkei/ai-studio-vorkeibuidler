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
| Po úprave nič nezmizlo | prvky zo zadania a kľúče uložených dát (`server/appStructure.ts`) |

Zvlášť sa meria: zadania, kde prešli všetky opakovania, vážne nálezy `axe`, čas p50 a p95, cena a cena na jednu bezchybnú odpoveď.

Zadania žiadajú pri dôležitých prvkoch presné `data-testid`. Bez toho by sa nedalo rozoznať, či chybuje appka, alebo kontrola. Platí to rovnako pred zmenami aj po nich.

## Dá sa meraniu veriť?

`e2e/eval.spec.ts` má ku každému zadaniu ručne napísanú správnu appku, jej verziu po úprave a pokazenú verziu. Kontrola musí správne prijať a pokazenú aj neupravenú odmietnuť. Výsledok: 24 z 24 testov.

## Ako sa spúšťa

```
npm run eval                                  vzorové appky, zadarmo
npm run eval -- --source replay --name pred   uložené odpovede znova, zadarmo
npm run eval -- --source live --name pred     iba vypíše počet volaní a cenu
```

Živý beh potrebuje súhlas majiteľa, `--confirm-live`, `--max-usd <strop>` a `GEMINI_API_KEY`. Pred každým volaním sa overí, či by ani pri najdlhšej odpovedi neprekročil strop. Prerušený beh pokračuje tam, kde skončil. Odpovede ostávajú v `eval-results/` mimo repozitára.

| Sada | Volania | Odhad | Najviac |
|---|---|---|---|
| rýchla | 24 | 3,92 USD | 12,88 USD |
| úplná | 108 | 18,06 USD | 57,94 USD |

Odhad počíta s 20 000 tokenmi na odpoveď vrátane premýšľania. Je to predpoklad, nie meranie.

## Výsledky

Východiskový stav: **čaká na súhlas so živým behom.** Kód „pred“ je commit `7a3498c`. Má už merací skript, ale žiadne vylepšenie fázy 5, takže sa dá zmerať kedykoľvek neskôr:

```
git worktree add ../vorkei-pred 7a3498c && cd ../vorkei-pred && npm ci
npm run eval -- --source live --name pred
```

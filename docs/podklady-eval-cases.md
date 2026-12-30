# Podklady: cases.json od Gemini (fáza 5)

Zadané 30. 12. 2026. Obsahuje tých istých 12 zadaní, aké už sú v `scripts/eval/cases.ts`, len s kontrolami napísanými slovami. Súbor sa preto nepoužíva, prevzaté sú z neho len kontroly, ktoré nám chýbali.

| Návrh | Rozhodnutie |
|---|---|
| Žiadny `alert`, `confirm`, `prompt` | prevzaté pre všetkých 12 zadaní |
| Pexeso: nová hra vynuluje čas a nezdvojí interval | prevzaté, zadanie dostalo prvok `cas` |
| Pexeso: ovládanie z klávesnice | prevzaté |
| Harmonogram: prepnutie zobrazenia nestratí úlohy | prevzaté |
| Ostatné kontroly | už boli, často prísnejšie (napríklad starší záznam po úprave) |
| `allowedRemovals` s prázdnym `ids` a `allowShrink: false` | neprevzaté: každá zámerne odstránená časť by sa hlásila ako chyba, kým by to niekto ručne nedoplnil |
| Počet strán prečítaných tento rok, archív, zľavový kód | už sú v druhých úpravách, v jednoduchšom overiteľnom tvare |

Pri porovnaní sa našla chyba v našej kontrole: slovo „mesiac“ zo zadania rozpočtu sa rátalo ako sľúbený prvok, takže nahradenie filtra mesiaca, ktoré úprava žiada, by sa hlásilo ako strata. Opravené v `askedNames`, test je v `scripts/tests/eval.test.ts`.

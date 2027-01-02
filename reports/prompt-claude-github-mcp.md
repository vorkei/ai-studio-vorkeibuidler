# Prompt pre Claude: GitHub MCP a projektová dokumentácia

Si skúsený softvérový inžinier a správca MCP. Priprav tento projekt tak, aby sa v ňom Claude aj ďalší AI agenti vedeli bezpečne a samostatne orientovať.

## Projekt

- Lokálny priečinok: `/Users/vorkei/vorkei-nasadenie`
- GitHub repozitár: `vorkei/ai-studio-vorkeibuidler`
- Hlavná aplikácia je v koreňovom priečinku. Priečinok `aistudio/` skúmaj oddelene; nepredpokladaj, že ide o tú istú aplikáciu.
- Najprv over aktuálny stav repozitára a existujúce necommitnuté zmeny. Nič cudzie neprepisuj ani nerevertuj.
- Ak pracuješ na diaľku, lokálna cesta nemusí existovať: otvor dostupný checkout repozitára a zisti jeho skutočnú cestu. Necommitnuté lokálne zmeny v ňom nebudú automaticky dostupné.

## 1. GitHub MCP

- Zisti, v akom prostredí Claude beží, a podľa aktuálnej oficiálnej dokumentácie nastav oficiálny GitHub MCP server spôsobom vhodným pre toto prostredie.
- Ak je už nakonfigurovaný, najprv skontroluj jeho nastavenie a nevytváraj duplicitu.
- Nakonfiguruj prístup k repozitáru `vorkei/ai-studio-vorkeibuidler` s najmenšími potrebnými oprávneniami. Uprednostni bezpečnú autorizáciu bez ukladania tokenu do projektu.
- Nikdy nevypisuj tokeny, heslá ani iné tajomstvá. Neukladaj ich do `AGENTS.md`, `SKILL.md`, konfiguračných súborov repozitára ani commitov.
- Ak je potrebné moje prihlásenie, schválenie oprávnení alebo zmena globálnej konfigurácie, zastav sa a vyžiadaj si ho.
- Over pripojenie bezpečnou operáciou iba na čítanie. Bez môjho výslovného súhlasu nevytváraj ani nemeň PR, issues, vetvy alebo nastavenia GitHubu.
- GitHub MCP neposkytuje automaticky prístup k lokálnemu priečinku. Lokálny projekt otvor samostatne cez dostupné nástroje; nenastavuj ďalší MCP server bez môjho súhlasu.

## 2. Preskúmanie projektu

Najprv si prečítaj existujúce inštrukcie pre agentov, `README.md`, `docs/STAV.md`, `package.json`, konfiguráciu testov a ďalšie dôležité súbory. Potom preskúmaj skutočný kód a štruktúru.

Zdokumentuj iba zistené fakty:

- účel aplikácie a jej hlavné používateľské cesty,
- architektúru, dôležité moduly, komponenty a dátové toky,
- miestne cesty a relevantné odkazy v repozitári,
- databázy, úložiská, Firebase a emulátory, ak sa používajú,
- konfiguráciu, názvy environment premenných a ich účel — len bezpečné placeholdery, nikdy skutočné hodnoty,
- `.gitignore` a pravidlá práce so súbormi,
- npm skripty, testy, build, lint a spôsob ich bezpečného spúšťania,
- PWA, autentifikáciu, AI, export a synchronizáciu, ak ich kód obsahuje,
- obmedzenia, riziká a miesta, ktoré potrebuje nový agent najprv overiť.

Nevymýšľaj si URL, schémy databáz, príkazy ani oprávnenia. Nejasnosti označ ako „neoverené“. Pri dôležitých tvrdeniach uveď relatívnu cestu ku zdrojovému súboru.

## 3. Source of truth a inštrukcie

- Vytvor alebo citlivo doplň koreňový `AGENTS.md` ako navigačný a pracovný sprievodca.
- Vytvor alebo doplň `CLAUDE.md` tak, aby ho Claude načítal, odkazoval na `AGENTS.md` a zbytočne neduplikoval informácie.
- Vytvor projektový skill v `.claude/skills/` s názvom a štruktúrou podľa aktuálneho formátu Claude skills. Jeho `SKILL.md` musí obsahovať platné metadáta, situácie použitia a praktický postup práce.
- Urči poradie dôveryhodnosti zdrojov: aktuálny kód a konfigurácia, testy, priebežne udržiavaná dokumentácia. Pri rozpore ho výslovne zaznamenaj; nepredstieraj, že dokumentácia je vždy aktuálna.
- Zachovaj všetky existujúce užitočné inštrukcie. Konflikty vyrieš podľa rozsahu platnosti a viditeľne ich zdokumentuj.

## 4. Dokumentácia priečinkov

Pre každý relevantný vlastný priečinok projektu priprav aspoň 2 000 slov užitočnej dokumentácie o jeho skutočnom obsahu, zodpovednostiach, závislostiach, pravidlách zmien a overovaní. Podľa potreby ju rozdeľ medzi `AGENTS.md` a odkazované dokumenty; v lokálnom `AGENTS.md` nechaj stručnú navigáciu a pravidlá pre daný priečinok.

- Za relevantné považuj priečinky s vlastným zdrojovým kódom, testami, skriptmi a dokumentáciou. Nezapisuj do `node_modules`, `.git`, build výstupov, cache ani generovaných alebo cudzích súborov.
- Neopakuj 2 000 slov rovnakého všeobecného textu v každom priečinku. Obsah musí vychádzať z konkrétnych súborov a byť prakticky použiteľný.
- Pred tvorbou najprv vypíš zoznam priečinkov, ktoré považuješ za relevantné, a počet plánovaných dokumentov. Ak by požadovaný rozsah v niektorom priečinku vyžadoval výplň alebo vymýšľanie, upozorni ma a namiesto výplne uveď skutočný rozsah a dôvod.
- Nevytváraj inštrukcie, ktoré by agentovi prikazovali automaticky spúšťať drahé, produkčné alebo deštruktívne operácie.

## 5. Bezpečná práca a overenie

- Nemeň funkčnosť aplikácie ani dizajn; táto úloha je o dokumentácii a nastavení MCP.
- Nemeň `aistudio/`, `firestore.rules`, denné limity, právne texty ani tajné kľúče. Ak sú problémové, iba ich nahlás.
- Nenasadzuj aplikáciu, nezlučuj vetvy a nevolaj živé Gemini.
- Nevykonávaj deštruktívne git príkazy. Nerob commit ani push bez môjho súhlasu.
- Pri testoch používaj existujúce skripty, emulátory a simulácie. Najprv over, aké služby už bežia; nezastavuj cudzie procesy. Dočasné procesy, ktoré sám spustíš, po dokončení zastav.
- Over odkazy na súbory, názvy npm skriptov, platnosť formátu skillu, počet slov v dokumentácii relevantných priečinkov a funkčnosť GitHub MCP. Neodstraňuj ani neoslabuj testy.
- Ak niečo nedokážeš bezpečne overiť, povedz to namiesto tvrdenia, že je hotové.

## Na konci mi po slovensky napíš

1. Čo si nastavil a ako si overil GitHub MCP.
2. Zoznam vytvorených alebo zmenených dokumentov.
3. Počet slov za každý relevantný priečinok a zdôvodnené výnimky.
4. Výsledky kontrol a testov.
5. Čo zostáva neoverené alebo vyžaduje môj súhlas.
6. Krátky postup, ako v ďalšej Claude relácii otvoriť tento projekt a overiť MCP.

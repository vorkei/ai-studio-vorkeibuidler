export interface PromptBlueprint {
  id: string;
  order: number;
  branch: string;
  title: string;
  shortSubtitle: string;
  v0Principle: string;
  webEquivalent: string;
  impact: 'Kritický' | 'Vysoký' | 'Stredný';
  effort: 'M' | 'L';
  summary: string;
  checklist: string[];
  promptText: string;
}

export const V0_PROMPT_DECK: PromptBlueprint[] = [
  {
    id: 'prompt-composable-chat',
    order: 1,
    branch: 'feat/composable-chat-engine',
    title: 'Kompozitný chat engine a pluginové hooky',
    shortSubtitle: 'Izolované kontexty a hooky pre výkon bez zbytočných re-renderov',
    v0Principle: 'ChatProvider + 1-riadkové pluginové hooky nad zoznamom správ',
    webEquivalent: 'Rozdelené React kontexty (ref/callback) + ResizeObserver hooky bez pre-kresľovania celého zoznamu',
    impact: 'Kritický',
    effort: 'M',
    summary:
      'Rozdeľ chat do samostatných kontextových vrstiev (výška composeru, stav zoznamu správ, animácia novej správy, výška klávesnice/viewportu) a naviaž každú funkciu ako nezávislý hook.',
    checklist: [
      'Každý chat má vlastný ChatProvider s key={projectId} (žiadny presah stavu medzi projektmi ani účtami)',
      'Merania výšok bežia cez refy a callbacky bez globálnych React re-renderov pri každom pixeli',
      'Animácia prvej správy sa aktivuje výlučne pri odoslaní nového chatu (isNewChat), nikdy pri obnovení histórie',
      'Ukončenie prvej používateľskej animácie dá signál prvej odpovedi asistenta na plynulý fade-in',
    ],
    promptText: `Ideme postaviť vetvu feat/composable-chat-engine pre web + mobilnú PWA aplikáciu VORKEI (React + TypeScript + Zustand).

### Cieľ
Refaktorovať chat do kompozitnej pluginovej architektúry podľa vzoru v0 (Vercel), kde každá kľúčová vlastnosť funguje ako izolovaný kontext a samostatný hook bez zbytočných re-renderov zoznamu správ.

### Architektúra (povinné vrstvy)
1. Vytvor ChatProvider (obdoba v0), ktorý obaľuje zoznam správ s kľúčom key={accountScope + ':' + projectId}:
   - ComposerHeightProvider (live výška composeru cez ResizeObserver + ref bez trasenia layoutu)
   - MessageListProvider (scroll container ref, vzdialenosť od konca, blankSize, metóda scrollToEnd)
   - NewMessageAnimationProvider (flag isMessageSendAnimating a seenMessageIds Set)
   - KeyboardStateProvider (sledovanie window.visualViewport pre mobilnú PWA a výška virtuálnej klávesnice)
2. Rozdeľ logiku do čistých hookov pripájaných priamo v MessagesList:
   - useFirstMessageAnimation({ disabled }) — plynulé uvedenie prvej používateľskej správy + signál didUserMessageAnimate pre prvú odpoveď asistenta
   - useKeyboardAwareMessageList() — prepojenie visualViewport so spodným priestorom
   - useScrollWhenComposerSizeUpdates() — posunie chat hore iba vtedy, ak je používateľ pri spodku
   - useInitialScrollToEnd() — bezpečné počiatočné zascrollovanie na koniec existujúceho chatu

### Prísne obmedzenia
- Prepnutie účtu alebo projektu musí zahodiť staré animačné stavy a seenMessageIds (nulový únik medzi účtami).
- Už uložený/načítaný chat sa nesmie znova animovať ako nový.
- Animuj iba transform a opacity (rešpektuj prefers-reduced-motion).

### Akceptačné kritériá
- Odoslanie prvej správy v novom chate plynulo posunie bublinu a po jej usadení rozsvieti prvú odpoveď asistenta.
- Písanie do composeru nevyvoláva re-render všetkých starších správ v zozname.
- Otvorenie existujúcej histórie zobrazí správy okamžite bez animácie prvého vstupu.`,
  },
  {
    id: 'prompt-glass-composer',
    order: 2,
    branch: 'feat/glass-composer-paste-file',
    title: 'Plávajúci „glass“ composer s Paste-to-File',
    shortSubtitle: 'Rozostrený spodný vstup s dynamickým rastom a prílohami zo schránky',
    v0Principle: 'LiquidGlassContainerView + position: absolute + Paste obrázkov a dlhého textu ako .txt',
    webEquivalent: 'backdrop-blur-md plávajúci composer + ResizeObserver paddingBottom + onPaste prevod na prílohu',
    impact: 'Vysoký',
    effort: 'M',
    summary:
      'Urob composer plávajúcim nad posúvateľnými správami s jemným rozostrením, nech sa plynulo zväčšuje bez prekrytia poslednej správy a automaticky konvertuje vložené obrázky alebo dlhý text na prílohy.',
    checklist: [
      'Plávajúci composer používa backdrop-blur-md a polopriehľadné grafitové pozadie s 1px vlasovou hranou',
      'Jeho výška sa priebežne meria cez ResizeObserver a pripočítava k spodnému priestoru zoznamu správ',
      'Pri dopísaní nového riadku sa zoznam posunie hore iba ak je používateľ pri konci (vzdialenosť < 48px)',
      'Vloženie textu > 250 znakov alebo obrázka cez Ctrl+V vytvorí odnímateľný prílohový čip (.txt / náhľad)',
    ],
    promptText: `Ideme postaviť vetvu feat/glass-composer-paste-file pre web + mobilnú PWA aplikáciu VORKEI.

### Cieľ
Nahradiť statický spodný vstup plávajúcim „Liquid Glass“ composerom, ktorý sedí nad posúvateľnou konverzáciou, inteligentne reaguje na vlastný rast výšky a mení veľké vložené obsahy zo schránky na prehľadné prílohy.

### Požiadavky
1. **Plávajúci glass povrch**:
   - Umiestni composer cez absolute/sticky bottom nad zoznam správ s bezpečným odsadením env(safe-area-inset-bottom).
   - Použi jemný backdrop-blur-md, tmavý grafitový podklad (~80% opacity) a vlasovú 1px hranu.
   - Zabezpeč čistý textarea bez rušivého scrollbaru a bounce efektu; rast do max 6 riadkov.
2. **Synchronizácia výšky (useScrollWhenComposerSizeUpdates)**:
   - Meraj výšku composeru cez ResizeObserver a zapisuj ju do ComposerHeightProvider.
   - Spodný priestor zoznamu správ zahŕňa vždy composerHeight + keyboardHeight + blankSize.
   - Ak sa výška composeru zväčší a používateľ je na spodku (distanceFromEnd < 48px), posuň scroll na koniec. Ak používateľ číta staršie správy hore, s pozíciou nehýb!
3. **Paste-to-File (onPaste)**:
   - Obrázok zo schránky: vytvor objekt prílohy s dočasným object URL náhľadom, menom súboru a veľkosťou (nezabudni na revokeObjectURL pri odstránení).
   - Text dlhší než 250 znakov (alebo viac než 8 riadkov): ponúkni/automaticky konvertuj na .txt prílohu (napr. vlozeny-text-1.txt), aby nezaplavil vstupné pole.
   - Pridaj tlačidlo nahratia súboru (+) a pri každej prílohe bezpečné tlačidlo odstránenia (>= 44px touch target na mobile).

### Akceptačné kritériá
- Posledná správa nikdy neostane skrytá pod plávajúcim composerom.
- Odscrollovanie nahor a dopisovanie nových riadkov nevyhodí používateľa z miesta, ktoré práve číta.
- Vloženie dlhého logu alebo screenshotu vytvorí čitateľnú odnímateľnú prílohu a zachová čistý composer.`,
  },
  {
    id: 'prompt-blank-size-scroll',
    order: 3,
    branch: 'feat/blank-size-smart-scroll',
    title: 'Dynamický „blank size“ scroll a tlačidlo konca',
    shortSubtitle: 'Nová správa ukotvená hore, žiadny násilný autoscroll pri streamovaní',
    v0Principle: 'Dynamický contentInset.bottom (blankSize) + useInitialScrollToEnd bez inverted listu',
    webEquivalent: 'Výpočet spodného paddingu z výšky kontajnera a poslednej dvojice správ + plávajúce tlačidlo Skočiť na koniec',
    impact: 'Kritický',
    effort: 'L',
    summary:
      'Presuň každú novú používateľskú správu k hornému okraju zoznamu pomocou dynamicky počítaného spodného priestoru, bez problému obráteného listu a bez násilného posúvania počas streamovania odpovede.',
    checklist: [
      'blankSize = max(0, viewportHeight - userMsgHeight - assistantMsgHeight - composerHeight - keyboardHeight - safeGap)',
      'Ako odpoveď asistenta rastie, blankSize sa plynulo zmenšuje až na 0 bez blikania a skákania',
      'Pri streamovaní sa scroll nenúti agresívne nadol — pri odscrollovaní > 80px sa ukáže tlačidlo „Skočiť na koniec“',
      'Otvorenie existujúcej konverzácie sa spoľahlivo usadí na koniec (viacstupňový rAF settle) a potom sa plynulo zobrazí',
    ],
    promptText: `Ideme postaviť vetvu feat/blank-size-smart-scroll pre web + mobilnú PWA aplikáciu VORKEI.

### Cieľ
Implementovať spoľahlivý scrollovací model inšpirovaný v0 iOS bez používania inverted/column-reverse listu, ktorý nefunguje dobre s rýchlo streamovanými AI odpoveďami.

### Technická logika
1. **Výpočet blankSize (useMessageBlankSize)**:
   - Meraj výšku poslednej používateľskej správy, poslednej správy asistenta, kontajnera zoznamu, composeru a virtuálnej klávesnice.
   - Vzorec: blankSize = Math.max(0, containerH - lastUserH - lastAssistantH - composerH - keyboardH - 32).
   - Aplikuj bottom space = blankSize + composerH + keyboardH na vnútorný padding zoznamu (vyhni sa prázdnym spacer divom s náhodným layout skákaním).
2. **Nová odoslaná správa v existujúcom chate**:
   - Pri odoslaní vypočítaj počiatočný blankSize a okamžite posuň novú používateľskú správu na horný okraj čítacieho okna.
   - Počas postupného dopĺňania textu odpovede nechaj blankSize zmenšovať sa smerom k 0 — text sa tak prirodzene vypĺňa smerom nadol bez trasenia obrazu.
3. **Žiadny násilný autoscroll + „Skočiť na koniec“**:
   - Počas streamovania neposúvaj zoznam proti vôli používateľa.
   - Ak je distanceFromEnd > 80px, zobraz nenápadné plávajúce tlačidlo „Skočiť na koniec“ tesne nad plávajúcim composerom s hladkým scrollom (scrollIntoView / behavior: 'smooth').
4. **Počiatočné otvorenie existujúceho chatu (useInitialScrollToEnd)**:
   - Pri prepnutí na uložený projekt vykonaj sekvenciu scrollToEnd (okamžite + requestAnimationFrame + krátke 16ms ustálenie) po načítaní rozmerov, a až potom plynulo odhaľ zoznam (opacity 0 → 1).

### Akceptačné kritériá
- Nová používateľská správa vždy pristane pekne navrchu čítacej plochy.
- Dlhé streamované odpovede umožnia pokojne čítať začiatok a na jedno kliknutie skočiť na koniec.
- Otvorenie dlhej histórie nebliká a nezačína uprostred starých správ.`,
  },
  {
    id: 'prompt-staggered-stream-pool',
    order: 4,
    branch: 'feat/staggered-stream-fade-pool',
    title: 'Staggered streamovací fade-in s poolom a seen tracking',
    shortSubtitle: 'Max 4 slová naraz, 32ms rozostup, bez opakovanej animácie pri návrate',
    v0Principle: 'createUsePool(4) + createUseStaggered(32) + DisableFadeProvider',
    webEquivalent: 'Ľahký externý pool mimo React state + CSS opacity prechod + Set už videných správ per účet',
    impact: 'Vysoký',
    effort: 'M',
    summary:
      'Nahraď trhavé objavovanie tokenov jemným postupným fade-inom slov s pevným stropom súbežných animácií, adaptívnym dávkovaním pri veľkej fronte a zákazom opätovnej animácie pre už zobrazený obsah.',
    checklist: [
      'Externý pool obmedzuje počet súčasne animovaných slov/uzlov (predvolene max 4 naraz)',
      'Plánovač spúšťa položky s 32ms rozostupom; ak fronta presiahne 10 položiek, dynamicky zvýši veľkosť dávky',
      'Po dobehnutí fade-inu (evict) sa animačný wrapper odstráni a vykreslí sa čistý text',
      'DisableFade / seenMessageIds zabráni opätovnému rozsvieteniu už prečítanej správy pri prepnutí chatu',
    ],
    promptText: `Ideme postaviť vetvu feat/staggered-stream-fade-pool pre web + mobilnú PWA aplikáciu VORKEI.

### Cieľ
Dosiahnuť zamatovo plynulé zobrazovanie streamovaného textu a Markdown blokov asistenta bez preťaženia mobilného prehliadača a bez otravného opakovania animácií.

### Implementačný vzor
1. **Externý animačný pool (animationPool.ts)**:
   - Vytvor malý modul mimo React render cyklu:
     - createAnimationPool(maxConcurrent = 4): povoľuje animovať maximálne 4 slová súčasne.
     - Staggered scheduler s 32ms intervalom spúšťajúci dávku 2 položiek naraz; ak fronta narastie nad 10 položiek, zväčši dávku proporcionálne k veľkosti fronty, aby text nezaostával za rýchlym streamom.
     - Po dokončení fade-inu (500ms alebo rýchlejšie pri dlhom streame) zavolaj evict() a nahraď animovaný span obyčajným textovým uzlom.
2. **TextFadeInStaggeredIfStreaming & BlockFadeIn**:
   - Rozdeľ novodoručené časti textu na slová iba ak je isStreaming === true a správa ešte nie je v seenMessageIds.
   - Zobrazuj iba opacity (0 → 1) — žiadne posuny šírky/výšky, aby riadky neposkakovali.
   - Podpor Markdown bloky (odseky, odkazy, zoznamy, kódové bloky) bez rozbíjania zvýrazňovania syntaxe.
3. **Seen tracking (DisableFadeProvider)**:
   - Ak používateľ prepne na iný projekt/účet a vráti sa do rozbehnutého alebo dokončeného chatu, už videný obsah nesmie znova zhasnúť a znovu sa animovať.
   - Rešpektuj prefers-reduced-motion: reduce (okamžité opacity: 1 bez fronty).

### Akceptačné kritériá
- Streamovaný text pôsobí plynulo a čitateľne aj na slabších mobilných zariadeniach.
- Počas rýchleho streamu sa animácia nehromadí ani nemešká niekoľko sekúnd za koncom odpovede.
- Prepnutie medzi dvoma chatmi nikdy nespustí opakovanú fade-in animáciu pre už prečítané správy.`,
  },
  {
    id: 'prompt-mobile-keyboard-gestures',
    order: 5,
    branch: 'feat/mobile-keyboard-gestures-sheet',
    title: 'Mobilná klávesnica, swipe gestá a bottom sheets',
    shortSubtitle: 'Plynulý visualViewport, potiahnutie pre fokus/blur a palcové ovládanie PWA',
    v0Principle: 'react-native-keyboard-controller + pan-to-focus gesto + natívne bottom sheety',
    webEquivalent: 'visualViewport hook s deduplikáciou udalostí + pointer swipe gestá + accessible mobile sheet',
    impact: 'Vysoký',
    effort: 'L',
    summary:
      'Dolaď mobilný PWA zážitok: eliminuj skákanie obsahu pri otváraní klávesnice, pridaj potiahnutie nahor pre zameranie vstupu a nadol pre skrytie klávesnice, a zmeň mobilné menu na plynulé spodné sheety.',
    checklist: [
      'KeyboardStateProvider počúva visualViewport resize/scroll s deduplikáciou opakovaných udalostí po návrate z pozadia',
      'Pri otvorenej klávesnici sa najprv skracuje blankSize; obsah sa posúva nahor iba ak je používateľ na konci',
      'Potiahnutie nahor nad composerom (rýchlosť / delta > 32px) zameria vstup; stiahnutie nadol ho bezpečne rozostrí',
      'Mobilné ponuky, prílohy a výber modelu sa otvárajú ako spodný sheet (drag handle, >=44px dotykové ciele)',
    ],
    promptText: `Ideme postaviť vetvu feat/mobile-keyboard-gestures-sheet pre mobilnú PWA verziu VORKEI (iOS Safari + Android Chrome).

### Cieľ
Dosiahnuť prirodzené správanie klávesnice, dotykových gest a mobilných panelov bez blikania a skákania viewportu.

### Čo implementovať
1. **useKeyboardViewport()**:
   - Sleduj window.visualViewport (resize, scroll) a počítaj keyboardHeight = Math.max(0, window.innerHeight - vv.height - vv.offsetTop).
   - Deduplikuj opakované identické hodnoty a ošetri návrat aplikácie z pozadia (visibilitychange), aby sa neprepočítaval scroll zbytočne trikrát (presný bug, ktorý riešil v0 na iOS).
   - Rozlíš 3 stavy pri otvorení klávesnice:
     a) Používateľ je na konci a blankSize >= keyboardHeight → obsah zostáva na mieste, skráti sa len blankSize.
     b) Používateľ je na konci a blankSize < keyboardHeight → obsah sa plynulo posunie tesne nad klávesnicu.
     c) Používateľ číta staršie správy vysoko hore → klávesnica sa vysunie bez vyrušujúceho presunu pozície.
2. **Swipe gestá na composeru a správach**:
   - Potiahnutie nahor na úchytke / obale composeru (deltaY < -32 alebo vyššia rýchlosť nahor) zavolá focus() na vstupné pole.
   - Rýchle stiahnutie nadol na úchytke alebo na vrchnej hrane vstupu zavolá blur() a plynulo skryje klávesnicu bez ovplyvnenia bežného scrollovania správ.
3. **Ergonomické mobilné bottom sheety**:
   - Pre výber modelu, akcie konceptu, prílohy a rýchle príkazy použi bottom sheet s rounded-t-2xl, drag úchytkou, backdrop blur a safe-area paddingom.
   - Všetky dotykové tlačidlá majú hitbox minimálne 44×44px a fixné lišty na mobile neprekročia 15 % výšky obrazovky.

### Akceptačné kritériá
- Na mobile nedochádza k prekrytiu vstupu ani k blikaniu spodného panelu pri otvorení/zatvorení klávesnice.
- Gesto potiahnutia nahor/nadol pôsobí prirodzene a neblokuje výber textu ani scroll.
- Sheet je zatvárateľný potiahnutím nadol, klikom mimo aj klávesom Escape.`,
  },
  {
    id: 'prompt-shared-typed-api',
    order: 6,
    branch: 'feat/shared-zod-api-contract',
    title: 'Zdieľaný typovaný API kontrakt (Zod → OpenAPI → klient)',
    shortSubtitle: 'Jedna pravda pre správy, prílohy, koncepty a kontrolu spätnej kompatibility',
    v0Principle: 'Zod schémy → generovaný openapi.json → typovaný TanStack Query klient + CI contract test',
    webEquivalent: 'shared/contracts.ts ako jediný zdroj pravdy + runtime validácia vstupu/výstupu + verzia kontraktu',
    impact: 'Vysoký',
    effort: 'M',
    summary:
      'Presuň pravidlá správ, príloh, účtovej izolácie a obnovy konceptov do zdieľaného runtime-validovaného kontraktu, ktorý zabráni tichým rozchodom medzi frontendom, serverom a budúcou mobilnou aplikáciou.',
    checklist: [
      'Jednotná schéma pre ChatMessage, Attachment (mime, size limit, text/image), DraftRecord (ownerAccountId) a ApiError',
      'Runtime validácia beží pred odoslaním aj po prijatí odpovede (bezpečný fallback namiesto pádu UI)',
      'Výstupný OpenAPI / JSON popis sa dá generovať priamo zo schém pre budúcich mobilných klientov',
      'Automatický test kontroluje spätnú kompatibilitu a explicitne blokuje chýbajúci ownerAccountId na koncepte',
    ],
    promptText: `Ideme postaviť vetvu feat/shared-zod-api-contract pre VORKEI (web + pripravenosť na budúci mobilný klient).

### Cieľ
Zaviesť jednotný, runtime-validovaný API kontrakt podľa vzoru v0 Platform API: zdieľať typy, validačné pravidlá a pomocné funkcie medzi webom, serverom a budúcim mobilným klientom bez duplikácie biznis logiky.

### Rozsah implementácie
1. **Zdieľané schémy (shared/contracts/)**:
   - MessageSchema: id, projectId, role ('user' | 'assistant' | 'system'), content (1..40 000 znakov, zadanie používateľa najviac 8 000), createdAt, attachments[].
   - AttachmentSchema: id, kind ('text' | 'image'), name, mimeType, sizeBytes (max 5 MB obrázok / max 200 KB text), previewUrl alebo textContent.
   - DraftRecordSchema: povinný ownerScope (nikdy null), projectId, projectTitle, promptDraft, savedAt, schemaVersion.
   - API response envelope: diskriminovaná únia { ok: true, data } | { ok: false, code, message, retryable }.
2. **Klient s runtime validáciou**:
   - Každé odoslanie správy aj obnova konceptu prejde cez parse/safeParse.
   - Pri neplatnom payload-e vráť čitateľnú slovenskú chybu na úrovni poľa (nie surový stack trace ani pád aplikácie).
   - Pri nezhode ownerScope s aktívnym účtom záznam okamžite zablokuj a zapíš varovanie.
3. **Generovanie OpenAPI a contract test**:
   - Pridaj skript na export openapi.json zo schém a základný test spätnej kompatibility na každý commit, ktorý zakáže odstránenie alebo zúženie existujúceho povinného poľa bez zvýšenia verzie kontraktu.

### Akceptačné kritériá
- Web a server používajú jediný zdroj typov a validačných pravidiel.
- Porušená štruktúra správy, nadlimitná príloha alebo chýbajúci ownerScope sú bezpečne zachytené pred uložením či odoslaním.
- Pridanie budúceho natívneho alebo PWA klienta si nevyžiada prepisovanie backend logiky.`,
  },
];

export function formatAllPromptsForCopy(): string {
  return V0_PROMPT_DECK.map(
    item =>
      `================================================================\n` +
      `PROMPT ${item.order}: ${item.title} (${item.branch})\n` +
      `Princíp z v0 iOS: ${item.v0Principle}\n` +
      `================================================================\n\n` +
      `${item.promptText}\n`,
  ).join('\n\n');
}

export interface AppType {
  id: string;
  name: string;
  /** Beginnings of words without diacritics. More different hits mean a more certain type. */
  signs: string[];
  /** What people usually expect from this type even when they do not write it. */
  expects: string[];
}

const TYPES: AppType[] = [
  {
    id: 'saas',
    name: 'Prezentačný web',
    signs: ['web pre', 'web na', 'webstrank', 'webova stranka', 'prezentacn', 'portfoli', 'landing', 'vizitk', 'ponukou sluzieb'],
    expects: [
      'v prvej obrazovke je jasné, kto ponúka čo a komu, s jednou výzvou na akciu',
      'navigácia na sekcie stránky funguje aj na mobile',
      'služby alebo produkty s krátkym popisom a cenou, ak ju zadanie uvádza',
      'kontakt: telefón a e-mail ako klikateľné odkazy a formulár s kontrolou polí',
      'po odoslaní formulára jasné potvrdenie, že ide o ukážku a nič sa neodoslalo',
    ],
  },
  {
    id: 'kanban',
    name: 'Kanban nástenka',
    signs: ['kanban', 'nastenk', 'stlpc', 'trello'],
    expects: [
      'karta sa dá pridať, upraviť, zmazať a presunúť medzi stĺpcami',
      'presun funguje ťahaním aj tlačidlami, teda aj na mobile a z klávesnice',
      'každý stĺpec ukazuje počet kariet',
      'zmazanie sa dá vrátiť alebo sa vopred potvrdí',
      'nástenka ostane uložená po obnovení stránky',
    ],
  },
  {
    id: 'todo',
    name: 'Zoznam úloh',
    signs: ['zoznam uloh', 'spravu uloh', 'na ulohy', 'todo', 'to-do', 'nakupny zoznam', 'checklist'],
    expects: [
      'nová položka sa pridá aj klávesom Enter a pole sa hneď vyčistí',
      'položka sa dá označiť za hotovú, upraviť a zmazať',
      'filter alebo oddelenie hotových a nehotových položiek',
      'počet zostávajúcich položiek',
      'zoznam ostane uložený po obnovení stránky',
    ],
  },
  {
    id: 'dashboard',
    name: 'Prehľad',
    signs: ['dashboard', 'crm', 'prehlad', 'metrik', 'statistik', 'graf', 'report'],
    expects: [
      'hlavné čísla hore a pri nich obdobie alebo porovnanie, aby dávali zmysel',
      'tabuľka sa dá triediť a filtrovať a na mobile sa dá čítať bez posúvania stránky do strany',
      'súčty a priemery sa počítajú z dát v tabuľke, nie napevno',
      'grafy sú z inline SVG, s popismi a s hodnotami dostupnými aj ako text',
      'prázdny výsledok filtra ponúkne jeho zrušenie',
    ],
  },
  {
    id: 'settings',
    name: 'Blog a články',
    signs: ['blog', 'clank', 'magazin', 'recept'],
    expects: [
      'zoznam s nadpisom, krátkym úvodom, dátumom a kategóriou',
      'celý článok sa dá otvoriť a vrátiť sa späť na rovnaké miesto zoznamu',
      'vyhľadávanie alebo filter podľa kategórie',
      'text článku má čitateľnú šírku riadku a veľkosť písma',
    ],
  },
  {
    id: 'calculator',
    name: 'Kalkulačka',
    signs: ['kalkulack', 'vypocit', 'vypocet', 'prepocet', 'prevodnik', 'odvody'],
    expects: [
      'výsledok sa prepočíta hneď po zmene vstupu',
      'desatinné číslo sa dá zadať s čiarkou aj s bodkou',
      'prázdny, záporný alebo nezmyselný vstup ukáže správu pri poli, nikdy NaN',
      'pri výsledku je vidno, z čoho sa počítal, a sadzby sú na jednom mieste',
      'sumy v slovenskom formáte, napríklad 1 234,50 €',
    ],
  },
  {
    id: 'booking',
    name: 'Rezervácie',
    signs: ['rezervac', 'objednavac', 'objednanie termin', 'termin', 'kalendar'],
    expects: [
      'dátum v minulosti a obsadený čas sa nedajú vybrať',
      'dva záznamy sa nemôžu prekryť',
      'pred potvrdením súhrn a po ňom jasné potvrdenie s možnosťou zrušiť',
      'kontrola kontaktu priamo pri poli bez straty vyplnených údajov',
      'prehľad existujúcich rezervácií ostane uložený po obnovení stránky',
    ],
  },
  {
    id: 'shop',
    name: 'Obchod',
    signs: ['eshop', 'e-shop', 'obchod s', 'kosik', 'predaj produktov'],
    expects: [
      'produkty s cenou, dostupnosťou a filtrom alebo hľadaním',
      'v košíku sa dá zmeniť množstvo a položku odobrať, súčet sa hneď prepočíta',
      'prázdny košík ponúkne cestu späť k produktom',
      'objednávka je ukážka: žiadne platobné údaje a jasné upozornenie',
      'košík ostane uložený po obnovení stránky',
    ],
  },
  {
    id: 'game',
    name: 'Hra',
    signs: ['hra ', 'hru', 'hry', 'pexeso', 'kviz', 'hadik', 'tetris', 'sudoku', 'piskvork'],
    expects: [
      'pravidlá sú jasné ešte pred prvým ťahom',
      'ovládanie dotykom aj klávesnicou',
      'stav hry, skóre alebo čas sú stále viditeľné',
      'jasný koniec hry s výsledkom a tlačidlom na novú hru',
      'nová hra naozaj vynuluje celý stav vrátane časovačov',
      'najlepší výsledok ostane uložený',
    ],
  },
  {
    id: 'budget',
    name: 'Financie',
    signs: ['rozpocet', 'vydavk', 'prijm', 'faktur', 'vyuctovan', 'uspor'],
    expects: [
      'záznam má sumu, dátum a kategóriu a dá sa upraviť aj zmazať',
      'sumy sa počítajú v centoch, takže súčty sedia na cent',
      'súhrn za obdobie a podľa kategórie',
      'sumy v slovenskom formáte, napríklad 1 234,50 €',
      'záznamy ostanú uložené po obnovení stránky',
    ],
  },
];

/**
 * The type that the first sentence clearly describes, or null. Later sentences list details, which
 * would only mislead, and a wrong guess does more harm than none.
 */
export function detectAppType(prompt: string): AppType | null {
  const sentence = /^[^.!?\n]*/.exec(prompt.trim())?.[0] ?? '';
  const text = ` ${sentence.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/\s+/g, ' ')} `;
  const found = TYPES.map(type => {
    const at = type.signs.map(sign => text.search(new RegExp(`[^a-z0-9]${sign}`))).filter(index => index >= 0);
    return { type, hits: at.length, first: Math.min(...at) };
  }).filter(({ hits }) => hits > 0);
  // With the same number of signs, the thing named first is what the person wants.
  found.sort((a, b) => b.hits - a.hits || a.first - b.first);
  return found[0]?.type ?? null;
}

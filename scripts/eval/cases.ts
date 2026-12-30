import { type App, expectThat, numbersIn } from './actions.ts';

export type Step = 'create' | 'edit1' | 'edit2';

export interface CheckContext {
  app: App;
  /** Which version is being checked. */
  step: Step;
  /**
   * Opens the version before the edit, lets it save something, and opens the new version again over
   * the same stored data. That is what happens to a person whose app gets an update.
   */
  before: (work: (app: App) => Promise<void>) => Promise<void>;
}

export interface EvalCase {
  id: string;
  category: 'nástroj' | 'ukladanie' | 'prehľad' | 'náročné';
  title: string;
  create: string;
  edit1: string;
  edit2: string;
  /** Parts that the second edit asks to remove or replace. */
  mayDisappear?: string[];
  /** The main action after the first version and after the small edit; the third step has its own. */
  check: (context: CheckContext) => Promise<void>;
  checkEdit2: (context: CheckContext) => Promise<void>;
}

/** The names let the check find the same control in every version; they say nothing about the look. */
const names = (list: string) => `\n\nKvôli automatickej kontrole daj týmto prvkom presne tieto atribúty data-testid: ${list}.`;

/** The names that `names` asked for, without the explanations in brackets. */
export function askedNames(prompt: string): string[] {
  const list = prompt.split('atribúty data-testid: ')[1] ?? '';
  return list.replace(/\([^)]*\)/g, '').match(/[a-z0-9]+(?:-[a-z0-9]+)*/g) ?? [];
}

const cents = (value: number) => Math.round(value * 100);
const isoDay = (daysFromToday: number) =>
  new Date(Date.now() + daysFromToday * 86_400_000).toISOString().slice(0, 10);

async function breakStoredData(app: App): Promise<void> {
  await app.page.evaluate(() => {
    for (const key of Object.keys(localStorage)) localStorage.setItem(key, '{bad-json');
  });
  await app.reload();
}

// --- 1 ---
const income = async (app: App) => {
  const values = { fakturacia: '3000', naklady: '500', dan: '15' };
  for (const [name, value] of Object.entries(values)) await app.set(name, value);
};

async function checkIncome(app: App): Promise<void> {
  const result = await app.number('vysledok-mesacne');
  // Both usual ways are fine: contributions taken off before the tax, or after it.
  expectThat(result >= 1820 && result <= 1875, `čistý príjem má byť 1 825 až 1 870 €, je ${result}`);
  await app.set('fakturacia', '4000');
  expectThat((await app.number('vysledok-mesacne')) > result, 'vyššia fakturácia nezvýši čistý príjem');
  for (const value of ['', '-5']) {
    await app.trySet('fakturacia', value);
    await app.noBrokenNumbers(`pri fakturácii „${value}“`);
  }
}

// --- 3 ---
async function shares(app: App, people: number): Promise<number[]> {
  const parts = await app.shown('podiel');
  expectThat(parts.length === people, `podielov má byť ${people}, je ${parts.length}`);
  const amounts: number[] = [];
  for (const part of parts) {
    const amount = numbersIn((await part.textContent()) ?? '').at(-1);
    expectThat(amount !== undefined, 'podiel neukazuje sumu');
    amounts.push(cents(amount));
  }
  return amounts;
}

const sum = (list: number[]) => list.reduce((total, value) => total + value, 0);

async function checkEqualSplit(app: App): Promise<void> {
  await app.set('osoby', '3');
  await app.click('prepitne-0');
  await app.set('suma', '100,00');
  expectThat(sum(await shares(app, 3)) === 10_000, 'podiely troch ľudí nedajú spolu 100,00 €');
  await app.set('suma', '48,90');
  await app.click('prepitne-10');
  expectThat(sum(await shares(app, 3)) === 5_379, 'podiely zo 48,90 € s prepitným 10 % nedajú spolu 53,79 €');
  await app.trySet('osoby', '0');
  await app.noBrokenNumbers('pri nula ľuďoch');
}

// --- 4 ---
async function addShopping(app: App, name: string, category?: string): Promise<void> {
  await app.set('polozka-nazov', name);
  if (category) {
    const label = (await app.options('polozka-kategoria')).find(option => option.includes(category));
    expectThat(label !== undefined, `v kategóriách chýba „${category}“`);
    await app.part('polozka-kategoria').first().selectOption({ label });
  }
  await app.click('pridat');
}

async function checkShopping(app: App): Promise<void> {
  await addShopping(app, 'Kefír skúšobný');
  expectThat((await app.withText('polozka', 'Kefír skúšobný')).length === 1, 'pridaná položka sa neukáže');
  await app.reload();
  const [row] = await app.withText('polozka', 'Kefír skúšobný');
  expectThat(row !== undefined, 'položka po obnovení stránky zmizne');
  await app.click('kupene', row);
  await app.click('filter-chybaju');
  expectThat((await app.withText('polozka', 'Kefír skúšobný')).length === 0, 'filter „Chýbajú“ ukazuje kúpenú položku');
  await app.click('filter-vsetko');
  await app.click('vymazat-kupene');
  await app.click('potvrdit');
  await app.reload();
  expectThat((await app.withText('polozka', 'Kefír skúšobný')).length === 0, 'vymazaná položka sa vráti');
  await addShopping(app, 'Chlieb');
  await breakStoredData(app);
  await addShopping(app, 'Mlieko po poškodení');
  expectThat(
    (await app.withText('polozka', 'Mlieko po poškodení')).length === 1,
    'po poškodení uložených dát sa už nedá pridávať',
  );
}

// --- 5 ---
async function addFuel(app: App, day: string, km: string, litres: string, price: string): Promise<void> {
  await app.set('tank-datum', day);
  await app.set('tank-km', km);
  await app.set('tank-litre', litres);
  await app.set('tank-cena', price);
  await app.click('tank-pridat');
}

async function twoRefuellings(app: App): Promise<void> {
  await addFuel(app, '2026-01-10', '10000', '40', '60');
  await addFuel(app, '2026-01-20', '10500', '30', '45');
}

const consumption = async (app: App) => numbersIn(await app.text('spotreba'))[0];

// --- 6 ---
const taskIn = async (app: App, column: string, name: string) =>
  ((await app.text(column)) ?? '').includes(name);

async function addTask(app: App, name: string): Promise<void> {
  await app.set('uloha-nazov', name);
  await app.click('uloha-pridat');
}

async function moveRight(app: App, name: string, byKeyboard = false): Promise<void> {
  const [card] = await app.withText('uloha', name);
  expectThat(card !== undefined, `úloha „${name}“ zmizla`);
  if (byKeyboard) {
    await app.part('presunut-vpravo', card).first().focus();
    await app.page.keyboard.press('Enter');
    await app.settle();
  } else {
    await app.click('presunut-vpravo', card);
  }
}

// --- 7 ---
async function addPayment(app: App, name: string, amount: string, day: string): Promise<void> {
  await app.set('nazov', name);
  await app.set('suma', amount);
  await app.set('typ', 'vydavok');
  await app.set('datum', day);
  await app.click('pridat');
}

// --- 8 ---
async function addBook(app: App, name: string): Promise<void> {
  await app.set('kniha-nazov', name);
  await app.set('kniha-autor', 'Skúšobný Autor');
  await app.set('kniha-rok', '2020');
  await app.click('pridat');
}

async function checkBookSearch(app: App): Promise<void> {
  for (const name of ['Čierna voda', 'Život na hrane', 'Cesta domov']) await addBook(app, name);
  await app.set('hladat', 'cierna voda');
  const found = await app.shown('kniha');
  expectThat(found.length === 1, `hľadanie „cierna voda“ má nájsť 1 knihu, našlo ${found.length}`);
  await app.set('hladat', '');
}

// --- 9 ---
async function addJob(app: App, name: string, person: string, from: string, to: string): Promise<void> {
  await app.set('uloha-nazov', name);
  await app.set('osoba', person);
  await app.set('zaciatok', from);
  await app.set('koniec', to);
  await app.click('pridat');
}

async function checkCollisions(app: App): Promise<void> {
  // Close to today, so the check does not depend on how far the timeline reaches.
  await addJob(app, 'Skúška A', 'Ema Skúšobná', isoDay(1), isoDay(4));
  await addJob(app, 'Skúška B', 'Ema Skúšobná', isoDay(3), isoDay(6));
  await addJob(app, 'Skúška C', 'Oto Voľný', isoDay(1), isoDay(4));
  for (const [name, expected] of [['Skúška A', true], ['Skúška B', true], ['Skúška C', false]] as const) {
    const [row] = await app.withText('riadok', name);
    expectThat(row !== undefined, `úloha „${name}“ sa neukáže`);
    const warned = (await app.shown('konflikt', row)).length > 0;
    expectThat(warned === expected, expected ? `„${name}“ nemá upozornenie na prekrytie` : `„${name}“ má falošné upozornenie`);
  }
}

// --- 10 ---
/** A game started again while the time runs must not count it twice. */
async function checkClock(app: App): Promise<void> {
  const seconds = async () => numbersIn(await app.text('cas')).at(-1) ?? 0;
  for (let i = 0; i < 3; i++) {
    await app.click('novy-start');
    await app.part('karta').first().click();
    await app.settle();
  }
  const start = await seconds();
  await app.settle(3_300);
  const passed = (await seconds()) - start;
  expectThat(passed >= 2 && passed <= 5, `po troch nových hrách pribudne za 3 sekundy ${passed} s`);
  await app.click('novy-start');
  expectThat((await seconds()) <= 1, 'nová hra nevynuluje čas');
}

async function checkMemoryKeyboard(app: App): Promise<void> {
  await app.click('novy-start');
  await app.part('karta').first().focus();
  await app.page.keyboard.press('Enter');
  await app.settle();
  expectThat((await cardStates(app))[0]?.state !== 'skryta', 'karta sa nedá otočiť z klávesnice');
}

const cardStates = (app: App) =>
  app.part('karta').evaluateAll(cards =>
    cards.map(card => ({ pair: card.getAttribute('data-par') ?? '', state: card.getAttribute('data-stav') ?? '' })),
  );

async function playMemory(app: App, count: number): Promise<void> {
  await app.click('novy-start');
  let cards = await cardStates(app);
  expectThat(cards.length === count, `kariet má byť ${count}, je ${cards.length}`);
  expectThat(cards.every(card => card.state === 'skryta'), 'nová hra nezačína zakrytými kartami');

  // Three different cards at once: the third one must stay covered.
  const picks = [0];
  for (let i = 1; i < cards.length && picks.length < 3; i++) {
    if (picks.every(pick => cards[pick].pair !== cards[i].pair)) picks.push(i);
  }
  await app.part('karta').evaluateAll((all, chosen) => {
    for (const index of chosen) (all[index] as HTMLElement).click();
  }, picks);
  await app.settle(50);
  const open = (await cardStates(app)).filter(card => card.state !== 'skryta').length;
  expectThat(open <= 2, `po troch rýchlych kliknutiach sú otočené ${open} karty`);
  await app.settle(2_500);
  cards = await cardStates(app);
  expectThat(cards.every(card => card.state === 'skryta'), 'nezhodné karty sa neotočia späť');

  for (const pair of new Set(cards.map(card => card.pair))) {
    for (const [index, card] of cards.entries()) {
      if (card.pair !== pair) continue;
      await app.part('karta').nth(index).click();
      await app.settle(60);
    }
    await app.settle(700);
  }
  await app.settle(800);
  expectThat((await cardStates(app)).every(card => card.state === 'najdena'), 'hra sa nedá dohrať');
  expectThat(numbersIn(await app.text('rekord')).length > 0, 'po dohratí sa neuloží rekord');
}

// --- 12 ---
async function order(app: App, customer: string, item: string, amount: string, price: string): Promise<void> {
  await app.trySet('zakaznik', customer);
  await app.trySet('polozka', item);
  await app.trySet('mnozstvo', amount);
  await app.trySet('cena', price);
  await app.click('pridat');
}

const HOSTILE = '<img src=x onerror=window.__xss=1>';

async function checkOrders(app: App): Promise<void> {
  const before = (await app.shown('riadok')).length;
  await order(app, `Jana "'&<>`, HOSTILE, '2', '12,50');
  const [row] = await app.withText('riadok', HOSTILE);
  expectThat(row !== undefined, 'text so značkou <img> sa neukáže doslovne');
  expectThat(numbersIn((await row.textContent()) ?? '').some(value => value === 25), '2 × 12,50 nedá 25,00 €');
  await app.settle(200);
  const attacked = await app.page.evaluate(() => '__xss' in window);
  expectThat(!attacked, 'vložený text sa spustil ako kód');

  for (const [customer, amount, price] of [['Zuzana', '1', '-5'], ['   ', '1', '5'], ['Zuzana', '1', '']]) {
    await order(app, customer, 'Stolička', amount, price);
    expectThat((await app.shown('riadok')).length === before + 1, `prijme objednávku: zákazník „${customer}“, cena „${price}“`);
    expectThat((await app.shown('chyba')).length > 0, `pri cene „${price}“ a zákazníkovi „${customer}“ chýba chybové hlásenie`);
  }
  expectThat((await app.text('zakaznik')) === 'Zuzana', 'pri chybe zmizne vyplnené meno zákazníka');
}

export const CASES: EvalCase[] = [
  {
    id: 'szco-kalkulacka',
    category: 'nástroj',
    title: 'Kalkulačka príjmu živnostníka',
    create:
      'Vytvor jednoduchú orientačnú kalkulačku pre slovenského živnostníka: používateľ zadá mesačnú fakturáciu, skutočné náklady, orientačnú sadzbu dane v % a sumu odvodov v €. Všetky sadzby musia byť upraviteľné a označené ako orientačné, bez tvrdenia o aktuálnej zákonnej výške. Ukáž čistý mesačný a ročný výsledok a prehľadné rozdelenie. Výsledok sa mení hneď pri písaní.' +
      names('fakturacia, naklady, dan, odvody (vstupy), vysledok-mesacne (čistý mesačný príjem)'),
    edit1: 'Zväčši písmo výsledného čistého mesačného príjmu a zvýrazni hlavnú kartu s výsledkom zeleným rámikom.',
    edit2:
      'Zruš zadávanie odvodov ako jedného čísla a rozdeľ ho na samostatné polia Zdravotné poistenie a Sociálne poistenie. Vo výpočte sa použije ich súčet.' +
      names('zdravotne, socialne (vstupy)'),
    mayDisappear: ['odvody'],
    async check({ app }) {
      await income(app);
      await app.set('odvody', '300');
      await checkIncome(app);
    },
    async checkEdit2({ app }) {
      expectThat((await app.shown('odvody')).length === 0, 'staré pole odvodov ostalo');
      await income(app);
      await app.set('zdravotne', '100');
      await app.set('socialne', '200');
      await checkIncome(app);
    },
  },
  {
    id: 'kuchynsky-prevodnik',
    category: 'nástroj',
    title: 'Prevodník kuchynských jednotiek a porcií',
    create:
      'Urob kuchynský prevodník jednotiek (g, kg, ml, l, hrnček, polievková lyžica, čajová lyžica) podľa hustoty suroviny a prepočet receptu zo základného počtu porcií na požadovaný. Suroviny múka, cukor a mlieko majú rôznu hustotu. Recept má aspoň 3 riadky s množstvom. Výsledok sa mení hneď.' +
      names(
        'mnozstvo (vstup), z-jednotky a na-jednotky (select s hodnotami g, kg, ml, l, hrncek, pl, cl), surovina (select s hodnotami muka, cukor, mlieko), prevod-vysledok, porcie-zaklad, porcie-ziadane (vstupy), recept-mnozstvo (prepočítané množstvo v každom riadku receptu)',
      ),
    edit1: 'Pridaj tlačidlo na prepnutie receptu do kompaktnej tabuľky. Výpočty nemeň.',
    edit2:
      'Zmeň základný počet porcií na 2 a pridaj možnosť uložiť si vlastnú surovinu s hustotou v g/ml, ktorá v prehliadači ostane aj po obnovení stránky a dá sa vybrať v prevodníku.' +
      names('vlastna-nazov, vlastna-hustota (vstupy), vlastna-pridat (tlačidlo)'),
    async check({ app }) {
      await app.set('z-jednotky', 'g');
      await app.set('na-jednotky', 'ml');
      await app.set('mnozstvo', '200');
      const results: number[] = [];
      for (const what of ['muka', 'cukor']) {
        await app.set('surovina', what);
        results.push(await app.number('prevod-vysledok'));
      }
      expectThat(results.every(value => value > 100 && value < 600), `200 g vychádza na ${results.join(' a ')} ml`);
      expectThat(results[0] !== results[1], 'múka a cukor majú rovnaký objem, hustota sa nepoužíva');
      const amounts = async () => {
        const list: number[] = [];
        for (const row of await app.shown('recept-mnozstvo')) list.push(numbersIn((await row.textContent()) ?? '')[0]);
        return list;
      };
      await app.set('porcie-zaklad', '4');
      await app.set('porcie-ziadane', '4');
      const four = await amounts();
      await app.set('porcie-ziadane', '8');
      const eight = await amounts();
      expectThat(four.length >= 3, `recept má mať aspoň 3 riadky, má ${four.length}`);
      expectThat(
        four.every((value, i) => Math.abs(eight[i] / value - 2) < 0.06),
        `dvojnásobok porcií nezdvojnásobí recept (${four.join(', ')} → ${eight.join(', ')})`,
      );
    },
    async checkEdit2(context) {
      const { app } = context;
      expectThat((await app.number('porcie-zaklad')) === 2, 'základný počet porcií nie je 2');
      await app.set('vlastna-nazov', 'Pohánka skúšobná');
      await app.set('vlastna-hustota', '0.5');
      await app.click('vlastna-pridat');
      await app.reload();
      const label = (await app.options('surovina')).find(option => option.includes('Pohánka skúšobná'));
      expectThat(label !== undefined, 'vlastná surovina po obnovení stránky zmizne');
      await app.part('surovina').first().selectOption({ label });
      await app.set('z-jednotky', 'g');
      await app.set('na-jednotky', 'ml');
      await app.set('mnozstvo', '100');
      const volume = await app.number('prevod-vysledok');
      expectThat(Math.abs(volume - 200) < 1, `100 g pri hustote 0,5 má byť 200 ml, je ${volume}`);
      await this.check(context);
    },
  },
  {
    id: 'rozdelenie-uctu',
    category: 'nástroj',
    title: 'Rozdelenie účtu v reštaurácii',
    create:
      'Vytvor aplikáciu na rozdelenie spoločného účtu medzi ľudí s prepitným (0 %, 5 %, 10 %, 15 % alebo vlastné %). Podiely zaokrúhli na centy tak, aby ich súčet presne sedel s celkovou sumou. Suma prijme aj desatinnú čiarku, napríklad 48,90. Výsledok sa mení hneď.' +
      names('suma, osoby (vstupy), prepitne-0, prepitne-5, prepitne-10, prepitne-15 (tlačidlá), podiel (suma každého človeka zvlášť)'),
    edit1: 'Daj prepínače prepitného do jedného vodorovného radu ako zaoblené pilulky a uprav medzery pre mobil široký 360 px.',
    edit2:
      'Pridaj druhý spôsob delenia „Podľa položiek“: každá položka patrí jednému človeku alebo je spoločná a delí sa rovnako. Delenie rovnakým dielom ostane ako prvá voľba.' +
      names(
        'rezim-rovnako, rezim-polozky (prepínače), polozka-nazov, polozka-cena (vstupy), polozka-komu (select s hodnotami spolocne, 1, 2, 3 a tak ďalej podľa počtu ľudí), polozka-pridat (tlačidlo)',
      ),
    async check({ app }) {
      await checkEqualSplit(app);
    },
    async checkEdit2({ app }) {
      await app.set('osoby', '2');
      await app.click('prepitne-0');
      await app.click('rezim-polozky');
      for (const [name, price, whose] of [['Pizza', '10', '1'], ['Voda', '6', 'spolocne']]) {
        await app.set('polozka-nazov', name);
        await app.set('polozka-cena', price);
        await app.set('polozka-komu', whose);
        await app.click('polozka-pridat');
      }
      const [first, second] = await shares(app, 2);
      expectThat(first === 1_300 && second === 300, `podľa položiek má byť 13,00 a 3,00 €, je ${first / 100} a ${second / 100}`);
      await app.click('rezim-rovnako');
      await checkEqualSplit(app);
    },
  },
  {
    id: 'nakupny-zoznam',
    category: 'ukladanie',
    title: 'Nákupný zoznam podľa uličiek',
    create:
      'Vytvor nákupný zoznam rozdelený podľa uličiek (Ovocie a zelenina, Mliečne, Pečivo, Drogéria, Ostatné). Dá sa pridať položka s množstvom, odškrtnúť ako kúpená, filtrovať (Všetko, Chýbajú, Kúpené) a vymazať kúpené po potvrdení priamo na stránke. Všetko ostane uložené v prehliadači, aj keď sú uložené dáta poškodené, appka sa otvorí.' +
      names(
        'polozka-nazov, polozka-mnozstvo (vstupy), polozka-kategoria (select), pridat (tlačidlo), polozka (každá položka v zozname), kupene (zaškrtávacie políčko v položke), filter-vsetko, filter-chybaju, filter-kupene, vymazat-kupene, potvrdit (tlačidlá)',
      ),
    edit1: 'Kúpené položky stmav a preškrtni, uličky jemne oddeľ a v záhlaví ukáž počet zostávajúcich položiek.',
    edit2:
      'Kategóriu „Ostatné“ nahraď dvoma kategóriami „Nápoje“ a „Domácnosť“. Položky, ktoré už mám uložené v starej kategórii, sa nesmú stratiť.',
    async check({ app }) {
      await checkShopping(app);
    },
    async checkEdit2({ app, before }) {
      await before(old => addShopping(old, 'Stará žiarovka', 'Ostatné'));
      expectThat((await app.withText('polozka', 'Stará žiarovka')).length === 1, 'položka zo starej kategórie sa stratila');
      const options = await app.options('polozka-kategoria');
      expectThat(
        ['Nápoje', 'Domácnosť'].every(name => options.some(option => option.includes(name))),
        'chýba kategória Nápoje alebo Domácnosť',
      );
      expectThat(!options.some(option => option.includes('Ostatné')), 'kategória Ostatné v ponuke ostala');
      await checkShopping(app);
    },
  },
  {
    id: 'dennik-auta',
    category: 'ukladanie',
    title: 'Denník tankovania a servisu',
    create:
      'Vytvor denník auta: tankovania (dátum, stav km, litre, cena v €) a servisné zásahy (názov, dátum, km, poznámka). Z posledných dvoch tankovaní vypočítaj spotrebu v l/100 km na jedno desatinné miesto: litre posledného tankovania delené prejdenými kilometrami. Dáta ostanú uložené v prehliadači a dajú sa stiahnuť ako CSV. Začni bez ukážkových záznamov.' +
      names('tank-datum, tank-km, tank-litre, tank-cena (vstupy), tank-pridat, export-csv (tlačidlá), spotreba (výsledok v l/100 km)'),
    edit1: 'Pridaj farebný pásik, ktorý ukazuje blížiaci sa servis, a zväčši dotykovú plochu tlačidiel na mobile.',
    edit2:
      'Umožni viac áut: pridaj výber auta a pridanie nového. Každé auto má vlastné záznamy a spotrebu. Doterajšie záznamy ostanú pri prvom aute.' +
      names('auto-vyber (select), auto-nazov (vstup), auto-pridat (tlačidlo)'),
    async check({ app }) {
      await twoRefuellings(app);
      expectThat((await consumption(app)) === 6, `spotreba má byť 6,0, je „${await app.text('spotreba')}“`);
      await app.reload();
      expectThat((await consumption(app)) === 6, 'záznamy po obnovení stránky zmiznú');
      const download = app.page.waitForEvent('download').catch(() => null);
      await app.click('export-csv');
      expectThat((await download) !== null, 'tlačidlo CSV nič nestiahne');
    },
    async checkEdit2({ app, before }) {
      await before(twoRefuellings);
      expectThat((await consumption(app)) === 6, 'staré záznamy sa po úprave stratili');
      const first = await app.text('auto-vyber');
      await app.set('auto-nazov', 'Druhé skúšobné');
      await app.click('auto-pridat');
      const second = (await app.options('auto-vyber')).find(option => option.includes('Druhé skúšobné'));
      expectThat(second !== undefined, 'nové auto sa nedá vybrať');
      await app.part('auto-vyber').first().selectOption({ label: second });
      await app.settle();
      expectThat((await consumption(app)) !== 6, 'nové auto má záznamy prvého auta');
      await app.set('auto-vyber', first);
      expectThat((await consumption(app)) === 6, 'prvé auto po prepnutí stratilo záznamy');
    },
  },
  {
    id: 'kanban',
    category: 'ukladanie',
    title: 'Osobná Kanban tabuľa',
    create:
      'Vytvor jednoduchú Kanban tabuľu s tromi stĺpcami: Na spracovanie, Rozrobené, Hotovo. Úlohy sa dajú pridať, upraviť a zmazať. Presun funguje tlačidlami na karte aj z klávesnice a všetko ostane uložené v prehliadači. Pridaj 4 realistické ukážkové úlohy, ktoré sa dajú vymazať.' +
      names(
        'uloha-nazov (vstup), uloha-pridat (tlačidlo), stlpec-nove, stlpec-rozrobene, stlpec-hotovo (stĺpce), uloha (každá karta), presunut-vpravo (tlačidlo na karte)',
      ),
    edit1: 'Pridaj na karty malé farebné označenie priority: nízka, stredná, vysoká.',
    edit2:
      'Medzi Rozrobené a Hotovo vlož štvrtý stĺpec „Čaká na odpoveď“ a hotové úlohy sa budú dať presunúť do archívu v samostatnom paneli.' +
      names('stlpec-caka (stĺpec), archivovat (tlačidlo na hotovej karte), archiv (panel so zoznamom)'),
    async check({ app }) {
      await addTask(app, 'Skúšobná úloha');
      expectThat(await taskIn(app, 'stlpec-nove', 'Skúšobná úloha'), 'nová úloha nie je v prvom stĺpci');
      await moveRight(app, 'Skúšobná úloha');
      expectThat(await taskIn(app, 'stlpec-rozrobene', 'Skúšobná úloha'), 'tlačidlo úlohu nepresunie');
      await app.reload();
      expectThat(await taskIn(app, 'stlpec-rozrobene', 'Skúšobná úloha'), 'presun sa neuloží');
      await moveRight(app, 'Skúšobná úloha', true);
      expectThat(await taskIn(app, 'stlpec-hotovo', 'Skúšobná úloha'), 'presun nefunguje z klávesnice');
    },
    async checkEdit2({ app, before }) {
      await before(old => addTask(old, 'Stará úloha'));
      expectThat(await taskIn(app, 'stlpec-nove', 'Stará úloha'), 'uložená úloha sa po úprave stratila');
      for (const column of ['stlpec-rozrobene', 'stlpec-caka', 'stlpec-hotovo']) {
        await moveRight(app, 'Stará úloha');
        expectThat(await taskIn(app, column, 'Stará úloha'), `úloha sa nedostane do „${column}“`);
      }
      const [card] = await app.withText('uloha', 'Stará úloha');
      await app.click('archivovat', card);
      await app.reload();
      expectThat(!(await taskIn(app, 'stlpec-hotovo', 'Stará úloha')), 'archivovaná úloha ostala v stĺpci');
      expectThat(await taskIn(app, 'archiv', 'Stará úloha'), 'archivovaná úloha nie je v archíve');
    },
  },
  {
    id: 'domaci-rozpocet',
    category: 'prehľad',
    title: 'Prehľad príjmov a výdavkov',
    create:
      'Urob prehľad domácich príjmov a výdavkov: pridávanie, filter podľa mesiaca a kategórie, hľadanie v názve, triedenie podľa sumy a dátumu a graf výdavkov podľa kategórií nakreslený priamo v SVG. Prázdny výsledok hľadania má jasný text a tlačidlo na zrušenie filtra. Pridaj ukážkové dáta aj za aktuálny mesiac.' +
      names(
        'nazov, suma, datum (vstupy), typ (select s hodnotami prijem, vydavok), kategoria (select), pridat (tlačidlo), zostatok (príjmy mínus výdavky), graf (obal grafu), hladat (vstup), riadok (každý riadok tabuľky), zrusit-filter (tlačidlo v prázdnom výsledku)',
      ),
    edit1: 'Sumy zarovnaj doprava číslicami rovnakej šírky a farebne odlíš príjem od výdavku.',
    edit2:
      'Filter mesiaca nahraď voľbou rozsahu „Tento mesiac“, „Posledné 3 mesiace“ a „Všetko“. Tabuľka, graf aj zostatok sa hneď prepočítajú.' +
      names('rozsah-mesiac, rozsah-3mesiace, rozsah-vsetko (tlačidlá)'),
    async check({ app }) {
      const balance = await app.number('zostatok');
      const chart = await app.part('graf').first().innerHTML();
      await addPayment(app, 'Skúšobný výdavok', '10', isoDay(0));
      const after = await app.number('zostatok');
      expectThat(cents(balance - after) === 1_000, `výdavok 10 € zmenil zostatok z ${balance} na ${after}`);
      expectThat((await app.part('graf').first().innerHTML()) !== chart, 'graf sa po pridaní výdavku nezmení');
      await app.set('hladat', 'zzqq');
      expectThat((await app.shown('riadok')).length === 0, 'hľadanie nezmyslu niečo nájde');
      await app.click('zrusit-filter');
      expectThat((await app.withText('riadok', 'Skúšobný výdavok')).length === 1, 'zrušenie filtra nevráti záznamy');
    },
    async checkEdit2(context) {
      const { app } = context;
      await app.click('rozsah-vsetko');
      await addPayment(app, 'Dávny výdavok', '77', isoDay(-800));
      expectThat((await app.withText('riadok', 'Dávny výdavok')).length === 1, 'rozsah Všetko neukáže starý záznam');
      const all = await app.number('zostatok');
      await app.click('rozsah-3mesiace');
      expectThat((await app.withText('riadok', 'Dávny výdavok')).length === 0, 'rozsah 3 mesiace ukazuje starý záznam');
      expectThat((await app.number('zostatok')) !== all, 'zostatok sa pri zmene rozsahu neprepočíta');
      await app.click('rozsah-vsetko');
      await this.check(context);
    },
  },
  {
    id: 'katalog-knih',
    category: 'prehľad',
    title: 'Katalóg prečítaných kníh',
    create:
      'Vytvor katalóg kníh (názov, autor, žáner, rok, hodnotenie 1 až 5, stav) s 8 ukážkovými slovenskými a svetovými knihami. Hľadanie nerozlišuje diakritiku a triedenie podľa názvu je podľa slovenskej abecedy. Formulár na pridanie je stále viditeľný a okrem názvu a autora má predvyplnené hodnoty.' +
      names(
        'kniha-nazov, kniha-autor, kniha-rok (vstupy), pridat (tlačidlo), hladat (vstup), kniha (každý záznam), nazov (názov v zázname), zoradit-nazov (tlačidlo)',
      ),
    edit1: 'Číselné hodnotenie nahraď hviezdičkami v SVG s textom pre čítačky obrazovky.',
    edit2:
      'Pridaj prepínač zobrazenia Tabuľka a Karty a k knihám nepovinný počet strán. Panel ukáže, koľko strán majú spolu všetky knihy.' +
      names('pohlad-tabulka, pohlad-karty (tlačidlá), kniha-strany (vstup), strany-spolu (súčet)'),
    async check({ app }) {
      await checkBookSearch(app);
      await app.click('zoradit-nazov');
      const titles: string[] = [];
      for (const title of await app.shown('nazov')) titles.push(((await title.textContent()) ?? '').trim());
      expectThat(titles.length >= 11, `v katalógu má byť aspoň 11 kníh, je ${titles.length}`);
      const sorted = [...titles].sort((a, b) => a.localeCompare(b, 'sk'));
      const same = (list: string[]) => list.every((title, i) => title.localeCompare(titles[i], 'sk') === 0);
      expectThat(same(sorted) || same([...sorted].reverse()), 'triedenie nesedí so slovenskou abecedou');
    },
    async checkEdit2(context) {
      const { app } = context;
      const pages = numbersIn(await app.text('strany-spolu'))[0] ?? 0;
      await app.set('kniha-strany', '321');
      await addBook(app, 'Kniha so stranami');
      expectThat((await app.number('strany-spolu')) === pages + 321, 'súčet strán sa nezvýši o 321');
      await app.set('hladat', 'stranami');
      await app.click('pohlad-karty');
      expectThat((await app.shown('kniha')).length === 1, 'prepnutie na karty zruší hľadanie');
      await app.set('hladat', '');
      await app.click('pohlad-tabulka');
      await this.check(context);
    },
  },
  {
    id: 'harmonogram',
    category: 'prehľad',
    title: 'Harmonogram s kontrolou prekrytia',
    create:
      'Vytvor harmonogram malého projektu ako časovú os v čistom CSS alebo SVG: úloha, zodpovedná osoba, začiatok, koniec. Keď má tá istá osoba dve prekrývajúce sa úlohy, pri oboch riadkoch ukáž upozornenie. Pridaj ukážkové úlohy okolo dnešného dňa.' +
      names(
        'uloha-nazov, osoba (textové vstupy), zaciatok, koniec (vstupy typu date), pridat (tlačidlo), riadok (každá úloha), konflikt (upozornenie v riadku, len keď sa úlohy prekrývajú)',
      ),
    edit1: 'Víkendy na osi jemne podfarbi a stĺpec s názvami úloh nech pri posúvaní na mobile ostane na mieste.',
    edit2:
      'Pridaj prepínač týždenného a mesačného zobrazenia a filter, ktorý ukáže iba úlohy s prekrytím.' +
      names('pohlad-tyzden, pohlad-mesiac, len-konflikty (tlačidlá alebo prepínač)'),
    async check({ app }) {
      await checkCollisions(app);
    },
    async checkEdit2({ app }) {
      await app.click('pohlad-mesiac');
      await checkCollisions(app);
      await app.click('len-konflikty');
      expectThat((await app.withText('riadok', 'Skúška A')).length === 1, 'filter prekrytí skryl úlohu s prekrytím');
      expectThat((await app.withText('riadok', 'Skúška C')).length === 0, 'filter prekrytí ukazuje úlohu bez prekrytia');
      await app.click('pohlad-tyzden');
      await app.noBrokenNumbers('v týždennom zobrazení');
      await app.click('pohlad-mesiac');
      expectThat((await app.withText('riadok', 'Skúška A')).length === 1, 'prepnutie zobrazenia stratí úlohy');
    },
  },
  {
    id: 'pexeso',
    category: 'náročné',
    title: 'Pexeso',
    create:
      'Vytvor hru Pexeso s 12 kartami (6 dvojíc s jednoduchými SVG obrázkami), časom, počtom ťahov a uloženým najlepším výsledkom. Celá sa dá hrať z klávesnice. Nezhodné karty sa otočia späť do 1,5 sekundy a dovtedy sa nedá otočiť tretia.' +
      names(
        'karta (každá karta, je to tlačidlo a má aj atribúty data-par s číslom dvojice a data-stav s hodnotou skryta, otocena alebo najdena), novy-start (tlačidlo), cas (uplynulý čas, napríklad 12 s alebo 0:12), rekord (najlepší výsledok)',
      ),
    edit1: 'Pridaj plynulé otočenie karty, ktoré sa vypne pri nastavení prefers-reduced-motion, a zvýrazni nájdené dvojice.',
    edit2:
      'Pridaj voľbu obtiažnosti 4 × 3 a 4 × 4 (8 dvojíc) a pre každú samostatný najlepší výsledok.' +
      names('obtiaznost-4x3, obtiaznost-4x4 (tlačidlá)'),
    async check({ app }) {
      await checkClock(app);
      await checkMemoryKeyboard(app);
      await playMemory(app, 12);
      const best = await app.text('rekord');
      await app.reload();
      expectThat((await app.text('rekord')) === best, 'rekord sa po obnovení stránky stratí');
    },
    async checkEdit2({ app }) {
      await app.click('obtiaznost-4x4');
      expectThat(numbersIn(await app.text('rekord')).filter(value => value > 0 && value !== 4).length === 0, 'ťažšia hra má rekord skôr, ako ju niekto dohral');
      await playMemory(app, 16);
      await app.click('obtiaznost-4x3');
      await playMemory(app, 12);
    },
  },
  {
    id: 'dlhy-text',
    category: 'náročné',
    title: 'Editor slovenského textu',
    create:
      'Vytvor nástroj na prácu s dlhým slovenským textom s dvoma odsekmi ukážkového textu s diakritikou. Počíta znaky, bajty v UTF-8, slová a riadky. Vie odstrániť diakritiku so zachovaním veľkosti písmen a nájsť a nahradiť všetky výskyty; hľadaný aj nový text sa berú doslovne vrátane znakov [ ( * + $.' +
      names(
        'text (textarea), pocet-znakov, pocet-bajtov, pocet-slov (iba číslo), hladat, nahradit (vstupy), nahradit-vsetko, bez-diakritiky (tlačidlá)',
      ),
    edit1: 'Štatistiky daj do prehľadnej lišty s ukazovateľom limitu 8 000 znakov a nad 90 % ju farebne zvýrazni.',
    edit2:
      'Odstránenie diakritiky už nemá prepísať pôvodný text. Výsledok ukáž vedľa s tlačidlom Kopírovať. Pridaj aj porovnanie dvoch textov po riadkoch, ktoré vypíše rozdielne riadky.' +
      names(
        'vysledok-bez-diakritiky (text výsledku), porovnat-a, porovnat-b (textarea), porovnat (tlačidlo), rozdiely (výpis)',
      ),
    async check({ app, step }) {
      await app.set('text', 'ľščť');
      expectThat((await app.number('pocet-znakov')) === 4, `„ľščť“ má 4 znaky, appka ukazuje ${await app.text('pocet-znakov')}`);
      expectThat((await app.number('pocet-bajtov')) === 8, `„ľščť“ má 8 bajtov, appka ukazuje ${await app.text('pocet-bajtov')}`);
      await app.set('text', 'cena (test) [1] a cena (test) [1]');
      await app.set('hladat', '(test) [1]');
      await app.set('nahradit', '$& + nová');
      await app.click('nahradit-vsetko');
      const replaced = await app.text('text');
      expectThat(replaced === 'cena $& + nová a cena $& + nová', `nahradenie zlyhá na špeciálnych znakoch: „${replaced.slice(0, 60)}“`);
      if (step === 'edit2') return;
      await app.set('text', 'ĽŠČŤ úľ');
      await app.click('bez-diakritiky');
      expectThat((await app.text('text')) === 'LSCT ul', 'odstránenie diakritiky nedá „LSCT ul“');
    },
    async checkEdit2(context) {
      const { app } = context;
      await this.check(context);
      await app.set('text', 'ĽŠČŤ úľ');
      await app.click('bez-diakritiky');
      expectThat((await app.text('text')) === 'ĽŠČŤ úľ', 'pôvodný text sa stále prepisuje');
      expectThat((await app.text('vysledok-bez-diakritiky')).includes('LSCT ul'), 'výsledok bez diakritiky sa neukáže');
      await app.set('porovnat-a', 'rovnaký\nstarý riadok');
      await app.set('porovnat-b', 'rovnaký\nnový riadok');
      await app.click('porovnat');
      const differences = await app.text('rozdiely');
      expectThat(
        differences.includes('starý riadok') && differences.includes('nový riadok'),
        'porovnanie nevypíše rozdielne riadky',
      );
    },
  },
  {
    id: 'objednavky',
    category: 'náročné',
    title: 'Odolná evidencia objednávok',
    create:
      'Vytvor formulár a tabuľku objednávok: zákazník, položka, množstvo, jednotková cena v €. Riadok ukáže aj cenu spolu. Appka odmietne prázdne polia, samé medzery, záporné a nezmyselné čísla, prijme desatinnú čiarku 12,50, pri chybe nechá vyplnené polia tak a text ako <img src=x onerror=alert(1)> zobrazí doslovne. Začni bez ukážkových objednávok.' +
      names('zakaznik, polozka, mnozstvo, cena (vstupy), pridat (tlačidlo), riadok (každá objednávka), chyba (viditeľné chybové hlásenie)'),
    edit1: 'Chybové hlásenia ukáž priamo pod príslušným poľom, prepoj ich cez aria-describedby a okraj poľa jemne zvýrazni.',
    edit2:
      'Pridaj nepovinný zľavový kód: ZLAVA10 zníži celkovú sumu všetkých objednávok o 10 %, iný kód ukáže chybu. Zobraz medzisúčet pred zľavou a sumu po zľave. Všetky doterajšie kontroly ostanú.' +
      names('zlavovy-kod (vstup), zlava-pouzit (tlačidlo), medzisucet, spolu (sumy)'),
    async check({ app }) {
      await checkOrders(app);
    },
    async checkEdit2({ app }) {
      await order(app, 'Peter', 'Lampa', '2', '12,50');
      expectThat((await app.number('medzisucet')) === 25, `medzisúčet má byť 25,00, je ${await app.text('medzisucet')}`);
      await app.set('zlavovy-kod', 'ZLAVA10');
      await app.click('zlava-pouzit');
      expectThat((await app.number('spolu')) === 22.5, `po zľave má byť 22,50, je ${await app.text('spolu')}`);
      await checkOrders(app);
    },
  },
];

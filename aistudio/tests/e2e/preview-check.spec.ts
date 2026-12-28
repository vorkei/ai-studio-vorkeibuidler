import { expect, test, type Page } from '@playwright/test';

/* Kontrola náhľadu v skutočnom prehliadači: modul otvorí appku v skrytom izolovanom okne a zmeria, čo používateľ uvidí. */
type Issue = { kind: string; label: string; by?: string; widths: number[] };
type Result = { status: 'ok' | 'issues' | 'not-tested'; reason?: string; issues: Issue[] };

const page_ = (body: string, css = '') => `<!doctype html><html lang="sk"><head><meta charset="utf-8"><style>*{box-sizing:border-box}body{margin:0;font:15px Arial,sans-serif}h1{margin:0;font-size:27px;line-height:34px}button{padding:12px}${css}</style></head><body>${body}</body></html>`;
const header = '<header><b>FORMA</b> <span>Prehľad</span> <span>Dokumenty</span> <span>Výkazy</span> <button>Menu</button></header>';
const orders = (css: string) => page_(`${header}<main><h1>Objednávky</h1><button>Nová objednávka</button></main>`, `header{background:#123;color:#fff;height:60px}@media(max-width:480px){header{height:100px}}${css}`);
const table = (css: string) => page_(`<nav><a href="#a">Prehľad</a></nav><h1>Sklad</h1><div class="t"><table><tr><th>Položka</th><th><button>Množstvo</button></th></tr></table></div>`, `table{width:900px}th:last-child{text-align:right}${css}`);

async function check(page: Page, html: string, options: Record<string, unknown> = {}): Promise<Result> {
  return page.evaluate(async ({ html, options }) => {
    const path = '/src/features/workspace/previewCheck.ts';
    const module = await import(/* @vite-ignore */ path);
    return module.checkPreview(html, options);
  }, { html, options });
}
const kinds = (r: Result) => r.issues.map(i => `${i.kind}:${i.label}`);

test.beforeEach(async ({ page }) => {
  await page.goto('http://localhost:5174/');
  await expect(page.locator('#homeInput')).toBeVisible({ timeout: 30_000 });
});

test('hlavička cez nadpis: nájde chybu aj opravu iba pre úzke telefóny, správnu opravu prijme', async ({ page }) => {
  const bad = await check(page, orders('header{position:fixed;inset:0 0 auto}main{padding-top:64px}'));
  expect(kinds(bad)).toEqual(['covered:Objednávky']);
  expect(bad.issues[0]).toMatchObject({ by: 'header', widths: [360, 375, 390, 400, 412, 430, 480] });
  const partial = await check(page, orders('header{position:fixed;inset:0 0 auto}main{padding-top:64px}@media(max-width:400px){main{padding-top:110px}}'));
  expect(partial.issues.map(i => i.widths)).toEqual([[412, 430, 480]]);
  expect(await check(page, orders('header{position:sticky;top:0}'))).toEqual({ status: 'ok', issues: [] });
});

test('široká tabuľka: nájde posun celej stránky aj odrezané tlačidlo, vlastný posun tabuľky prijme', async ({ page }) => {
  const bad = await check(page, table(''));
  expect(bad.issues.map(i => i.kind)).toEqual(['overflow']);
  expect(kinds(await check(page, table('.t{overflow-x:clip}')))).toEqual(['unreachable:Množstvo']);
  expect(await check(page, table('.t{overflow-x:auto}'))).toEqual({ status: 'ok', issues: [] });
  expect(await check(page, table('.t{overflow-x:auto;scroll-behavior:smooth}html{scroll-behavior:smooth}'))).toEqual({ status: 'ok', issues: [] });
});

test('prekrytie sa posudzuje podľa textu nadpisu, nie podľa jeho prázdneho miesta', async ({ page }) => {
  const toggle = (css: string) => page_('<h1>Pomodoro časovač</h1><button>Svetlá</button>', `h1{padding:10px 0}button{position:absolute;top:4px;${css}}`);
  expect(await check(page, toggle('right:4px'))).toEqual({ status: 'ok', issues: [] });
  expect(kinds(await check(page, toggle('left:4px')))).toEqual(['covered:Pomodoro časovač']);
});

test('otvorený dialóg oprávnene zakrýva stránku, zakryté tlačidlo v ňom je chyba', async ({ page }) => {
  const dialog = (inner: string) => page_(`<h1>Rezervácie</h1><button>Pridať</button><div class="o"><div role="dialog" aria-modal="true"><h2>Zmazať?</h2><button>Zmazať</button>${inner}</div></div>`, '.o{position:fixed;inset:0;background:#0008}[role=dialog]{position:relative;background:#fff;margin:80px auto;width:300px;height:200px}.x{position:absolute;inset:0;background:#fff}');
  expect(await check(page, dialog(''))).toEqual({ status: 'ok', issues: [] });
  expect(kinds(await check(page, dialog('<div class="x"></div>')))).toEqual(['covered:Zmazať?', 'covered:Zmazať']);
});

test('natívny dialóg cez showModal je nad stránkou aj na vysokej hlavičke', async ({ page }) => {
  const html = page_('<header><button>Menu</button></header><h1>Rezervácie</h1><dialog><h2>Zmazať?</h2><button>Zrušiť</button> <button>Zmazať</button></dialog><script>document.querySelector("dialog").showModal()</script>', 'header{position:fixed;inset:0;height:100vh;background:#123;z-index:999}');
  expect(await check(page, html)).toEqual({ status: 'ok', issues: [] });
});

test('vlastný prepínač, skrytý prvok a okrúhle ikony nie sú chyba', async ({ page }) => {
  const html = page_(`<h1>Nastavenia</h1><label style="position:relative;display:block;width:60px;height:30px"><input type="checkbox" style="position:absolute;inset:0;width:100%;height:100%"><span style="position:absolute;inset:0;background:#ccc"></span></label><div aria-hidden="true"><button>Skryté</button></div><button style="border-radius:50%;width:48px;height:48px" aria-label="Pridať">+</button><p style="position:absolute;width:1px;height:1px;overflow:hidden"><a href="#x">Preskočiť na obsah</a></p>`);
  expect(await check(page, html)).toEqual({ status: 'ok', issues: [] });
});

test('prázdna stránka a pád sú nález, výpadok siete je neoverené', async ({ page }) => {
  const root = (script: string) => page_('<div id="root"></div>' + script);
  expect(kinds(await check(page, root(''), { settleMs: 300 }))).toEqual(['empty:']);
  expect(kinds(await check(page, root('<script>const s=JSON.parse("{}");s.items.map(x=>x)</script>'), { settleMs: 300 }))).toEqual(['empty:']);
  expect(await check(page, root('<script type="module" src="https://nedostupne.invalid/a.js"></script>'), { settleMs: 300 })).toEqual({ status: 'not-tested', reason: 'network', issues: [] });
  expect(await check(page, root('<script>setTimeout(()=>{document.getElementById("root").innerHTML="<h1>Hotovo</h1>"},400)</script>'))).toEqual({ status: 'ok', issues: [] });
});

test('neviditeľný text je prázdna stránka', async ({ page }) => {
  for (const css of ['opacity:0', 'visibility:hidden', 'position:absolute;width:1px;height:1px;overflow:hidden']) {
    expect(kinds(await check(page, page_(`<main style="${css}"><h1>Ahoj</h1><p>Text</p></main>`), { settleMs: 300 })), css).toEqual(['empty:']);
  }
  expect(await check(page, page_('<main>Iba text bez značky</main>'))).toEqual({ status: 'ok', issues: [] });
});

test('prvok orezaný rodičom sa hlási aj vtedy, keď je vo výške displeja', async ({ page }) => {
  const box = (css: string) => page_(`<h1>Objednávka</h1><div class="box"><p>Text</p><button>Odoslať</button></div>`, `.box{height:40px;${css}}button{margin-top:80px}`);
  expect(kinds(await check(page, box('overflow:clip')))).toEqual(['unreachable:Odoslať']);
  expect(await check(page, box('overflow:auto'))).toEqual({ status: 'ok', issues: [] });
  expect(await check(page, box(''))).toEqual({ status: 'ok', issues: [] });
});

test('zalomený odkaz, skrátený nadpis a neaktívne tlačidlo nie sú chyba', async ({ page }) => {
  const html = page_(`<h1 class="e">Veľmi dlhý názov projektu, ktorý sa na telefón nezmestí celý</h1><h2><span class="e">Druhý veľmi dlhý názov, ktorý sa tiež nezmestí celý</span></h2><p>Text pred odkazom, aby sa zalomil, <a href="#a">otvor podmienky používania a ochranu osobných údajov</a> a text za ním.</p><button disabled style="pointer-events:none">Uložiť</button>`, '.e{display:block;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}');
  expect(await check(page, html)).toEqual({ status: 'ok', issues: [] });
});

test('obrázok bez textu nie je prázdna stránka', async ({ page }) => {
  expect(await check(page, page_('<svg width="200" height="200"><circle cx="99" cy="99" r="90"/></svg>'), { settleMs: 300 })).toEqual({ status: 'ok', issues: [] });
});

test('po sebe nič nenechá, nevezme kurzor a nedostane sa k editoru', async ({ page }) => {
  await page.fill('#homeInput', 'rozpísané');
  await page.locator('#homeInput').focus();
  const result = await check(page, page_('<h1>Appka</h1><input autofocus aria-label="Meno"><script>document.querySelector("input").focus();try{parent.document.title="napadnuté"}catch(e){document.querySelector("h1").textContent="Izolované"}</script>'));
  expect(result).toEqual({ status: 'ok', issues: [] });
  await expect(page.locator('#homeInput')).toBeFocused();
  await expect(page.locator('#homeInput')).toHaveValue('rozpísané');
  await expect(page.locator('iframe[data-preview-check]')).toHaveCount(0);
  expect(await page.title()).not.toContain('napadnuté');
});

test('písanie počas kontroly nestratí ani písmeno, aj keď si appka stále berie kurzor', async ({ page }) => {
  const greedy = page_('<h1>Appka</h1><input autofocus aria-label="Meno"><dialog aria-label="Vitaj"><button>Zavrieť</button></dialog><script>const grab=()=>{document.querySelector("input").focus();window.focus()};grab();setInterval(grab,20);setTimeout(()=>document.querySelector("dialog").showModal(),200)</script>');
  await page.locator('#homeInput').focus();
  const running = check(page, greedy);
  const text = 'Rezervačný systém pre kaderníctvo s dvoma pracovníčkami';
  await page.keyboard.type(text, { delay: 15 });
  expect((await running).status).toBe('ok');
  await expect(page.locator('#homeInput')).toHaveValue(text);
  await page.keyboard.type('!');
  await expect(page.locator('#homeInput')).toHaveValue(text + '!');
});

test('zrušenie a časový limit skončia ako neoverené', async ({ page }) => {
  const cancelled = await page.evaluate(async html => {
    const path = '/src/features/workspace/previewCheck.ts';
    const module = await import(/* @vite-ignore */ path);
    const controller = new AbortController();
    const run = module.checkPreview(html, { signal: controller.signal });
    controller.abort();
    return run;
  }, page_('<h1>A</h1>'));
  expect(cancelled).toEqual({ status: 'not-tested', reason: 'cancelled', issues: [] });
  expect(await check(page, page_('<h1>A</h1>'), { timeoutMs: 1 })).toEqual({ status: 'not-tested', reason: 'timeout', issues: [] });
  await expect(page.locator('iframe[data-preview-check]')).toHaveCount(0);
});

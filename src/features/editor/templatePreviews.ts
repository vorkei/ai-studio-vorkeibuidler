import type { AppKind } from '../../lib/templates';

/**
 * Small finished pages shown on the template cards. They are samples written by hand with invented
 * data and without scripts; the app itself is always made by AI.
 */
const page = (css: string, body: string) =>
  `<!doctype html><html lang="sk"><head><meta charset="utf-8"><style>*{box-sizing:border-box;margin:0}body{font:16px/1.5 system-ui,sans-serif;-webkit-font-smoothing:antialiased}ul{list-style:none;padding:0}${css}</style></head><body>${body}</body></html>`;

const STUDIO = page(
  `body{background:#f5f1ea;color:#1d1b18}header{display:flex;justify-content:space-between;padding:34px 64px;font-weight:600}header span+span{color:#7a7267;font-weight:500}
main{display:grid;grid-template-columns:1.15fr 1fr;gap:56px;padding:44px 64px 60px;align-items:center}h1{font:600 74px/1.02 Georgia,serif;letter-spacing:-.03em}main p{margin:26px 0 34px;font-size:20px;color:#5c564d;max-width:30em}
b.cta{display:inline-block;padding:16px 28px;border-radius:99px;background:#1d1b18;color:#f5f1ea}.art{height:420px;border-radius:28px;background:radial-gradient(circle at 72% 28%,#ffd9a0 0 17%,transparent 17.5%),linear-gradient(160deg,#d9693b,#8d2f3c 62%,#3a1c33)}
section{display:grid;grid-template-columns:repeat(3,1fr);gap:20px;padding:0 64px}article{background:#fff;border-radius:20px;padding:26px}article b{display:block;font-size:19px;margin-bottom:6px}article span{color:#7a7267}`,
  `<header><span>Štúdio Lipa</span><span>Služby &nbsp; Práce &nbsp; Kontakt</span></header><main><div><h1>Weby, ktoré majú charakter.</h1><p>Navrhujeme a staviame stránky pre malé značky, ktoré chcú pôsobiť veľkoryso.</p><b class="cta">Dohodnúť konzultáciu</b></div><div class="art"></div></main><section><article><b>Stratégia</b><span>Komu hovoríš a prečo má počúvať.</span></article><article><b>Dizajn</b><span>Rozhranie, ktoré sa ľahko používa.</span></article><article><b>Realizácia</b><span>Rýchly web pripravený na rast.</span></article></section>`,
);

const task = (label: string, color: string, text: string) =>
  `<li><i style="background:${color}">${label}</i>${text}</li>`;
const KANBAN = page(
  `body{background:#eef1f7;color:#18213a;padding:42px 48px}h1{font-size:34px;letter-spacing:-.02em}header{display:flex;justify-content:space-between;align-items:center;margin-bottom:30px}header b{background:#3654ff;color:#fff;padding:13px 22px;border-radius:12px}
main{display:grid;grid-template-columns:repeat(3,1fr);gap:22px}section{background:#e1e6f1;border-radius:20px;padding:20px}h2{font-size:17px;display:flex;justify-content:space-between;margin:0 6px 16px;color:#4b5673}li{background:#fff;border-radius:14px;padding:18px;margin-bottom:12px;font-size:18px;font-weight:500;box-shadow:0 1px 2px #18213a1a}i{display:table;font:600 13px/1 system-ui;color:#fff;padding:6px 10px;border-radius:99px;margin-bottom:12px}`,
  `<header><h1>Spustenie e-shopu</h1><b>+ Nová úloha</b></header><main><section><h2>Na spracovanie <span>3</span></h2><ul>${task('Obsah', '#b7601b', 'Texty kategórií')}${task('Dizajn', '#7a45d6', 'Ikony platieb')}${task('Právo', '#4b5673', 'Obchodné podmienky')}</ul></section><section><h2>Rozpracované <span>2</span></h2><ul>${task('Vývoj', '#1f7a55', 'Košík a pokladňa')}${task('Dizajn', '#7a45d6', 'Detail produktu')}</ul></section><section><h2>Hotovo <span>3</span></h2><ul>${task('Vývoj', '#1f7a55', 'Doména a hosting')}${task('Obsah', '#b7601b', 'Fotky produktov')}${task('Vývoj', '#1f7a55', 'Prihlásenie zákazníka')}</ul></section></main>`,
);

const deal = (name: string, step: string, value: string, width: number) =>
  `<tr><td>${name}</td><td><i>${step}</i></td><td><u><s style="width:${width}%"></s></u></td><td>${value}</td></tr>`;
const CRM = page(
  `body{background:#0e1512;color:#e9f2ec;display:grid;grid-template-columns:220px 1fr;min-height:100dvh}aside{background:#131d18;padding:36px 26px;color:#8ba395}aside b{display:block;color:#e9f2ec;font-size:22px;margin-bottom:34px}aside p{padding:11px 14px;border-radius:10px;margin:2px -4px}aside p:nth-of-type(1){background:#1f3027;color:#8df0b4}
main{padding:38px 44px}h1{font-size:32px;letter-spacing:-.02em;margin-bottom:26px}.k{display:grid;grid-template-columns:repeat(3,1fr);gap:18px;margin-bottom:28px}.k div{background:#16211b;border-radius:18px;padding:22px}.k span{color:#8ba395}.k b{display:block;font-size:36px;letter-spacing:-.03em}
table{width:100%;border-collapse:collapse;background:#16211b;border-radius:18px;overflow:hidden;font-size:17px}td{padding:17px 22px;border-bottom:1px solid #22312a}td:last-child{text-align:right;font-weight:600}i{font-style:normal;color:#8df0b4}u{display:block;width:150px;height:8px;border-radius:9px;background:#22312a;text-decoration:none}s{display:block;height:8px;border-radius:9px;background:#3ddc84}`,
  `<aside><b>Klienti</b><p>Prehľad</p><p>Kontakty</p><p>Ponuky</p><p>Úlohy</p></aside><main><h1>Obchod v máji</h1><div class="k"><div><span>Otvorené ponuky</span><b>14</b></div><div><span>Hodnota</span><b>38 200 €</b></div><div><span>Úspešnosť</span><b>31 %</b></div></div><table>${deal('Pekáreň Klas', 'Ponuka odoslaná', '4 800 €', 60)}${deal('Autoservis Hron', 'Rokovanie', '7 200 €', 75)}${deal('Kvetinárstvo Iris', 'Prvý kontakt', '1 900 €', 25)}${deal('Fitko Sever', 'Zmluva', '9 400 €', 92)}</table></main>`,
);

const BLOG = page(
  `body{background:#fbfbf9;color:#20231f;padding:46px 0}main{width:940px;margin:auto}header{display:flex;justify-content:space-between;align-items:baseline;border-bottom:2px solid #20231f;padding-bottom:18px;margin-bottom:34px}h1{font:700 40px/1 Georgia,serif}header span{color:#6c7269}
.top{display:grid;grid-template-columns:1fr 1.1fr;gap:36px;margin-bottom:36px}.top div{height:280px;border-radius:6px;background:linear-gradient(#f7c873 0 38%,#e58a57 38% 55%,#3e6b5c 55%)}h2{font:700 38px/1.12 Georgia,serif;letter-spacing:-.02em;margin:10px 0 14px}small{font-size:15px;color:#2f6b4f;font-weight:600}p{color:#555b52;font-size:18px}
ul{display:grid;grid-template-columns:repeat(3,1fr);gap:28px}li{border-top:1px solid #d5d8d0;padding-top:16px}li b{display:block;font:700 21px/1.3 Georgia,serif;margin-top:6px}`,
  `<main><header><h1>Zápisky z ciest</h1><span>Hory &nbsp; Mestá &nbsp; Recepty</span></header><div class="top"><div></div><article><small>Hory</small><h2>Tri dni na hrebeni bez signálu</h2><p>Čo si zbaliť, kde prespať a prečo sa oplatí vyraziť ešte pred svitaním.</p></article></div><ul><li><small>Mestá</small><b>Víkend v Košiciach pešo</b></li><li><small>Recepty</small><b>Kaša, ktorá zahreje aj v stane</b></li><li><small>Hory</small><b>Ako čítať počasie z oblakov</b></li></ul></main>`,
);

export const TEMPLATE_PREVIEWS: Record<AppKind, string> = {
  saas: STUDIO,
  kanban: KANBAN,
  dashboard: CRM,
  settings: BLOG,
};

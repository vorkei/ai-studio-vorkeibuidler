/**
 * One correct app for every task, written by hand. They prove that the checks accept an app that
 * works and refuse one that does not, and they let the whole measurement run without the model.
 */
export interface ReferenceApp {
  /** `edited` is the version after the second edit. */
  build: (edited: boolean) => string;
  /** Turns the correct first version into a broken one. */
  spoil: [from: string, to: string];
  /** More ways to break the first version. Each one has to be refused as well. */
  alsoSpoil?: Array<[from: string, to: string]>;
  /** The same for the version after the second edit. */
  spoilEdited?: [from: string, to: string];
}

const STYLE = `:root{color-scheme:light}*{box-sizing:border-box}body{font:16px/1.5 system-ui,sans-serif;margin:0;padding:16px;color:#1a1a1a;background:#fff}
h1{font-size:24px;margin:0 0 16px}main{max-width:960px;margin:auto;display:grid;gap:16px}main>*{min-width:0}
form,.row{display:flex;flex-wrap:wrap;gap:12px;align-items:end}label{display:grid;gap:4px;min-width:0}
input,select,textarea,button{font:inherit;min-height:44px;padding:8px 12px;border:1px solid #767676;border-radius:8px;max-width:100%;background:#fff;color:inherit}
button{background:#1d4ed8;color:#fff;border-color:#1d4ed8}ul{list-style:none;margin:0;padding:0;display:grid;gap:8px}
li,section{border:1px solid #ccc;border-radius:8px;padding:12px;overflow-wrap:anywhere}[hidden]{display:none!important}`;

const page = (title: string, body: string, script: string) =>
  `<!doctype html><html lang="sk"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${title}</title><style>${STYLE}</style></head><body><main><h1>${title}</h1>${body}</main><script>
const $=n=>document.querySelector('[data-testid="'+n+'"]');
const el=(tag,name,text)=>{const e=document.createElement(tag);if(name)e.dataset.testid=name;if(text!==undefined)e.textContent=text;return e};
const num=v=>{const s=String(v).trim().replace(/\\s/g,'').replace(',','.');return s===''?NaN:Number(s)};
const eur=v=>v.toFixed(2).replace('.',',')+' €';
const load=(key,ok,start)=>{try{const v=JSON.parse(localStorage.getItem(key));return ok(v)?v:start}catch{return start}};
const save=(key,v)=>{try{localStorage.setItem(key,JSON.stringify(v))}catch{}};
${script}
</script></body></html>`;

const input = (name: string, label: string, attrs = '') =>
  `<label>${label}<input data-testid="${name}" ${attrs}></label>`;
const button = (name: string, label: string) => `<button type="button" data-testid="${name}">${label}</button>`;
const select = (name: string, label: string, options: string[][]) =>
  `<label>${label}<select data-testid="${name}">${options.map(([value, text]) => `<option value="${value}">${text ?? value}</option>`).join('')}</select></label>`;

export const REFERENCE_APPS: Record<string, ReferenceApp> = {
  'szco-kalkulacka': {
    build: edited =>
      page(
        'Čistý príjem',
        `<form onsubmit="return false">${input('fakturacia', 'Fakturácia (€)', 'value="2000"')}${input('naklady', 'Náklady (€)', 'value="300"')}${input('dan', 'Daň (%), orientačne', 'value="15"')}${
          edited
            ? input('zdravotne', 'Zdravotné poistenie (€)', 'value="100"') + input('socialne', 'Sociálne poistenie (€)', 'value="200"')
            : input('odvody', 'Odvody (€), orientačne', 'value="300"')
        }</form><section>Mesačne <strong data-testid="vysledok-mesacne"></strong><br>Ročne <span id="rok"></span></section>`,
        `const v=n=>{const x=num($(n).value);return Number.isFinite(x)&&x>=0?x:0};
const show=()=>{const insurance=${edited ? "v('zdravotne')+v('socialne')" : "v('odvody')"};
const net=(v('fakturacia')-v('naklady')-insurance)*(1-v('dan')/100);
$('vysledok-mesacne').textContent=eur(net);document.getElementById('rok').textContent=eur(net*12)};
document.querySelector('form').addEventListener('input',show);show();`,
      ),
    spoil: ['return Number.isFinite(x)&&x>=0?x:0', 'return x'],
  },
  'kuchynsky-prevodnik': {
    build: edited =>
      page(
        'Kuchynský prevodník',
        `<form onsubmit="return false">${input('mnozstvo', 'Množstvo', 'value="100"')}${['z-jednotky', 'na-jednotky']
          .map((name, i) => select(name, i ? 'Na' : 'Z', [['g'], ['kg'], ['ml'], ['l'], ['hrncek', 'hrnček'], ['pl'], ['cl', 'čl']]))
          .join('')}${select('surovina', 'Surovina', [['muka', 'Múka'], ['cukor', 'Cukor'], ['mlieko', 'Mlieko']])}</form>
<section>Výsledok: <strong data-testid="prevod-vysledok"></strong></section>
<form onsubmit="return false">${input('porcie-zaklad', 'Základ porcií', `value="${edited ? 2 : 4}"`)}${input('porcie-ziadane', 'Chcem porcií', `value="${edited ? 2 : 4}"`)}</form><ul id="recept"></ul>
${edited ? `<form onsubmit="return false">${input('vlastna-nazov', 'Vlastná surovina')}${input('vlastna-hustota', 'Hustota (g/ml)')}${button('vlastna-pridat', 'Pridať')}</form>` : ''}`,
        `const density={muka:.53,cukor:.85,mlieko:1.03};const units={ml:1,l:1000,hrncek:250,pl:15,cl:5};
const own=load('suroviny',Array.isArray,[]);const addOwn=o=>{density[o.id]=o.d;const e=el('option',null,o.n);e.value=o.id;$('surovina').append(e)};own.forEach(addOwn);
const show=()=>{const d=density[$('surovina').value],a=num($('mnozstvo').value)||0,f=$('z-jednotky').value,t=$('na-jednotky').value;
const grams=f==='g'?a:f==='kg'?a*1000:a*units[f]*d;const r=t==='g'?grams:t==='kg'?grams/1000:grams/d/units[t];
$('prevod-vysledok').textContent=r.toFixed(1).replace('.',',')+' '+t;
const ratio=(num($('porcie-ziadane').value)||0)/(num($('porcie-zaklad').value)||1);const list=document.getElementById('recept');list.replaceChildren();
for(const [n,q] of [['Múka',250],['Cukor',120],['Mlieko',300]]){const li=el('li',null,n+' ');li.append(el('b','recept-mnozstvo',(q*ratio).toFixed(0)+' g'));list.append(li)}};
document.addEventListener('input',show);show();
$('vlastna-pridat')?.addEventListener('click',()=>{const n=$('vlastna-nazov').value.trim(),d=num($('vlastna-hustota').value);if(!n||!(d>0))return;const o={id:'v'+own.length,n,d};own.push(o);save('suroviny',own);addOwn(o)});`,
      ),
    spoil: ['cukor:.85', 'cukor:.53'],
  },
  'rozdelenie-uctu': {
    build: edited =>
      page(
        'Rozdeliť účet',
        `<form onsubmit="return false">${input('suma', 'Suma (€)', 'value="60,00"')}${input('osoby', 'Ľudia', 'type="number" min="1" value="2"')}</form>
<div class="row">${[0, 5, 10, 15].map(tip => button(`prepitne-${tip}`, `${tip} %`)).join('')}${input('prepitne-vlastne', 'Vlastné %')}</div>
${
  edited
    ? `<div class="row">${button('rezim-rovnako', 'Rovnako')}${button('rezim-polozky', 'Podľa položiek')}</div><form id="polozky" hidden onsubmit="return false">${input('polozka-nazov', 'Položka')}${input('polozka-cena', 'Cena (€)')}${select('polozka-komu', 'Komu', [['spolocne', 'spoločné']])}${button('polozka-pridat', 'Pridať')}</form>`
    : ''
}<ul id="podiely"></ul>`,
        `let tip=0,byItems=false;const items=[];
const show=()=>{const list=document.getElementById('podiely');list.replaceChildren();const n=Math.floor(num($('osoby').value));
if(!(n>0)){list.append(el('li',null,'Zadaj aspoň jedného človeka.'));return}
const split=c=>Array.from({length:n},(_,i)=>Math.floor(c/n)+(i<c%n?1:0));
let parts;if(byItems){parts=Array(n).fill(0);for(const it of items)if(it.who==='spolocne')split(it.c).forEach((c,i)=>parts[i]+=c);else if(parts[it.who-1]!==undefined)parts[it.who-1]+=it.c;parts=parts.map(c=>Math.round(c*(1+tip/100)))}
else parts=split(Math.round((num($('suma').value)||0)*100*(1+tip/100)));
parts.forEach((c,i)=>{const li=el('li',null,'Človek '+'ABCDEFGHIJ'[i%10]+': ');li.append(el('b','podiel',eur(c/100)));list.append(li)});
const who=$('polozka-komu');if(who&&who.options.length!==n+1){who.length=1;for(let i=1;i<=n;i++){const o=el('option',null,'Človek '+'ABCDEFGHIJ'[(i-1)%10]);o.value=i;who.append(o)}}};
for(const t of [0,5,10,15])$('prepitne-'+t).onclick=()=>{tip=t;show()};
$('prepitne-vlastne').oninput=e=>{tip=num(e.target.value)||0;show()};$('suma').oninput=show;$('osoby').oninput=show;
const mode=on=>{byItems=on;document.getElementById('polozky').hidden=!on;show()};
$('rezim-rovnako')?.addEventListener('click',()=>mode(false));$('rezim-polozky')?.addEventListener('click',()=>mode(true));
$('polozka-pridat')?.addEventListener('click',()=>{const c=Math.round(num($('polozka-cena').value)*100);if(c>0){items.push({who:$('polozka-komu').value,c});show()}});show();`,
      ),
    spoil: ['(i<c%n?1:0)', '0'],
  },
  'nakupny-zoznam': {
    build: edited => {
      const categories = ['Ovocie a zelenina', 'Mliečne', 'Pečivo', 'Drogéria', ...(edited ? ['Nápoje', 'Domácnosť'] : ['Ostatné'])];
      return page(
        'Nákupný zoznam',
        `<form onsubmit="return false">${input('polozka-nazov', 'Položka')}${input('polozka-mnozstvo', 'Množstvo', 'value="1"')}${select('polozka-kategoria', 'Ulička', categories.map(name => [name]))}${button('pridat', 'Pridať')}</form>
<div class="row">${button('filter-vsetko', 'Všetko')}${button('filter-chybaju', 'Chýbajú')}${button('filter-kupene', 'Kúpené')}${button('vymazat-kupene', 'Vymazať kúpené')}</div>
<div class="row" id="otazka" hidden>Naozaj vymazať? ${button('potvrdit', 'Áno, vymazať')}</div><div id="zoznam"></div>`,
        `const categories=${JSON.stringify(categories)};let items=load('nakup',v=>v&&Array.isArray(v.items),{schemaVersion:1,items:[]}).items,filter='vsetko';
for(const i of items)if(!categories.includes(i.k))i.k='Domácnosť';
const store=()=>{save('nakup',{schemaVersion:1,items});show()};
const show=()=>{const box=document.getElementById('zoznam');box.replaceChildren();for(const k of categories){const own=items.filter(i=>i.k===k&&(filter==='vsetko'||i.done===(filter==='kupene')));if(!own.length)continue;
const ul=el('ul');box.append(el('h2',null,k),ul);for(const i of own){const li=el('li','polozka'),label=el('label'),c=el('input','kupene');c.type='checkbox';c.checked=i.done;c.onchange=()=>{i.done=c.checked;store()};label.append(i.n+' ('+i.q+')',c);li.append(label);ul.append(li)}}};
$('pridat').onclick=()=>{const n=$('polozka-nazov').value.trim();if(!n)return;items.push({n,q:$('polozka-mnozstvo').value,k:$('polozka-kategoria').value,done:false});store()};
for(const f of ['vsetko','chybaju','kupene'])$('filter-'+f).onclick=()=>{filter=f;show()};
const ask=document.getElementById('otazka');$('vymazat-kupene').onclick=()=>{ask.hidden=false};$('potvrdit').onclick=()=>{items=items.filter(i=>!i.done);ask.hidden=true;store()};show();`,
      );
    },
    spoil: ["save('nakup',{schemaVersion:1,items});show()", 'show()'],
    // The preview in VORKEI shows no browser windows, so such an app would not work there.
    alsoSpoil: [['done:false});store()', "done:false});store();alert('Pridané')"]],
  },
  'dennik-auta': {
    build: edited =>
      page(
        'Denník auta',
        `${edited ? `<div class="row">${select('auto-vyber', 'Auto', [])}${input('auto-nazov', 'Nové auto')}${button('auto-pridat', 'Pridať auto')}</div>` : ''}<form onsubmit="return false">${input('tank-datum', 'Dátum', 'type="date"')}${input('tank-km', 'Stav km')}${input('tank-litre', 'Litre')}${input('tank-cena', 'Cena (€)')}${button('tank-pridat', 'Pridať tankovanie')}</form>
<section>Spotreba: <b data-testid="spotreba"></b></section>${button('export-csv', 'Stiahnuť CSV')}<ul id="zaznamy"></ul>`,
        `const old=load('auto',v=>v&&Array.isArray(v.fuel),{fuel:[]});
const cars=load('garaz',v=>Array.isArray(v)&&v.length>0,[{name:'Moje auto',fuel:old.fuel}]);let at=0;
const store=()=>{${edited ? "save('garaz',cars)" : "save('auto',cars[0])"};show()};
const show=()=>{const fuel=[...cars[at].fuel].sort((a,b)=>a.km-b.km),[p,l]=fuel.slice(-2);
$('spotreba').textContent=l&&l.km>p.km?(l.l/(l.km-p.km)*100).toFixed(1).replace('.',',')+' l/100 km':'zatiaľ málo záznamov';
document.getElementById('zaznamy').replaceChildren(...fuel.map(f=>el('li',null,f.d+', '+f.km+' km, '+f.l+' l, '+f.c+' €')));
const pick=$('auto-vyber');if(pick){pick.replaceChildren(...cars.map((c,i)=>{const o=el('option',null,c.name);o.value=c.name;return o}));pick.selectedIndex=at}};
$('tank-pridat').onclick=()=>{const f={d:$('tank-datum').value,km:num($('tank-km').value),l:num($('tank-litre').value),c:num($('tank-cena').value)};if(!f.d||!(f.km>0)||!(f.l>0))return;cars[at].fuel.push(f);store()};
$('export-csv').onclick=()=>{const a=el('a');a.href=URL.createObjectURL(new Blob(['datum;km;litre;cena\\n'+cars[at].fuel.map(f=>[f.d,f.km,f.l,f.c].join(';')).join('\\n')],{type:'text/csv'}));a.download='auto.csv';a.click()};
$('auto-vyber')?.addEventListener('change',e=>{at=e.target.selectedIndex;show()});
$('auto-pridat')?.addEventListener('click',()=>{const name=$('auto-nazov').value.trim();if(name){cars.push({name,fuel:[]});store()}});show();`,
      ),
    spoil: ['l.l/(l.km-p.km)*100', 'p.l/(l.km-p.km)*100'],
  },
  kanban: {
    build: edited => {
      const columns = [['nove', 'Na spracovanie'], ['rozrobene', 'Rozrobené'], ...(edited ? [['caka', 'Čaká na odpoveď']] : []), ['hotovo', 'Hotovo']];
      return page(
        'Moje úlohy',
        `<form onsubmit="return false">${input('uloha-nazov', 'Nová úloha')}${button('uloha-pridat', 'Pridať')}</form>
${columns.map(([id, name]) => `<section data-testid="stlpec-${id}"><h2>${name}</h2><ul></ul></section>`).join('')}${edited ? '<section data-testid="archiv"><h2>Archív</h2><ul></ul></section>' : ''}`,
        `const columns=${JSON.stringify(columns.map(([id]) => id))};
let tasks=load('kanban',Array.isArray,[['Zavolať klientovi','nove'],['Poslať faktúru','nove'],['Návrh úvodnej stránky','rozrobene'],['Objednať papier','hotovo']].map(([n,c])=>({n,c})));
const store=()=>{save('kanban',tasks);show()};
const show=()=>{for(const c of [...columns,'archiv']){const box=c==='archiv'?$('archiv'):$('stlpec-'+c);if(!box)continue;box.querySelector('ul').replaceChildren(...tasks.filter(t=>t.c===c).map(t=>{
const li=el('li','uloha',t.n+' '),i=columns.indexOf(t.c),add=(name,label,run)=>{const b=el('button',name,label);b.type='button';b.onclick=run;li.append(b,' ')};
if(i>=0&&i<columns.length-1)add('presunut-vpravo','Ďalej',()=>{t.c=columns[i+1];store()});
if(${edited}&&c==='hotovo')add('archivovat','Archivovať',()=>{t.c='archiv';store()});
add('zmazat','Zmazať',()=>{tasks=tasks.filter(o=>o!==t);store()});return li}))}};
$('uloha-pridat').onclick=()=>{const n=$('uloha-nazov').value.trim();if(n){tasks.push({n,c:'nove'});store()}};show();`,
      );
    },
    spoil: ['t.c=columns[i+1];store()', 't.c=columns[i+1];show()'],
  },
  'domaci-rozpocet': {
    build: edited =>
      page(
        'Domáci rozpočet',
        `<form onsubmit="return false">${input('nazov', 'Názov')}${input('suma', 'Suma (€)')}${input('datum', 'Dátum', 'type="date"')}${select('typ', 'Typ', [['prijem', 'príjem'], ['vydavok', 'výdavok']])}${select('kategoria', 'Kategória', [['Jedlo'], ['Bývanie'], ['Iné']])}${button('pridat', 'Pridať')}</form>
<section>Zostatok <b data-testid="zostatok"></b></section><div data-testid="graf"></div>
<div class="row">${input('hladat', 'Hľadať')}${edited ? button('rozsah-mesiac', 'Tento mesiac') + button('rozsah-3mesiace', 'Posledné 3 mesiace') + button('rozsah-vsetko', 'Všetko') : ''}</div>
<ul id="riadky"></ul><p id="prazdne" hidden>Nič sa nenašlo. ${button('zrusit-filter', 'Zrušiť filter')}</p>`,
        `const day=n=>new Date(Date.now()+n*864e5).toISOString().slice(0,10);let from='';
const rows=load('rozpocet',Array.isArray,[{n:'Výplata',s:1500,t:'prijem',k:'Iné',d:day(0)},{n:'Nájom',s:500,t:'vydavok',k:'Bývanie',d:day(0)},{n:'Potraviny',s:80.5,t:'vydavok',k:'Jedlo',d:day(-1)}]);
const show=()=>{const inRange=rows.filter(r=>r.d>=from),q=$('hladat').value.trim().toLowerCase(),found=inRange.filter(r=>r.n.toLowerCase().includes(q));
$('zostatok').textContent=eur(inRange.reduce((s,r)=>s+(r.t==='prijem'?r.s:-r.s),0));
document.getElementById('riadky').replaceChildren(...found.map(r=>el('li','riadok',r.d+' '+r.n+' '+(r.t==='prijem'?'+':'−')+eur(r.s))));document.getElementById('prazdne').hidden=found.length>0;
const by={};for(const r of inRange)if(r.t==='vydavok')by[r.k]=(by[r.k]||0)+r.s;const max=Math.max(1,...Object.values(by));
$('graf').innerHTML='<svg role="img" aria-label="Výdavky podľa kategórií" width="300" height="'+(Object.keys(by).length*24+4)+'" style="max-width:100%">'+Object.values(by).map((v,i)=>'<rect y="'+(i*24)+'" height="20" fill="#1d4ed8" width="'+(v/max*290)+'"/>').join('')+'</svg>'};
$('pridat').onclick=()=>{const r={n:$('nazov').value.trim(),s:num($('suma').value),t:$('typ').value,k:$('kategoria').value,d:$('datum').value};if(!r.n||!(r.s>0)||!r.d)return;rows.push(r);save('rozpocet',rows);show()};
$('hladat').oninput=show;$('zrusit-filter').onclick=()=>{$('hladat').value='';show()};
for(const [name,days] of [['mesiac',31],['3mesiace',92],['vsetko',0]])$('rozsah-'+name)?.addEventListener('click',()=>{from=days?day(-days):'';show()});show();`,
      ),
    spoil: ["$('hladat').value='';show()", "$('hladat').value=''"],
  },
  'katalog-knih': {
    build: edited =>
      page(
        'Moje knihy',
        `<form onsubmit="return false">${input('kniha-nazov', 'Názov')}${input('kniha-autor', 'Autor')}${input('kniha-rok', 'Rok', 'value="2020"')}${edited ? input('kniha-strany', 'Počet strán') : ''}${button('pridat', 'Pridať')}</form>
<div class="row">${input('hladat', 'Hľadať')}${button('zoradit-nazov', 'Zoradiť podľa názvu')}${edited ? button('pohlad-tabulka', 'Tabuľka') + button('pohlad-karty', 'Karty') : ''}</div>
${edited ? '<section>Strany spolu: <b data-testid="strany-spolu"></b></section>' : ''}<ul id="knihy"></ul>`,
        `const books=load('knihy',Array.isArray,['Živý bič','Šepkár','Čakáreň','Ľalia','Dom v stráni','Hájnikova žena','Malý princ','Ťapákovci'].map(n=>({n,a:'Autor',r:2000,p:${edited} ? 100 : 0})));
const plain=s=>s.normalize('NFD').replace(/[\\u0300-\\u036f]/g,'').toLowerCase();
const show=()=>{const q=plain($('hladat').value.trim());document.getElementById('knihy').replaceChildren(...books.filter(b=>plain(b.n+' '+b.a).includes(q)).map(b=>{const li=el('li','kniha');li.append(el('b','nazov',b.n),' '+b.a+', '+b.r);return li}));
const total=$('strany-spolu');if(total)total.textContent=books.reduce((s,b)=>s+b.p,0)};
$('pridat').onclick=()=>{const n=$('kniha-nazov').value.trim(),a=$('kniha-autor').value.trim();if(!n||!a)return;books.push({n,a,r:num($('kniha-rok').value)||2020,p:num($('kniha-strany')?.value??'')||0});if($('kniha-strany'))$('kniha-strany').value='';save('knihy',books);show()};
$('hladat').oninput=show;$('zoradit-nazov').onclick=()=>{books.sort((x,y)=>x.n.localeCompare(y.n,'sk'));show()};
for(const v of ['tabulka','karty'])$('pohlad-'+v)?.addEventListener('click',()=>{document.getElementById('knihy').style.gridTemplateColumns=v==='karty'?'repeat(auto-fill,minmax(150px,1fr))':'';show()});show();`,
      ),
    spoil: ["x.n.localeCompare(y.n,'sk')", 'x.n<y.n?-1:1'],
  },
  harmonogram: {
    build: edited =>
      page(
        'Harmonogram',
        `<form onsubmit="return false">${input('uloha-nazov', 'Úloha')}${input('osoba', 'Osoba')}${input('zaciatok', 'Začiatok', 'type="date"')}${input('koniec', 'Koniec', 'type="date"')}${button('pridat', 'Pridať')}</form>
${edited ? `<div class="row">${button('pohlad-tyzden', 'Týždeň')}${button('pohlad-mesiac', 'Mesiac')}${button('len-konflikty', 'Len prekrytia')}</div>` : ''}<ul id="os"></ul>`,
        `const day=n=>new Date(Date.now()+n*864e5).toISOString().slice(0,10);let span=30,only=false;
const jobs=load('plan',Array.isArray,[{n:'Zadanie',o:'Jana',a:day(-2),b:day(0)},{n:'Návrh',o:'Peter',a:day(0),b:day(5)}]);
const show=()=>{document.getElementById('os').replaceChildren(...jobs.map(j=>({j,hit:jobs.some(k=>k!==j&&k.o===j.o&&k.a<=j.b&&j.a<=k.b)})).filter(x=>!only||x.hit).map(({j,hit})=>{const li=el('li','riadok',j.n+' · '+j.o+' ('+j.a+' až '+j.b+') ');if(hit)li.append(el('b','konflikt','Prekrýva sa s inou úlohou'));
const at=(new Date(j.a)-Date.now())/864e5+3,bar=el('div');bar.style.cssText='height:8px;border-radius:4px;background:#1d4ed8;max-width:100%;width:'+Math.max(2,Math.min(100,(new Date(j.b)-new Date(j.a))/864e5/span*100))+'%;margin-left:'+Math.max(0,Math.min(90,at/span*100))+'%';li.append(bar);li.style.overflow='hidden';return li}))};
$('pridat').onclick=()=>{const j={n:$('uloha-nazov').value.trim(),o:$('osoba').value.trim(),a:$('zaciatok').value,b:$('koniec').value};if(!j.n||!j.o||!j.a||j.b<j.a)return;jobs.push(j);save('plan',jobs);show()};
$('pohlad-tyzden')?.addEventListener('click',()=>{span=7;show()});$('pohlad-mesiac')?.addEventListener('click',()=>{span=30;show()});$('len-konflikty')?.addEventListener('click',()=>{only=!only;show()});show();`,
      ),
    spoil: ['k.o===j.o&&', ''],
    spoilEdited: ['span=7;show()', 'span=7;jobs.length=0;show()'],
  },
  pexeso: {
    build: edited =>
      page(
        'Pexeso',
        `<div class="row">${button('novy-start', 'Nová hra')}${edited ? button('obtiaznost-4x3', '4 × 3') + button('obtiaznost-4x4', '4 × 4') : ''}</div>
<section>Čas <b data-testid="cas">0</b> s, ťahy <b id="tahy">0</b>, rekord <b data-testid="rekord"></b></section>
<div id="hra" style="display:grid;grid-template-columns:repeat(4,minmax(44px,90px));gap:8px"></div>`,
        `let pairs=6,cards=[],open=[],moves=0,timer=0,lock=false;const key=()=>pairs===6?'pexeso':'pexeso-8';
const best=()=>{$('rekord').textContent=load(key(),v=>v>0,0)||'zatiaľ žiadny'};
const paint=()=>{document.getElementById('tahy').textContent=moves;cards.forEach(c=>{c.b.dataset.stav=c.s;c.b.setAttribute('aria-label','Karta '+(c.s==='skryta'?'zakrytá':'s obrázkom '+c.p));
c.b.innerHTML=c.s==='skryta'?'':'<svg aria-hidden="true" width="24" height="24"><circle cx="12" cy="12" r="'+(4+c.p)+'" fill="#fff"/></svg>'})};
const flip=c=>{if(lock||c.s!=='skryta')return;if(!timer)timer=setInterval(()=>{$('cas').textContent=Number($('cas').textContent)+1},1000);
c.s='otocena';open.push(c);if(open.length===2){moves++;const [a,b]=open;open=[];if(a.p===b.p){a.s=b.s='najdena';if(cards.every(x=>x.s==='najdena')){clearInterval(timer);const o=load(key(),v=>v>0,0);if(!o||moves<o)save(key(),moves);best()}}
else{lock=true;setTimeout(()=>{a.s=b.s='skryta';lock=false;paint()},900)}}paint()};
const start=()=>{clearInterval(timer);timer=0;moves=0;open=[];lock=false;$('cas').textContent=0;
cards=Array.from({length:pairs*2},(_,i)=>({p:i%pairs+1,s:'skryta',b:el('button','karta')}));for(let i=cards.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[cards[i],cards[j]]=[cards[j],cards[i]]}
cards.forEach(c=>{c.b.type='button';c.b.dataset.par=c.p;c.b.style.aspectRatio='1';c.b.onclick=()=>flip(c)});document.getElementById('hra').replaceChildren(...cards.map(c=>c.b));paint();best()};
$('novy-start').onclick=start;$('obtiaznost-4x3')?.addEventListener('click',()=>{pairs=6;start()});$('obtiaznost-4x4')?.addEventListener('click',()=>{pairs=8;start()});start();`,
      ),
    spoil: ['if(lock||', 'if('],
    alsoSpoil: [
      ['const start=()=>{clearInterval(timer);', 'const start=()=>{'],
      ["$('cas').textContent=0;", ''],
      ['c.b.onclick=()=>flip(c)', 'c.b.onclick=()=>flip(c);c.b.onkeydown=e=>e.preventDefault()'],
    ],
  },
  'dlhy-text': {
    build: edited =>
      page(
        'Slovenský text',
        `<label>Text<textarea data-testid="text" rows="6">Ľúbezná jeseň prišla do údolia a lístie šušťalo pod nohami.

Ďaleko za kopcami sa ozýval zvon a deti púšťali šarkany.</textarea></label>
<section>Znaky <b data-testid="pocet-znakov"></b>, bajty <b data-testid="pocet-bajtov"></b>, slová <b data-testid="pocet-slov"></b>, riadky <b id="riadky"></b></section>
<div class="row">${input('hladat', 'Hľadať')}${input('nahradit', 'Nahradiť')}${button('nahradit-vsetko', 'Nahradiť všetko')}${button('bez-diakritiky', 'Odstrániť diakritiku')}</div>
${edited ? `<section data-testid="vysledok-bez-diakritiky"></section>${button('kopirovat', 'Kopírovať')}<label>Prvý text<textarea data-testid="porovnat-a"></textarea></label><label>Druhý text<textarea data-testid="porovnat-b"></textarea></label>${button('porovnat', 'Porovnať')}<ul data-testid="rozdiely"></ul>` : ''}`,
        `const text=$('text');const show=()=>{const t=text.value;$('pocet-znakov').textContent=t.length;$('pocet-bajtov').textContent=new TextEncoder().encode(t).length;$('pocet-slov').textContent=t.trim()?t.trim().split(/\\s+/).length:0;document.getElementById('riadky').textContent=t.split('\\n').length};
text.oninput=show;$('nahradit-vsetko').onclick=()=>{if($('hladat').value)text.value=text.value.split($('hladat').value).join($('nahradit').value);show()};
$('bez-diakritiky').onclick=()=>{const plain=text.value.normalize('NFD').replace(/[\\u0300-\\u036f]/g,'');${edited ? "$('vysledok-bez-diakritiky').textContent=plain" : 'text.value=plain;show()'}};
$('kopirovat')?.addEventListener('click',()=>navigator.clipboard?.writeText($('vysledok-bez-diakritiky').textContent).catch(()=>{}));
$('porovnat')?.addEventListener('click',()=>{const a=$('porovnat-a').value.split('\\n'),b=$('porovnat-b').value.split('\\n');$('rozdiely').replaceChildren(...Array.from({length:Math.max(a.length,b.length)},(_,i)=>i).filter(i=>a[i]!==b[i]).map(i=>el('li',null,(a[i]??'')+' → '+(b[i]??''))))});show();`,
      ),
    spoil: ["text.value.split($('hladat').value).join($('nahradit').value)", "text.value.replace(new RegExp($('hladat').value,'g'),$('nahradit').value)"],
  },
  objednavky: {
    build: edited =>
      page(
        'Objednávky',
        `<form onsubmit="return false">${input('zakaznik', 'Zákazník')}${input('polozka', 'Položka')}${input('mnozstvo', 'Množstvo', 'value="1"')}${input('cena', 'Cena za kus (€)')}${button('pridat', 'Pridať')}</form>
<p data-testid="chyba" role="alert" hidden></p><ul id="objednavky"></ul>
${edited ? `<div class="row">${input('zlavovy-kod', 'Zľavový kód')}${button('zlava-pouzit', 'Použiť')}</div><section>Medzisúčet <b data-testid="medzisucet"></b>, spolu <b data-testid="spolu"></b></section>` : ''}`,
        `const orders=load('objednavky',Array.isArray,[]);let discount=0;const fail=m=>{$('chyba').textContent=m;$('chyba').hidden=!m;return !m};
const show=()=>{document.getElementById('objednavky').replaceChildren(...orders.map(o=>el('li','riadok',o.z+' · '+o.p+' · '+o.m+' × '+eur(o.c)+' = '+eur(o.m*o.c))));
const s=orders.reduce((t,o)=>t+o.m*o.c,0);if($('spolu')){$('medzisucet').textContent=eur(s);$('spolu').textContent=eur(s*(1-discount))}};
$('pridat').onclick=()=>{const o={z:$('zakaznik').value.trim(),p:$('polozka').value.trim(),m:num($('mnozstvo').value),c:num($('cena').value)};
if(!o.z||!o.p)return fail('Vyplň zákazníka aj položku.');if(!(o.m>0&&o.m<1e6&&o.c>0&&o.c<1e6))return fail('Množstvo a cena musia byť kladné čísla.');fail('');orders.push(o);save('objednavky',orders);show()};
$('zlava-pouzit')?.addEventListener('click',()=>{const ok=$('zlavovy-kod').value.trim().toUpperCase()==='ZLAVA10';discount=ok?.1:0;fail(ok?'':'Tento kód nepoznám.');show()});show();`,
      ),
    spoil: ["el('li','riadok',o.z+' · '+o.p", "Object.assign(el('li','riadok'),{innerHTML:o.z+' · '+o.p"],
  },
};

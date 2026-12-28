// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { dialogBatch } from '../../helpers/dialogBatch';
import { verifyTypes } from '../../../server/agent/verify';

const register = dialogBatch();

/* Okno odovzdané funkcii bez typu a priraďovacie rozloženie (#30). Skutočná typová kontrola v samostatnom procese. */
const found = async (content: string) =>
  (await verifyTypes([{ path: 'src/App.tsx', content }])).dialogs.map(d => `${d.line} ${d.kind}`);
const OWN = "const ui = { confirm: (s: string) => s, alert: (s: string) => s };\n";

describe('okno odovzdané cez parameter', () => {
  it.each(register([
    ['funkcia', "function ask(w){\n  w.confirm('x'); }\nask(window);\nexport {};", ['2 confirm']],
    ['parameter typu any', "function ask(w: any){\n  w.confirm('x'); }\nask(window);\nexport {};", ['2 confirm']],
    ['šípková funkcia v premennej a druhý parameter', "const ask = (text, w) =>\n  w.alert(text);\nask('x', window);\nexport {};", ['2 alert']],
    ['metóda objektu', "const tools = { ask(w){\n  return w.prompt('x'); } };\ntools.ask(window);\nexport {};", ['2 prompt']],
    ['metóda triedy', "class Tools { ask(w){\n  return w.confirm('x'); } }\nnew Tools().ask(window);\nexport {};", ['2 confirm']],
    ['konštruktor', "class Tools { constructor(w){\n  w.confirm('x'); } }\nnew Tools(window);\nexport {};", ['2 confirm']],
    ['cez viac funkcií', "function ask(w){\n  w.confirm('x'); }\nfunction outer(target){ ask(target); }\nouter(globalThis);\nexport {};", ['2 confirm']],
    ['cez premennú vo vnútri', "function ask(w){ const host = w;\n  host.confirm('x'); }\nask(window);\nexport {};", ['2 confirm']],
    ['kľúč v zátvorke', "function ask(w){\n  w['confirm']('x'); }\nask(window);\nexport {};", ['2 confirm']],
    ['rozložený parameter', "function ask(\n  { confirm }){ confirm('x'); }\nask(window);\nexport {};", ['2 confirm']],
    ['rozloženie parametra vo vnútri', "function ask(w){\n  const { confirm: yes } = w; yes('x'); }\nask(window);\nexport {};", ['2 confirm']],
    ['predvolená hodnota', "export function ask(w: any = window){\n  w.confirm('x'); }", ['2 confirm']],
    ['useCallback', "import { useCallback } from 'react';\nexport default function App(){ const ask = useCallback(w => {\n  w.confirm('x'); }, []); ask(window); return null; }", ['3 confirm']],
    ['raz vlastný objekt, raz okno', `${OWN}function ask(w){\n  w.confirm('x'); }\nask(ui); ask(window);\nexport {};`, ['3 confirm']],
    ['vzájomná rekurzia', "function a(w, n){\n  w.confirm('x'); if (n) b(w, n - 1); }\nfunction b(w, n){ a(w, n); }\nb(window, 1);\nexport {};", ['2 confirm']],
    ['okno z udalosti', "function ask(w){\n  w.confirm('x'); }\nexport default () => <button onClick={event => ask(event.view)}>A</button>;", ['2 confirm']],
  ] satisfies [string, string, string[]][], ([, content]) => [{ path: 'src/App.tsx', content }]))('nájde: %s', async (_name, content, expected) => {
    expect(await found(content)).toEqual(expected);
  });

  it('nájde cez import z iného súboru', async () => {
    const r = await verifyTypes([
      { path: 'src/ask.ts', content: "export function ask(w){ return w.confirm('x'); }\nexport default (w) => w.alert('x');\n" },
      { path: 'src/App.tsx', content: "import say, { ask as question } from './ask';\nquestion(window); say(window);\n" },
    ]);
    expect(r.dialogs.map(d => `${d.file}:${d.line} ${d.kind}`)).toEqual(['src/ask.ts:1 confirm', 'src/ask.ts:2 alert']);
  });
});

describe('priraďovacie rozloženie', () => {
  it.each(register([
    ['skrátený zápis', "let confirm;\n({ confirm } = window);\nconfirm('x');\nexport {};", ['2 confirm']],
    ['premenovanie', "let yes;\n({ confirm: yes } = window);\nyes('x');\nexport {};", ['2 confirm']],
    ['kľúč v úvodzovkách', "let yes;\n({ 'confirm': yes } = window);\nyes('x');\nexport {};", ['2 confirm']],
    ['predvolená hodnota', "let confirm;\n({ confirm = null } = window as any);\nconfirm('x');\nexport {};", ['2 confirm']],
    ['vnorené', "let alert;\n({ window: { alert } } = window);\nalert('x');\nexport {};", ['2 alert']],
    ['z parametra', "let confirm;\nfunction take(w){\n  ({ confirm } = w); }\ntake(window); confirm('x');\nexport {};", ['3 confirm']],
  ] satisfies [string, string, string[]][], ([, content]) => [{ path: 'src/App.tsx', content }]))('nájde: %s', async (_name, content, expected) => {
    expect(await found(content)).toEqual(expected);
  });
});

describe('vlastný objekt s metódou confirm sa nehlási', () => {
  it.each(register([
    ['cez parameter bez typu', `${OWN}function ask(w){ w.confirm('x'); }\nask(ui);\nexport {};`],
    ['cez rozložený parameter', `${OWN}function ask({ confirm }){ confirm('x'); }\nask(ui);\nexport {};`],
    ['okno je iný parameter', `${OWN}function ask(w, ui){ ui.confirm('x'); w.focus(); }\nask(window, ui);\nexport {};`],
    ['okno dostane iná funkcia', `${OWN}function ask(w){ w.confirm('x'); }\nfunction size(w){ return w.innerWidth; }\nask(ui); size(window);\nexport {};`],
    ['nevolaná funkcia', "export function ask(w){ w.confirm('x'); }"],
    ['objekt, ktorý okno iba obsahuje', "const app = { window, confirm: (s: string) => s };\nfunction ask(w){ w.confirm('x'); }\nask(app);\nexport {};"],
    ['priraďovacie rozloženie', `${OWN}let confirm;\n({ confirm } = ui); confirm('x');\nexport {};`],
    ['vnorené priraďovacie rozloženie', "const app = { ui: { alert: (s: string) => s } };\nlet alert;\n({ ui: { alert } } = app); alert('x');\nexport {};"],
    ['objekt, ktorý nie je cieľom priradenia', "const confirm = (s: string) => s;\nlet api;\napi = { confirm }; api.confirm('x');\nexport {};"],
    ['neznáme argumenty', "import { args } from './args';\nfunction ask(w){ w.confirm('x'); }\nask(...args, window);\nexport {};"],
    ['rekurzia bez okna', "function ask(w){ w.confirm('x'); ask(w); }\nask({ confirm(){ return true; } });\nexport {};"],
  ], ([, content]) => [{ path: 'src/App.tsx', content }]))('%s', async (_name, content) => {
    expect(await found(content)).toEqual([]);
  });
});

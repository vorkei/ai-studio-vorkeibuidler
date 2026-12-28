// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { dialogBatch } from '../../helpers/dialogBatch';
import { passingBuild } from '../../helpers/passingBuild';
import { verifyTypes } from '../../../server/agent/verify';
import { verifyBeforeDone } from '../../../server/agent/verifyGate';
import type { AIProvider } from '../../../server/providers/types';

const register = dialogBatch();

/* Natívny dialóg rozhoduje typ objektu, nie jeho meno. Skutočná typová kontrola v samostatnom procese. */
const found = async (content: string, path = 'src/App.tsx') =>
  (await verifyTypes([{ path, content }])).dialogs.map(d => `${d.file}:${d.line} ${d.kind}`);
const html = (body: string) => `<!doctype html>\n<html><head><title>App</title></head>\n<body>\n${body}\n</body></html>\n`;

describe('natívny dialóg cez iný odkaz na okno', () => {
  it.each(register([
    ['premenná s oknom', "const w = window;\nw.confirm('x');\nexport {};", 'confirm'],
    ['premenná s oknom pretypovaným na any', "const w: any = window;\nw.confirm('x');\nexport {};", 'confirm'],
    ['premenná s oknom pretypovaným na vlastný typ', "const w = window as unknown as { confirm(s: string): boolean };\nw.confirm('x');\nexport {};", 'confirm'],
    ['parameter typu Window', "export const ask = (w: Window) =>\n  w.confirm('x');", 'confirm'],
    ['rozložený parameter typu Window', "export const ask = (\n  { prompt: read }: Window) => read('x');", 'prompt'],
    ['vlastný typ odvodený od Window', "interface Host extends Window { extra: string }\nexport const ask = (w: Host) => w.alert('x');", 'alert'],
    ['window.window', "export const ask = () =>\n  window.window.alert('x');", 'alert'],
    ['frames', "export const ask = () =>\n  frames.prompt('x');", 'prompt'],
    ['document.defaultView', "export const ask = () =>\n  document.defaultView?.confirm('x');", 'confirm'],
    ['event.view s typom z DOM', "export const ask = (event: MouseEvent) =>\n  event.view!.confirm('x');", 'confirm'],
    ['event.view s typom z Reactu', "import type { MouseEvent } from 'react';\nexport const ask = (event: MouseEvent<HTMLButtonElement>) => event.view.confirm('x');", 'confirm'],
    ['event.view s typom React.MouseEvent', "import React from 'react';\nexport const ask = (event: React.MouseEvent) => event.view.confirm('x');", 'confirm'],
    ['event.view v obsluhe priamo v JSX', "export default () =>\n  <button onClick={event => event.view.confirm('x')}>A</button>;", 'confirm'],
    ['event.view v pomenovanej obsluhe bez typu', "export default function App(){ function drop(event){\n  event.view.confirm('x'); } return <button onClick={drop}>A</button>; }", 'confirm'],
    ['okno dokumentu prvku z udalosti', "export default () =>\n  <button onClick={event => event.currentTarget.ownerDocument.defaultView.alert('x')}>A</button>;", 'alert'],
    ['kľúč v premennej', "const key = 'confirm';\nwindow[key]('x');\nexport {};", 'confirm'],
  ], ([, content]) => [{ path: 'src/App.tsx', content }]))('nájde: %s', async (_name, content, kind) => {
    expect(await found(content)).toEqual([`src/App.tsx:2 ${kind}`]);
  });

  it('nájde aj v JavaScripte bez typov', async () => {
    expect(await found("const w = window;\nexport const ask = () => w.confirm('x');\n", 'src/legacy.js')).toEqual(['src/legacy.js:2 confirm']);
  });
});

describe('natívny dialóg v index.html', () => {
  it.each(register([
    ['inline skript', "<script>\nconfirm('x');\n</script>", 5, 'confirm'],
    ['inline modul', "<script type=\"module\">\nconst w = window;\nw.alert('x');\n</script>", 6, 'alert'],
    ['atribút udalosti', "<main>\n<button onclick=\"if (confirm('x')) location.reload()\">A</button></main>", 5, 'confirm'],
    ['atribút s entitami a event.view', '<button onclick="event.view.prompt(&quot;x&quot;)">A</button>', 4, 'prompt'],
    ['odkaz javascript:', "<a href=\"javascript:alert('x')\">A</a>", 4, 'alert'],
  ], ([, body]) => [{ path: 'index.html', content: html(String(body)) }]))('nájde: %s', async (_name, body, line, kind) => {
    expect(await found(html(body), 'index.html')).toEqual([`index.html:${line} ${kind}`]);
  });
});

describe('vlastné dialógy sa nehlásia', () => {
  it.each(register([
    ['vlastná funkcia', "function confirm(s: string){ return s; }\nconfirm('x');\nexport {};"],
    ['importovaná funkcia', "import { confirm } from './dialog';\nconfirm('x');"],
    ['objekt s metódou', "const dialog = { confirm: (s: string) => s, alert(s: string){ return s; } };\ndialog.confirm('x'); dialog['alert']('x');\nexport {};"],
    ['trieda s metódou', "class Dialogs { confirm(s: string){ return s; } }\nnew Dialogs().confirm('x');\nexport {};"],
    ['objekt bez známeho typu', "import { ui } from './ui';\nui.confirm('x'); ui.view.confirm('x'); ui.window.alert('x');"],
    ['parametre s menami okna a vlastným typom', "type D = { confirm(s: string): void };\nexport const run = (parent: D, frames: D, window: D) => { parent.confirm('x'); frames.confirm('x'); window.confirm('x'); };"],
    ['vlastnosti s menami okna', "const app = { window: { confirm: (s: string) => s }, defaultView: { alert: (s: string) => s } };\napp.window.confirm('x'); app.defaultView.alert('x');\nexport {};"],
    ['vlastný view v parametri', "export const run = (props) => props.view.confirm('x');"],
    ['vlastné okno s prepísanou metódou', "interface Host extends Window { confirm(s: string): boolean; ask: number }\nexport type { Host };\nconst host = { confirm: (s: string) => s }; host.confirm('x');"],
  ], ([, content]) => [{ path: 'src/App.tsx', content }]))('%s', async (_name, content) => {
    expect(await found(content)).toEqual([]);
  });

  it.each(register([
    ['vlastná funkcia v skripte použitá aj v atribúte', "<script>function confirm(s){ return s; }</script><button onclick=\"confirm('x')\">A</button>"],
    ['vlastný objekt', "<script>const dialog = { confirm(s){ return s; } }; dialog.confirm('x');</script>"],
    ['text, komentár, dáta a cudzí atribút', "<!-- <script>alert('x')</script> --><p title=\"confirm('x')\">alert('x')</p><script type=\"application/json\">{\"a\":\"confirm('x')\"}</script>"],
  ], ([, body]) => [{ path: 'index.html', content: html(body) }]))('index.html: %s', async (_name, body) => {
    expect(await found(html(body), 'index.html')).toEqual([]);
  });

  it('vlastný confirm v jednom HTML dokumente neskryje natívne volania v appke ani v inom dokumente', async () => {
    const r = await verifyTypes([
      { path: 'index.html', content: html("<script>function confirm(){ return true; } confirm('x');</script>") },
      { path: 'iny.html', content: html("<button onclick=\"confirm('x')\">A</button>") },
      { path: 'src/App.tsx', content: "confirm('x'); window.confirm('y');\nexport {};\n" },
    ]);
    expect(r.dialogs.map(d => `${d.file} ${d.text}`).sort()).toEqual(["iny.html confirm('x')", "src/App.tsx confirm('x')", "src/App.tsx window.confirm('y')"]);
  });

  it('funkcia confirm v jednom module neskryje natívne volanie v inom', async () => {
    const r = await verifyTypes([
      { path: 'src/own.ts', content: "function confirm(s: string){ return s; }\nconfirm('x');\n" },
      { path: 'src/native.ts', content: "confirm('x');\n" },
    ]);
    expect(r.dialogs.map(d => d.file)).toEqual(['src/native.ts']);
  });
});

describe('úprava blokuje iba nové volania', () => {
  const edit = async (path: string, before: string, after: string) => {
    const errors: Array<{ file: string; message: string }> = [];
    const provider = {
      name: 'mock', model: 'mock',
      async complete(messages: Array<{ content: string }>) { errors.push(...(JSON.parse(messages[1].content) as { errors: typeof errors }).errors); return { text: 'zle', finishReason: 'stop' }; },
    } as unknown as AIProvider;
    const r = await verifyBeforeDone({ files: [{ path, content: after, action: 'modify' }], base: [{ path, content: before }], provider, buildCheck: passingBuild, maxRepairs: 1 });
    return { ok: r.ok, errors: errors.map(e => `${e.file} ${/Riadok \d+/.exec(e.message)?.[0]}`) };
  };
  const button = "<button onclick=\"if (confirm('Zmazať?')) remove()\">Zmazať</button>";
  const alias = "const w = window;\nexport const remove = (id) => { if (w.confirm('Zmazať?')) id(); };\n";

  it.each(register([
    ['staré volanie v index.html neblokuje', 'index.html', html(button), html(`<h1>Nové</h1>\n${button.replace('Zmazať?', 'Naozaj zmazať?')}`), { ok: true, errors: [] }],
    ['staré volanie cez premennú neblokuje', 'src/a.js', alias, `export const x = 1;\n${alias.replace('Zmazať?', 'Naozaj zmazať?')}`, { ok: true, errors: [] }],
    ['nové volanie v atribúte sa neschová za staré', 'index.html', html(button), html("<button onclick=\"if (confirm('Zmazať?')) send()\">Odoslať</button>"), { ok: false, errors: ['index.html Riadok 4'] }],
    ['nové volanie v skripte sa neschová za staré', 'index.html', html("<script>if (confirm('Naozaj?')) remove();</script>"), html("<script>if (confirm('Naozaj?')) send();</script>"), { ok: false, errors: ['index.html Riadok 4'] }],
    ['nové volanie cez premennú sa pošle na opravu, staré nie', 'src/a.js', alias, `${alias}export const send = () => w.alert('Odoslané');\n`, { ok: false, errors: ['src/a.js Riadok 3'] }],
  ] satisfies [string, string, string, string, {ok: boolean; errors: string[]}][],
  ([, path, before, after]) => [{path, content:before}, {path, content:after}]))('%s', async (_name, path, before, after, expected) => {
    expect(await edit(path, before, after)).toEqual(expected);
  });
});

// @vitest-environment node
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { dialogBatch } from '../../helpers/dialogBatch';
import { passingBuild } from '../../helpers/passingBuild';
import { verifyTypes } from '../../../server/agent/verify';
import { verifyBeforeDone } from '../../../server/agent/verifyGate';
import type { AIProvider, ChatMessage } from '../../../server/providers/types';

const register = dialogBatch();

/* Skutočná typová kontrola (samostatný proces), iba AI je náhrada. */
const sha = (text: string) => createHash('sha256').update(text, 'utf8').digest('hex');
const file = (content: string, path = 'src/App.tsx') => ({ path, content });
const created = (content: string, path = 'src/App.tsx') => ({ path, content, action: 'create' as const });
const app = (body: string, head = '') => `${head}export default function App(){ ${body} return <main>ok</main>; }\n`;
function scripted(...texts: string[]) {
  const calls: ChatMessage[][] = [];
  const provider = {
    name: 'mock', model: 'mock',
    async complete(messages: ChatMessage[]) { calls.push(messages); return { text: texts[Math.min(calls.length, texts.length) - 1] ?? '', finishReason: 'stop', usage: { promptTokens: 1, completionTokens: 1 } }; },
    async *stream() { yield { finishReason: 'stop' as const }; },
  } as unknown as AIProvider;
  return { provider, calls };
}
const OLD = "function drop(){ if (window.confirm('Zmazať?')) console.log('x'); } void drop;";
// The repair and rename scenarios share the same baseline.
register([[app(OLD), app(OLD).replace('ok', 'nové'), app(OLD.replace('Zmazať?', 'Naozaj zmazať?'))]],
  ([base, edited, question]) => [file(base), file(edited), file(question), file(base, 'src/Home.tsx')]);
const patch = (before: string, search: string, replace: string, path = 'src/App.tsx') => JSON.stringify({ version: 1, summary: 'Vlastný dialóg.', changes: [{ path, action: 'modify', beforeSha256: sha(before), edits: [{ search, replace }] }] });

describe('detekcia blokovaných dialógov prehliadača', () => {
  it('nájde confirm, alert a prompt vo všetkých bežných zápisoch', async () => {
    const r = await verifyTypes([file(app(`
      confirm('a'); window.alert('b'); globalThis.prompt('c'); window['confirm']('d'); window?.alert?.('e');
      (window as any).confirm('f'); const { confirm: ask } = window; ask('g'); const say = alert; say('h');`))]);
    expect(r.dialogs.map(d => d.kind)).toEqual(['confirm', 'alert', 'prompt', 'confirm', 'alert', 'confirm', 'confirm', 'alert']);
    expect(r.dialogs[0]).toMatchObject({ file: 'src/App.tsx', line: 2 });
  });

  it('nájde volanie aj v JSX súbore', async () => {
    const r = await verifyTypes([file("export const go = () => window.confirm('x');\n", 'src/legacy.jsx')]);
    expect(r.dialogs).toHaveLength(1);
  });

  it('vlastné funkcie s rovnakým menom, texty a komentáre nehlási', async () => {
    const r = await verifyTypes([file(app(`
      const { confirm } = useDialog(); confirm('ok'); const dialog = { alert: (s: string) => s }; dialog.alert('x');
      const text = 'window.confirm(1)'; /* alert('x') */ function run(prompt: (s: string) => void){ prompt('y'); } void text; void run;`,
      'const useDialog = () => ({ confirm: (s: string) => s });\n'))]);
    expect(r.dialogs).toEqual([]);
  });
});

describe('brána pred done: nové dialógy sa opravia, staré neblokujú', () => {
  it('nové volanie pošle existujúcej oprave s návodom na vlastný dialóg', async () => {
    const before = app(OLD);
    const { provider, calls } = scripted(patch(before, "if (window.confirm('Zmazať?')) console.log('x');", "console.log('otvor vlastný dialóg');"));
    const r = await verifyBeforeDone({ files: [created(before)], base: [], provider, buildCheck: passingBuild });
    expect(r).toMatchObject({ ok: true, repairs: 1 });
    if (r.ok) expect(r.files[0].content).not.toContain('confirm');
    const sent = JSON.parse(calls[0][1].content) as { errors: Array<{ file: string; message: string }> };
    expect(sent.errors).toHaveLength(1);
    expect(sent.errors[0].file).toBe('src/App.tsx');
    expect(sent.errors[0].message).toMatch(/confirm.*vlastným dialógom v appke/);
  });

  it('neopravené nové volanie skončí bez done po 3 pokusoch', async () => {
    const { provider, calls } = scripted('zle');
    const r = await verifyBeforeDone({ files: [created(app(OLD))], base: [], provider, buildCheck: passingBuild });
    expect(r.ok).toBe(false);
    expect(calls).toHaveLength(3);
  });

  it('úprava: staré volanie neblokuje, ani keď sa súbor zmení, premenuje alebo sa upraví text otázky', async () => {
    const base = [file(app(OLD))];
    for (const files of [
      [{ ...created(app(OLD).replace('ok', 'nové')), action: 'modify' as const }],
      [created(app(OLD), 'src/Home.tsx'), { path: 'src/App.tsx', content: '', action: 'delete' as const }],
      [{ ...created(app(OLD.replace('Zmazať?', 'Naozaj zmazať?'))), action: 'modify' as const }],
    ]) {
      const { provider, calls } = scripted('');
      expect((await verifyBeforeDone({ files, base, provider, buildCheck: passingBuild })).ok).toBe(true);
      expect(calls).toHaveLength(0);
    }
  });

  it('úprava: oprava dostane iba nové volanie, staré nie', async () => {
    const other = "export const save = () => { alert('Uložené'); };\n";
    const { provider, calls } = scripted(patch(other, "alert('Uložené');", "console.log('Uložené');", 'src/save.ts'));
    const r = await verifyBeforeDone({ files: [created(other, 'src/save.ts')], base: [file(app(OLD))], provider, buildCheck: passingBuild });
    expect(r).toMatchObject({ ok: true, repairs: 1 });
    const sent = JSON.parse(calls[0][1].content) as { errors: Array<{ file: string }> };
    expect(sent.errors.map(e => e.file)).toEqual(['src/save.ts']);
  });
});

describe('brána pred done: nesúvisiace volanie sa neschová za odstránené staré', () => {
  const page = (functions: string, jsx = '<main>ok</main>') => `declare const api: any;\n${functions}\nexport default function App(){ return ${jsx}; }\n`;
  const edit = async (before: string, after: string, path = 'src/App.tsx') => {
    const { provider, calls } = scripted('zle');
    const files = path === 'src/App.tsx'
      ? [{ ...created(after), action: 'modify' as const }]
      : [created(after, path), { path: 'src/App.tsx', content: '', action: 'delete' as const }];
    const r = await verifyBeforeDone({ files, base: [file(before)], provider, buildCheck: passingBuild, maxRepairs: 1 });
    return { ok: r.ok, errors: calls.length ? (JSON.parse(calls[0][1].content) as { errors: Array<{ message: string }> }).errors : [] };
  };

  const ask = (name: string, action: string, question = 'Naozaj?') => page(`export function ${name}(id: string){ if (confirm('${question}')) api.${action}(id); }`);
  const button = (label: string, handler: string) => page('', `<button onClick={${handler}}>${label}</button>`);

  it.each(register([
    ['výmena akcie, iný text', ask('remove', 'remove', 'Zmazať?'), ask('cancel', 'cancel', 'Zrušiť objednávku?')],
    ['iná akcia s rovnakým textom', ask('remove', 'remove'), ask('send', 'send')],
    ['iná akcia s rovnakým textom v rovnako pomenovanej funkcii', ask('run', 'remove'), ask('run', 'send')],
    ['tá istá funkcia, iný text aj iná akcia', ask('run', 'remove', 'Zmazať?'), ask('run', 'send', 'Odoslať?')],
    ['iná akcia tlačidla v JSX', button('Zmazať', "() => { if (confirm('Naozaj?')) api.remove(); }"), button('Odoslať', "() => { if (confirm('Naozaj?')) api.send(); }")],
    ['iná akcia toho istého tlačidla', button('OK', "() => { if (confirm('Naozaj?')) api.remove(); }"), button('OK', "() => { if (confirm('Naozaj?')) api.send(); }")],
    ['holá správa pri inom tlačidle, iný text', button('Uložiť', "() => alert('Uložené')"), button('Odoslať', "() => alert('Odoslané')")],
    ['holá správa pri inom tlačidle, rovnaký text', button('Uložiť', "() => alert('Hotovo')"), button('Odoslať', "() => alert('Hotovo')")],
  ], ([, before, after]) => [file(before), file(after)]))('blokuje v tom istom súbore: %s', async (_name, before, after) => {
    const r = await edit(before, after);
    expect(r.ok).toBe(false);
    expect(r.errors).toHaveLength(1);
  });

  it.each(register([
    ['iná akcia s rovnakým textom', ask('remove', 'remove'), ask('send', 'send')],
    ['iná akcia s rovnakým textom v rovnako pomenovanej funkcii', ask('run', 'remove'), ask('run', 'send')],
    ['presun so zmeneným textom otázky', ask('remove', 'remove', 'Zmazať?'), ask('remove', 'remove', 'Naozaj zmazať?')],
  ], ([, before, after]) => [file(before), file(after, 'src/Home.tsx')]))('blokuje v inom súbore: %s', async (_name, before, after) => {
    const r = await edit(before, after, 'src/Home.tsx');
    expect(r.ok).toBe(false);
    expect(r.errors).toHaveLength(1);
  });

  it('staré volanie ostane povolené a hlási sa iba to pridané', async () => {
    const old = "export function remove(){ if (confirm('Zmazať?')) api.remove(); }";
    const r = await edit(page(old), page(`export function send(){ if (confirm('Zmazať?')) api.send(); }\n${old}`));
    expect(r.errors).toHaveLength(1);
    expect(r.errors[0].message).toMatch(/^Riadok 2:/);
  });

  it.each(register([
    ['zmenený text otázky', ask('remove', 'remove'), ask('remove', 'remove', 'Naozaj zmazať?')],
    ['premenovaná funkcia', ask('drop', 'remove'), ask('removeItem', 'remove')],
    ['premenovaná funkcia v premennej', page("const drop = () => { if (confirm('Zmazať?')) api.remove(); }; void drop;"), page("const removeItem = () => { if (confirm('Zmazať?')) api.remove(); }; void removeItem;")],
    ['premenované tlačidlo v JSX', button('Zmazať', "() => { if (confirm('Naozaj?')) api.remove(); }"), button('Odstrániť', "() => { if (confirm('Naozaj?')) api.remove(); }")],
    ['zmenený text holej správy pri tom istom tlačidle', button('Uložiť', "() => alert('Uložené')"), button('Uložiť', "() => alert('Hotovo')")],
    ['iný zápis toho istého volania', ask('remove', 'remove'), ask('remove', 'remove').replace('confirm(', 'window.confirm(')],
    ['úprava inde v súbore', ask('remove', 'remove'), ask('remove', 'remove').replace('ok', 'nové')],
  ], ([, before, after]) => [file(before), file(after)]))('neblokuje: %s', async (_name, before, after) => {
    expect(await edit(before, after)).toEqual({ ok: true, errors: [] });
  });

  it('neblokuje: tá istá akcia presunutá do iného súboru', async () => {
    expect((await edit(ask('remove', 'remove'), ask('removeItem', 'remove'), 'src/Home.tsx')).ok).toBe(true);
  });
});

// @vitest-environment node
import { describe, expect, it } from 'vitest';
// @ts-expect-error jsdom nemá v repe balík s typmi.
import { JSDOM, VirtualConsole } from 'jsdom';
import { injectPreviewStorage, PREVIEW_STORAGE_MAX_CHARS, PREVIEW_STORAGE_MESSAGE_TYPE } from '../../src/features/workspace/previewStorage';

/* Dokument bez vlastného originu (about:blank) má v jsdom rovnaké obmedzenie ako sandboxovaný iframe:
   čítanie window.localStorage vyhodí SecurityError. */
const page = (app: string) => `<!doctype html><html><head><meta charset="utf-8"></head><body><script>${app}</script></body></html>`;
type Win = Window & { result?: unknown };
function run(html: string, windowName = '') {
  const messages: unknown[] = [], errors: string[] = [];
  const virtualConsole = new VirtualConsole();
  virtualConsole.on('jsdomError', (error: Error) => errors.push(String(error)));
  const dom = new JSDOM(html, {
    runScripts: 'dangerously', virtualConsole,
    beforeParse(window: Window) {
      window.name = windowName;
      window.postMessage = ((message: unknown, target: unknown) => { messages.push({ message, target }); }) as typeof window.postMessage;
    },
  });
  return { window: dom.window as Win, messages: messages as Array<{ message: Record<string, unknown>; target: string }>, errors };
}
const inject = (app: string, entries: Array<[string, string]> = []) =>
  injectPreviewStorage(page(app), { token: 'token-1', entries, parentOrigin: 'https://parent.example' });

describe('náhrada localStorage v izolovanom náhľade', () => {
  it('bez náhrady prístup k localStorage zlyhá (reprodukcia chyby)', () => {
    const { errors } = run(page("window.result = localStorage.getItem('a')"));
    expect(errors.join()).toContain('SecurityError');
  });

  it('uložené dáta sú k dispozícii synchrónne už pri prvom skripte appky', () => {
    const { window, errors } = run(inject("window.result = localStorage.getItem('todo')", [['todo', '[1,2]']]));
    expect(errors).toEqual([]);
    expect(window.result).toBe('[1,2]');
  });

  it('každú zmenu pošle rodičovi s tokenom a iba na jeho origin', () => {
    const { messages } = run(inject("localStorage.setItem('a', 1); localStorage.setItem('a', '1'); localStorage.removeItem('a'); localStorage.removeItem('a'); localStorage.b = 'x'; localStorage.clear()"));
    expect(messages.every(m => m.target === 'https://parent.example')).toBe(true);
    expect(messages.map(m => m.message)).toEqual([
      { type: PREVIEW_STORAGE_MESSAGE_TYPE, token: 'token-1', op: 'set', key: 'a', value: '1' },
      { type: PREVIEW_STORAGE_MESSAGE_TYPE, token: 'token-1', op: 'remove', key: 'a' },
      { type: PREVIEW_STORAGE_MESSAGE_TYPE, token: 'token-1', op: 'set', key: 'b', value: 'x' },
      { type: PREVIEW_STORAGE_MESSAGE_TYPE, token: 'token-1', op: 'clear' },
    ]);
  });

  it('správa sa ako Storage: length, key, vlastnosti, Object.keys, delete a chýbajúci kľúč', () => {
    const { window, errors } = run(inject(`
      localStorage.setItem('a', 'A'); localStorage.b = 'B'; localStorage.setItem('__proto__', 'P');
      var before = [localStorage.length, localStorage.key(0), localStorage.key(9), localStorage.b, 'a' in localStorage, 'zz' in localStorage, Object.keys(localStorage), localStorage.getItem('zz'), localStorage.zz, localStorage.getItem('__proto__')];
      delete localStorage.a;
      window.result = JSON.stringify([before, localStorage.getItem('a'), localStorage.length]);`));
    expect(errors).toEqual([]);
    expect(JSON.parse(window.result as string)).toEqual([[3, 'a', null, 'B', true, false, ['a', 'b', '__proto__'], null, null, 'P'], null, 2]);
  });

  it('prekročenie limitu vyhodí QuotaExceededError a rodičovi nič nepošle', () => {
    const { window, messages } = run(inject(`try { localStorage.setItem('big', 'x'.repeat(${PREVIEW_STORAGE_MAX_CHARS})); } catch (e) { window.result = e.name + ':' + localStorage.getItem('big'); }`));
    expect(window.result).toBe('QuotaExceededError:null');
    expect(messages).toEqual([]);
  });

  it('po vlastnom reloade appky platí posledný stav, nie starý stav z dokumentu', () => {
    const first = run(inject("localStorage.setItem('n', '2')", [['n', '1']]));
    const second = run(inject("window.result = localStorage.getItem('n')", [['n', '1']]), first.window.name);
    expect(second.window.result).toBe('2');
    // Cudzí obsah window.name (iný token) sa nepoužije.
    const foreign = run(inject("window.result = localStorage.getItem('n')", [['n', '1']]), first.window.name.replace('token-1', 'token-2'));
    expect(foreign.window.result).toBe('1');
  });

  it('uložené dáta nemôžu ukončiť skript ani poškodiť dokument', () => {
    const nasty = '</script><script>window.pwned=1</script>$& $1 \u2028 </body>';
    const { window, errors } = run(inject("window.result = localStorage.getItem('n')", [['n', nasty]]));
    expect(errors).toEqual([]);
    expect(window.result).toBe(nasty);
    expect((window as unknown as { pwned?: number }).pwned).toBeUndefined();
  });

  it('sessionStorage funguje počas behu, ale rodičovi sa neposiela', () => {
    const { window, messages, errors } = run(inject("sessionStorage.setItem('s', '1'); window.result = sessionStorage.getItem('s') + localStorage.getItem('s')"));
    expect(errors).toEqual([]);
    expect(window.result).toBe('1null');
    expect(messages).toEqual([]);
  });
});

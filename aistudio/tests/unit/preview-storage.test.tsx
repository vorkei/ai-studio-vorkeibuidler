import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import { Workspace } from '../../src/features/workspace/Workspace';
import { EditorDashboard } from '../../src/features/editor/EditorDashboard';
import { PREVIEW_STORAGE_MAX_CHARS, PREVIEW_STORAGE_MESSAGE_TYPE, readPreviewStorage, previewStorageKey } from '../../src/features/workspace/previewStorage';
import { selectPersistenceScope } from '../../src/services/persistence/projectStore';
import { persistenceScope } from '../../src/services/persistence/db';
import { useStore } from '../../src/stores/useAppStore';

const HTML = '<html><head></head><body>APP</body></html>';
const originalScrollTo = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollTo');
function open(projectId: string) {
  useStore.getState().newProject();
  const snap = useStore.getState().createSnapshot('manual', 'preview', '<p>fallback</p>');
  useStore.setState({ projectId, liveId: snap.id, sandboxHtml: HTML });
}
const stored = (projectId: string) => Object.fromEntries(readPreviewStorage(previewStorageKey(persistenceScope().databaseName!, projectId)));
const config = (frame: HTMLElement) => {
  const script = new DOMParser().parseFromString(frame.getAttribute('srcdoc')!, 'text/html').getElementById('__vorkei_preview_storage')!;
  const values: { token: string; entries: Array<[string, string]> } = JSON.parse(script.textContent!.match(/var config = (.*);/)![1]);
  return { ...values, script };
};
function send(frame: HTMLElement, data: unknown, init: Partial<MessageEventInit> = {}) {
  act(() => { window.dispatchEvent(new MessageEvent('message', { data, origin: 'null', source: (frame as HTMLIFrameElement).contentWindow, ...init })); });
}
const set = (token: string, key: string, value: unknown) => ({ type: PREVIEW_STORAGE_MESSAGE_TYPE, token, op: 'set', key, value });

beforeEach(() => {
  Object.defineProperty(HTMLElement.prototype, 'scrollTo', { value: vi.fn(), configurable: true });
  localStorage.clear();
  selectPersistenceScope({ kind: 'account', userId: 'alice' });
});
afterEach(() => {
  cleanup(); vi.restoreAllMocks(); useStore.getState().newProject(); selectPersistenceScope({ kind: 'pilot' });
  if (originalScrollTo) Object.defineProperty(HTMLElement.prototype, 'scrollTo', originalScrollTo);
  else delete (HTMLElement.prototype as Partial<HTMLElement>).scrollTo;
});

describe('ukladanie dát náhľadu v rodičovskej stránke', () => {
  it('uloží správu z náhľadu a po novom otvorení ju vloží pred kód appky', () => {
    open('p1');
    render(<Workspace />);
    const frame = screen.getByTitle('Live preview');
    const { token, script } = config(frame);
    expect(script.parentElement!.firstElementChild).toBe(script); // prvý prvok v <head>
    send(frame, set(token, 'todo', '[1]'));
    expect(stored('p1')).toEqual({ todo: '[1]' });
    cleanup();
    render(<Workspace />);
    expect(config(screen.getByTitle('Live preview')).entries).toEqual([['todo', '[1]']]);
  });

  it('odmietne cudzie okno, cudzí origin, zlý token a neplatný tvar', () => {
    open('p1');
    render(<Workspace />);
    const frame = screen.getByTitle('Live preview');
    const { token } = config(frame);
    send(frame, set(token, 'a', '1'), { source: window });
    send(frame, set(token, 'a', '1'), { origin: 'https://evil.example' });
    send(frame, set('iny-token', 'a', '1'));
    send(frame, set(token, 'a', { x: 1 }));
    send(frame, { ...set(token, 'a', '1'), op: 'eval' });
    send(frame, set(token, 'big', 'x'.repeat(PREVIEW_STORAGE_MAX_CHARS)));
    expect(stored('p1')).toEqual({});
  });

  it('dva projekty ani dva účty si dáta nevidia', () => {
    open('p1');
    render(<Workspace />);
    const first = screen.getByTitle('Live preview');
    const firstToken = config(first).token;
    send(first, set(firstToken, 'tajne', 'alice-p1'));
    act(() => open('p2'));
    const second = screen.getByTitle('Live preview');
    expect(second).not.toBe(first); // nové okno, ani window.name sa neprenesie
    expect(config(second).entries).toEqual([]);
    send(second, set(firstToken, 'x', 'stary token'));
    expect(stored('p2')).toEqual({});
    cleanup();
    selectPersistenceScope({ kind: 'account', userId: 'bob' });
    open('p1');
    render(<Workspace />);
    expect(config(screen.getByTitle('Live preview')).entries).toEqual([]);
  });

  it('zlyhanie zápisu v prehliadači oznámi iba raz', () => {
    open('p1');
    render(<Workspace />);
    const frame = screen.getByTitle('Live preview');
    const { token } = config(frame);
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new DOMException('full', 'QuotaExceededError'); });
    send(frame, set(token, 'a', '1')); send(frame, set(token, 'a', '2'));
    expect(useStore.getState().toasts.filter(t => t.msg.includes('Dáta náhľadu sa nepodarilo uložiť'))).toHaveLength(1);
  });

  it('náhľad v editore ukladá do toho istého projektu a nedostane allow-same-origin', () => {
    open('p1');
    useStore.setState({ edTab: 'preview' });
    render(<EditorDashboard />);
    const frame = document.getElementById('sandboxFrame')!;
    expect(frame.getAttribute('sandbox')).toBe('allow-scripts allow-forms');
    send(frame, set(config(frame).token, 'e', '1'));
    expect(stored('p1')).toEqual({ e: '1' });
  });
});

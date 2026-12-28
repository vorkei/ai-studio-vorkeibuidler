import 'fake-indexeddb/auto';
import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { useStore } from '../../src/stores/useAppStore';
import * as db from '../../src/services/persistence/db';

const state = useStore.getState;
beforeEach(() => {
  localStorage.clear();
  state().newProject();
  const snap = state().createSnapshot('ai', 'Demo', '<p>text</p>');
  useStore.setState({ liveId: snap.id, liveHtml: snap.html });
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });
for (const name of ['UnknownError', 'QuotaExceededError']) {
  it('reports and retries a failed write: ' + name, async () => {
    vi.spyOn(db, 'saveProjectState').mockRejectedValueOnce(new DOMException('write', name));
    const pending = state().persistNow();
    expect(state().saveStatus).toBe('saving');
    expect(await pending).toBe(false);
    expect(state().saveStatus).toBe('error');
    expect(await state().persistNow()).toBe(true);
    expect(state().saveStatus).toBe('local');
  });
}
it('rejects a second tab based on the old project and saves a separate copy', async () => {
  await state().persistNow();
  const tab = state();
  useStore.setState({projectTitle:'Newer'});
  await state().persistNow();
  useStore.setState({...tab, projectTitle:'Older'});
  expect(await state().persistNow()).toBe(false);
  expect(state().saveStatus).toBe('conflict');
  await state().saveLocalCopy();
  expect(state().projectId).not.toBe(tab.projectId);
  expect((await db.loadProjects()).find(p => p.id === tab.projectId)?.title).toBe('Newer');
});
it('offers the latest text and title immediately after a tab closes', async () => {
  await state().persistNow();
  state().setPromptDraft('rozpísané');
  state().setTitle('Tesne pred zatvorením');
  window.dispatchEvent(new Event('pagehide'));
  state().newProject();
  await state().restoreFromDb();
  expect(state().recovery).toBeTruthy();
  state().recoverDraft();
  expect(state().promptDraft).toBe('rozpísané');
  expect(state().projectTitle).toBe('Tesne pred zatvorením');
});
it('keeps manual edits offline and does not replay a prompt on reconnect', async () => {
  await state().persistNow();
  const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
  window.dispatchEvent(new Event('offline'));
  state().generate('never send');
  expect(state().generating).toBe(false);
  state().setTitle('Offline');
  expect(await state().persistNow()).toBe(true);
  online.mockReturnValue(true);
  window.dispatchEvent(new Event('online'));
  window.dispatchEvent(new Event('online'));
  expect(state().messages).toHaveLength(0);
  expect((await db.loadProjects()).find(p=>p.id===state().projectId)?.title).toBe('Offline');
});
it('offers a failed first write even without an existing IndexedDB project', async () => {
  db.selectDatabaseScope({kind:'account', userId:'empty-db'});
  try {
    state().newProject();
    const first = state().createSnapshot('ai','First','<p>First</p>');
    useStore.setState({liveId:first.id,liveHtml:first.html});
    state().setPromptDraft('prvý koncept');
    vi.spyOn(db,'saveProjectState').mockRejectedValueOnce(new Error('failed'));
    expect(await state().persistNow()).toBe(false);
    state().newProject();
    await state().restoreFromDb();
    expect(state().recovery).toBeTruthy();
    state().recoverDraft();
    expect(state().liveHtml).toBe(first.html);
    expect(state().promptDraft).toBe('prvý koncept');
    await vi.waitFor(() => expect(state().saveStatus).toBe('local'));
  } finally { db.selectDatabaseScope({kind:'pilot'}); }
});
it('does not reoffer discarded edits after explicitly loading the newer version', async () => {
  await state().persistNow();
  const old = state();
  state().setTitle('Newer');
  await state().persistNow();
  useStore.setState(old);
  state().setTitle('Older');
  expect(await state().persistNow()).toBe(false);
  await state().restoreFromDb(old.projectId);
  expect(state().projectTitle).toBe('Newer');
  expect(state().recovery).toBeNull();
});

it('offers a first prompt after closing a tab before generation, only to the same account', async () => {
  const account = {kind: 'account', userId: 'first-prompt'} as const;
  try {
    db.selectDatabaseScope(account);
    state().newProject();
    const id = state().projectId;
    state().setPromptDraft('Prvý návrh bez verzie');
    sessionStorage.clear();
    db.selectDatabaseScope({kind: 'account', userId: 'other-prompt'});
    state().newProject();
    await state().restoreFromDb();
    expect(state().recovery).toBeNull();

    db.selectDatabaseScope(account);
    state().newProject();
    await state().restoreFromDb();
    expect(state().recovery?.projectId).toBe(id);
    state().recoverDraft();
    expect(state().promptDraft).toBe('Prvý návrh bez verzie');
    expect(state().snapshots).toHaveLength(0);
    expect(state().generating).toBe(false);
    expect(await db.loadProjects()).toEqual([]);
    state().setPromptDraft('');
    state().newProject();
    await state().restoreFromDb();
    expect(state().recovery).toBeNull();
  } finally { db.selectDatabaseScope({kind: 'pilot'}); }
});

it('retains the current prompt when explicitly loading a newer version', async () => {
  await state().persistNow();
  const old = state();
  state().setTitle('Newer');
  await state().persistNow();
  useStore.setState(old);
  state().setTitle('Older');
  expect(await state().persistNow()).toBe(false);
  state().setPromptDraft('Nestratiť pri konflikte');
  await state().restoreFromDb(old.projectId);
  expect(state().projectTitle).toBe('Newer');
  expect(state().promptDraft).toBe('Nestratiť pri konflikte');
  state().newProject();
  await state().restoreFromDb();
  expect(state().recovery?.promptDraft).toBe('Nestratiť pri konflikte');
});

it('falls back to title and prompt once without serializing 15 large versions on every key', async () => {
  await state().persistNow();
  const original = Storage.prototype.setItem;
  vi.spyOn(Storage.prototype,'setItem').mockImplementation(function(this:Storage,key,value) {
    if (value.length > 500000) throw new DOMException('full', 'QuotaExceededError');
    original.call(this,key,value);
  });
  const snapshots = Array.from({length:15}, (_,i)=>({
    ...state().snapshots[0], id:'large-'+i, html:'a'.repeat(190000),
  }));
  const toast = vi.spyOn(state(), 'toast');
  const stringify = vi.spyOn(JSON, 'stringify');
  useStore.setState({snapshots, saveStatus:'error'});
  state().setTitle('Rozpracovaný názov');
  for (let i=1;i<=10;i++) state().setPromptDraft('x'.repeat(i));
  const largeWrites = stringify.mock.calls.filter(([value]) => value?.changes?.snapshots === snapshots);
  expect.soft(largeWrites.length).toBeLessThanOrEqual(1);
  expect.soft(toast).toHaveBeenCalledTimes(1);
  state().newProject();
  await state().restoreFromDb();
  expect(state().recovery?.promptDraft).toBe('xxxxxxxxxx');
  state().recoverDraft();
  expect(state().projectTitle).toBe('Rozpracovaný názov');
  expect(state().snapshots).toHaveLength(1);
});

it('includes unsaved file contents in a conflict copy without overwriting the original', async () => {
  const id = state().liveId!;
  useStore.setState({vfs:{[id]:[{name:'index.html',content:'original',modified:false}]}});
  await state().persistNow();
  const original = state().projectId;
  useStore.setState({codeDraftDirty:true,saveStatus:'conflict',
    draftFiles:{snapshotId:id,files:[{path:'index.html',content:'pending',action:'modify'}]}});
  expect(await state().saveLocalCopy()).toBe(true);
  expect(state().projectId).not.toBe(original);
  expect(state().vfs[state().liveId!][0].content).toBe('pending');
  await state().restoreFromDb(original);
  expect(state().vfs[id][0].content).toBe('original');
});

it('offers unsaved edits from project A when another tab saved B last', async () => {
  await state().persistNow();
  const a = state().projectId;
  state().setTitle('Pending A');
  state().newProject();
  const snap = state().createSnapshot('manual', 'B', '<p>B</p>');
  useStore.setState({liveId:snap.id,liveHtml:snap.html});
  await state().persistNow();
  const b = state().projectId;
  state().newProject();
  await state().restoreFromDb();
  expect(state().projectId).toBe(b);
  expect(state().recovery?.projectId).toBe(a);
  state().recoverDraft();
  await vi.waitFor(() => expect(state().saveStatus).toBe('local'));
  expect(state().projectId).toBe(a);
  expect(state().projectTitle).toBe('Pending A');
  await state().restoreFromDb(b);
  expect(state().liveHtml).toBe('<p>B</p>');
});

it('recovers a failed queued write using the preceding committed version', async () => {
  await state().persistNow();
  const save = db.saveProjectState;
  vi.spyOn(db,'saveProjectState').mockImplementationOnce(save).mockRejectedValueOnce(new Error('second'));
  state().setTitle('First');
  const first = state().persistNow();
  state().setTitle('Second');
  const second = state().persistNow();
  expect(await Promise.all([first,second])).toEqual([true,false]);
  const version = state().localVersion;
  state().newProject();
  await state().restoreFromDb();
  expect(state().recovery?.changes?.localVersion).toBe(version);
  state().recoverDraft();
  await vi.waitFor(() => expect(state().saveStatus).toBe('local'));
  expect(state().projectTitle).toBe('Second');
});

it.each(['error','conflict'] as const)('reports %s after renaming during a pending write', async failure => {
  await state().persistNow();
  vi.spyOn(db,'saveProjectState').mockRejectedValueOnce(failure === 'conflict' ? new db.LocalConflict() : new Error('IO'));
  const pending = state().persistNow();
  state().setTitle('Keep me');
  expect(await pending).toBe(false);
  expect(state().saveStatus).toBe(failure);
  expect(state().projectTitle).toBe('Keep me');
  state().newProject();
  await state().restoreFromDb();
  expect(state().recovery?.projectTitle).toBe('Keep me');
});

it('persists pinning alone and unpinning while another write is pending', async () => {
  await state().persistNow();
  const id = state().liveId!;
  state().pinSnapshot(id);
  expect(state().saveStatus).toBe('saving');
  await vi.waitFor(() => expect(state().saveStatus).toBe('local'));
  await state().restoreFromDb();
  expect(state().snapshots[0].pinned).toBe(true);
  const pending = state().persistNow();
  state().pinSnapshot(id);
  await pending;
  await vi.waitFor(() => expect(state().saveStatus).toBe('local'));
  await state().restoreFromDb();
  expect(state().snapshots[0].pinned).toBe(false);
});

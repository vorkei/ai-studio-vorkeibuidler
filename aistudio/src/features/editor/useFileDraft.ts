import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useStore, type AppState } from '../../stores/useAppStore';
import type { VfsFile } from '../../lib/vfs/filesFor';
import { persistenceScope, subscribePersistenceScope } from '../../services/persistence/db';
import {
  captureCodeEditBase, clearCodeDraft, isDirty, loadCodeDraft, writeCodeDraft,
  type CodeEditBase, type CodeTab,
} from '../../services/editor/codeDrafts';

type Draft = { session: string; base: CodeEditBase; tabs: CodeTab[]; stale: boolean; error: string };
const NOT_STORED = 'Koncept sa nepodarilo zálohovať. Skontroluj veľkosť a možné kľúče; po obnovení stránky by sa stratil.';
/* A textarea always returns \n, whatever line endings the file has. */
const lines = (text: string) => text.replace(/\r\n?/g, '\n');

/** Drafts of the Files tab. They share one record with the Code tab, bound to account, project and version. */
export function useFileDraft(state: AppState, files: VfsFile[]) {
  const epoch = useSyncExternalStore(subscribePersistenceScope, () => persistenceScope().epoch);
  const snapshot = state.edSnap();
  const session = snapshot && !state.viewing && state.workspaceEpoch === epoch && persistenceScope().databaseName !== null
    ? JSON.stringify([epoch, state.projectId, snapshot.id, state.reloadCount]) : null;
  const [draft, setDraft] = useState<Draft | null>(null);
  const latest = useRef<Draft | null>(null);
  const saving = useRef(false);
  const current = draft?.session === session ? draft : null;

  function show(next: Draft) {
    latest.current = next;
    setDraft(next);
    const dirty = next.tabs.filter(isDirty);
    useStore.setState({
      codeDraftDirty: dirty.length > 0,
      draftFiles: dirty.length && !next.stale
        ? { snapshotId: next.base.snapshotId, files: dirty.map(tab => ({ path: tab.name, content: tab.draft, action: 'modify' as const })) }
        : undefined,
    });
  }

  useEffect(() => {
    latest.current = null;
    if (session === null) return;
    const base = captureCodeEditBase(useStore.getState());
    if (!base) return;
    let active = true;
    const open = (tabs: CodeTab[], stale: boolean, error: string) => {
      if (active && persistenceScope().epoch === base.epoch) show({ session, base, tabs, stale, error });
    };
    loadCodeDraft(persistenceScope(), base).then(
      record => open(record?.tabs ?? [], record?.stale ?? false, ''),
      () => open([], false, 'Lokálny koncept sa nepodarilo obnoviť. Uložené súbory zostali zachované.'),
    );
    return () => { active = false; };
  }, [session]);

  function keep(tabs: CodeTab[], active: string | null) {
    const from = latest.current;
    if (!from) return;
    show({ ...from, tabs });
    const scope = persistenceScope();
    const done = (error: string) => {
      // An older write must not change the message about newer text.
      if (latest.current?.tabs === tabs && latest.current.error !== error) show({ ...latest.current, error });
    };
    (tabs.length ? writeCodeDraft(scope, from.base, tabs, active) : clearCodeDraft(scope, from.base))
      .then(() => done(''), () => done(NOT_STORED));
  }

  function edit(name: string, value: string) {
    const file = files.find(item => item.name === name);
    const from = latest.current;
    if (!from || from.stale || saving.current || !file) return;
    const others = from.tabs.filter(tab => tab.name !== name);
    keep(value === lines(file.content) ? others : [...others, { name, saved: file.content, draft: value }], name);
  }

  function discard(name?: string) {
    const from = latest.current;
    if (!from || saving.current) return;
    const tabs = name === undefined ? [] : from.tabs.filter(tab => tab.name !== name);
    if (name === undefined) latest.current = { ...from, base: captureCodeEditBase(useStore.getState()) ?? from.base, stale: false };
    keep(tabs, tabs[0]?.name ?? null);
  }

  async function save() {
    const from = latest.current;
    const dirty = from?.tabs.filter(isDirty) ?? [];
    if (!from || saving.current || from.stale) return;
    const store = useStore.getState();
    useStore.setState({ edEditing: false });
    if (!dirty.length) return;
    const scope = persistenceScope();
    saving.current = true;
    try {
      let saved: boolean;
      if (dirty.length === 1) {
        store.setEdFile(dirty[0].name);
        saved = await store.saveEdFile(dirty[0].draft, from.base);
      } else saved = await store.applyStagedFiles(dirty.map(tab => ({ path: tab.name, content: tab.draft, action: 'modify' as const })), from.base);
      // Without a confirmed write the draft stays with the original version.
      if (saved) await clearCodeDraft(scope, from.base);
    } finally { saving.current = false; }
  }

  return {
    ready: current !== null, stale: current?.stale ?? false, error: current?.error ?? '',
    dirty: current?.tabs.filter(isDirty) ?? [], edit, discard, save,
  };
}

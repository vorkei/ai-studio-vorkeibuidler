import { errorKind } from '../../../shared/errorKind';
import { checkpoint } from '../../services/persistence/recovery';
import { persistenceScope } from '../../services/persistence/db';
import {
  deleteCloudSnapshot,
  loadCloudSnapshotBody,
  updateCloudSnapshotPin,
  updateCloudSnapshotPrompt,
} from '../../services/persistence/cloudStore';
import { MAX_VERSION_NOTE_LENGTH } from '../../../shared/contracts';
import { versionFiles, type VersionBody } from '../../services/persistence/versionBody';
import { formatCount, now, uid } from '../../lib/utils';
import { withLoadedBody } from './content';
import type { Snapshot, VersionsSlice, Slice, Store } from './types';

const nextVersion = (snapshots: Snapshot[]) => Math.max(0, ...snapshots.map(item => item.v)) + 1;

/**
 * Reads the code of a version from the cloud. Null means that the cloud does not have it, undefined
 * that there is nothing to do: no account, another project was opened, or the person knows of the error.
 */
async function loadBody(
  set: Store['setState'],
  get: Store['getState'],
  id: string,
): Promise<VersionBody | null | undefined> {
  const { kind, userId, epoch } = persistenceScope();
  const { projectId } = get();
  if (kind !== 'account' || !userId) return undefined;

  set({ loadingSnapshotBodyId: id });
  try {
    const body = await loadCloudSnapshotBody(userId, projectId, id);
    return persistenceScope().epoch === epoch && get().projectId === projectId ? body : undefined;
  } catch (err) {
    console.warn('Načítanie tela snímky zlyhalo:', errorKind(err));
    get().toast('Verziu sa nepodarilo načítať z cloudu.', 'warn');
    return undefined;
  } finally {
    if (get().loadingSnapshotBodyId === id) set({ loadingSnapshotBodyId: null });
  }
}

export const createVersionsSlice: Slice<VersionsSlice> = (set, get) => ({
  snapshots: [],
  vfs: {},
  liveHtml: null,
  liveId: null,
  viewing: null,
  loadingSnapshotBodyId: null,
  lostParts: null,

  createSnapshot: (kind, prompt, html) => {
    const s = get();
    const live = s.snapshots.find(item => item.id === s.liveId);
    // A new page keeps the other files of the version it continues from.
    const otherFiles = live ? (s.vfs[live.id] ?? versionFiles(live)).filter(f => f.name !== 'index.html') : [];
    const snap: Snapshot = {
      id: uid(),
      parentId: s.liveId,
      v: nextVersion(s.snapshots),
      prompt,
      kind,
      time: now(),
      html,
      sourceFiles: JSON.stringify([...versionFiles({ html }), ...otherFiles]),
    };
    set({ snapshots: [...s.snapshots, snap] });
    return snap;
  },

  dismissLostParts: () => set({ lostParts: null }),

  showVersion: snapshot =>
    set(state => ({
      liveHtml: snapshot.html,
      liveId: snapshot.id,
      viewing: null,
      vfs: { ...state.vfs, [snapshot.id]: versionFiles(snapshot) },
      tab: 'preview',
    })),

  manualSnapshot: () => {
    const s = get();
    if (!s.liveHtml) {
      get().toast('Najprv vytvor návrh projektu.', 'warn');
      return;
    }
    const snap = get().createSnapshot('manual', 'Ručný bod uloženia', s.liveHtml);
    const files = versionFiles(snap);
    set(state => ({
      liveId: snap.id,
      viewing: null,
      vfs: { ...state.vfs, [snap.id]: files },
    }));
    void get().persistNow();
    get().toast(`Verzia v${snap.v} uložená`, 'ok');
  },

  saveEditedCode: (html, promptNote, customFiles) => {
    const s = get();
    const trimmed = html ?? '';
    if (!trimmed.trim()) {
      get().toast('Kód nemôže byť prázdny.', 'warn');
      return null;
    }
    const note = promptNote?.trim() || 'Ručná úprava kódu';
    if (note.length > MAX_VERSION_NOTE_LENGTH) {
      get().toast(`Poznámka k verzii môže mať najviac ${formatCount(MAX_VERSION_NOTE_LENGTH)} znakov.`, 'warn');
      return null;
    }
    const baseKind =
      s.viewing?.kind ??
      s.snapshots.find(item => item.id === s.liveId)?.kind ??
      'manual';
    const files = customFiles && customFiles.length > 0
      ? customFiles.map(f => ({ ...f, modified: false }))
      : versionFiles({ html: trimmed });
    const snap: Snapshot = {
      id: uid(),
      parentId: s.viewing?.id ?? s.liveId,
      v: nextVersion(s.snapshots),
      prompt: note,
      kind: baseKind,
      time: now(),
      html: trimmed,
      sourceFiles: JSON.stringify(files),
    };
    set(state => ({
      snapshots: [...state.snapshots, snap],
      liveId: snap.id,
      liveHtml: trimmed,
      viewing: null,
      vfs: { ...state.vfs, [snap.id]: files },
      saveStatus: 'dirty',
    }));
    void get().persistNow();
    get().toast(`Uložená nová verzia v${snap.v}`, 'ok');
    return snap;
  },

  viewSnapshot: id => {
    const snap = get().snapshots.find(item => item.id === id);
    if (!snap) return;
    set({ viewing: snap, tab: 'preview' });
    void get().loadSnapshotBodyIfMissing(id);
  },

  backToLive: () => set({ viewing: null }),

  restoreSnapshot: id => {
    const snap = get().snapshots.find(item => item.id === id);
    if (!snap) return;

    const applyRestore = (body: VersionBody) => {
      set(state => ({
        ...withLoadedBody(state, id, body),
        liveId: snap.id,
        liveHtml: body.html,
        viewing: null,
      }));
      void get().persistNow();
      get().toast(`Obnovená verzia v${snap.v}`, 'ok');
    };

    if (snap.html) {
      applyRestore({ html: snap.html, sourceFiles: snap.sourceFiles });
      return;
    }

    void loadBody(set, get, id).then(body => {
      if (body) applyRestore(body);
      else if (body === null) get().toast('Obsah tejto verzie sa v cloude nenašiel.', 'warn');
    });
  },

  loadSnapshotBodyIfMissing: async id => {
    const snap = get().snapshots.find(item => item.id === id);
    if (!snap) return null;
    if (snap.html) return snap.html;
    const body = await loadBody(set, get, id);
    if (!body) return null;
    set(state => withLoadedBody(state, id, body));
    return body.html;
  },

  pinSnapshot: id => {
    const target = get().snapshots.find(item => item.id === id);
    if (!target) return;
    const nextPinned = !target.pinned;
    set(state => ({
      snapshots: state.snapshots.map(item => (item.id === id ? { ...item, pinned: nextPinned } : item)),
    }));
    const scope = persistenceScope();
    if (scope.kind === 'account' && scope.userId) {
      // Targeted single-field update on compact metadata doc (never rewrites project or HTML body).
      void updateCloudSnapshotPin(scope.userId, get().projectId, id, nextPinned).catch(err => {
        console.warn('Aktualizácia pripnutia v cloude zlyhala:', errorKind(err));
        set(state => ({
          snapshots: state.snapshots.map(item => (item.id === id ? { ...item, pinned: !nextPinned } : item)),
        }));
        get().toast('Zmenu pripnutia sa nepodarilo uložiť do cloudu.', 'warn');
      });
      checkpoint(get());
      return;
    }
    set({ saveStatus: 'dirty' });
    void get().persistNow();
  },

  renameSnapshotPrompt: (id, nextPrompt) => {
    const target = get().snapshots.find(item => item.id === id);
    if (!target) return;
    const trimmed = nextPrompt.trim();
    if (!trimmed || trimmed === target.prompt) return;
    const prevPrompt = target.prompt;
    set(state => ({
      snapshots: state.snapshots.map(item => (item.id === id ? { ...item, prompt: trimmed } : item)),
      viewing: state.viewing?.id === id ? { ...state.viewing, prompt: trimmed } : state.viewing,
    }));
    const scope = persistenceScope();
    if (scope.kind === 'account' && scope.userId) {
      void updateCloudSnapshotPrompt(scope.userId, get().projectId, id, trimmed)
        .then(() => {
          get().toast('Popis verzie upravený', 'ok');
        })
        .catch(err => {
          console.warn('Premenovanie verzie v cloude zlyhalo:', errorKind(err));
          set(state => ({
            snapshots: state.snapshots.map(item =>
              item.id === id ? { ...item, prompt: prevPrompt } : item,
            ),
            viewing:
              state.viewing?.id === id ? { ...state.viewing, prompt: prevPrompt } : state.viewing,
          }));
          get().toast('Popis verzie sa nepodarilo uložiť do cloudu.', 'warn');
        });
      checkpoint(get());
      return;
    }
    set({ saveStatus: 'dirty' });
    void get().persistNow();
    get().toast('Popis verzie upravený', 'ok');
  },

  deleteSnapshot: async id => {
    const s = get();
    if (id === s.liveId) {
      get().toast('Aktívnu verziu nemožno odstrániť.', 'warn');
      return false;
    }
    const target = s.snapshots.find(item => item.id === id);
    if (!target) return false;

    const prevSnapshots = s.snapshots;
    const prevVfs = s.vfs;
    const prevViewing = s.viewing;
    const nextVfs = { ...s.vfs };
    delete nextVfs[id];

    set({
      snapshots: s.snapshots.filter(item => item.id !== id),
      vfs: nextVfs,
      viewing: s.viewing?.id === id ? null : s.viewing,
    });

    const scope = persistenceScope();
    if (scope.kind === 'account' && scope.userId) {
      try {
        await deleteCloudSnapshot(scope.userId, s.projectId, id);
        checkpoint(get());
        get().toast(`Verzia v${target.v} odstránená`, 'ok');
        return true;
      } catch (err) {
        console.warn('Odstránenie verzie z cloudu zlyhalo:', errorKind(err));
        set({
          snapshots: prevSnapshots,
          vfs: prevVfs,
          viewing: prevViewing,
        });
        get().toast('Verziu sa nepodarilo odstrániť z cloudu.', 'err');
        return false;
      }
    }

    set({ saveStatus: 'dirty' });
    const ok = await get().persistNow();
    if (ok) get().toast(`Verzia v${target.v} odstránená`, 'ok');
    return ok;
  },

  edSnap: () => {
    const s = get();
    if (s.viewing) return s.viewing;
    return s.snapshots.find(item => item.id === s.liveId) ?? s.snapshots[s.snapshots.length - 1] ?? null;
  },
});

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
import type { Snapshot, VersionsSlice, Slice } from './types';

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
      v: Math.max(0, ...s.snapshots.map(item => item.v)) + 1,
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
      v: Math.max(0, ...s.snapshots.map(item => item.v)) + 1,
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
    if (snap.html) return;

    const scope = persistenceScope();
    const projectId = get().projectId;
    const epoch = scope.epoch;
    if (scope.kind !== 'account' || !scope.userId) return;

    set({ loadingSnapshotBodyId: id });
    void loadCloudSnapshotBody(scope.userId, projectId, id)
      .then(body => {
        if (persistenceScope().epoch !== epoch || get().projectId !== projectId || !body) return;
        set(state => withLoadedBody(state, id, body));
      })
      .catch(err => {
        console.warn('Načítanie tela snímky zlyhalo:', errorKind(err));
        get().toast('Verziu sa nepodarilo načítať z cloudu.', 'warn');
      })
      .finally(() => {
        if (get().loadingSnapshotBodyId === id) {
          set({ loadingSnapshotBodyId: null });
        }
      });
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

    const scope = persistenceScope();
    const projectId = get().projectId;
    const epoch = scope.epoch;
    if (scope.kind !== 'account' || !scope.userId) return;

    set({ loadingSnapshotBodyId: id });
    void loadCloudSnapshotBody(scope.userId, projectId, id)
      .then(body => {
        if (persistenceScope().epoch !== epoch || get().projectId !== projectId) return;
        if (!body) {
          get().toast('Obsah tejto verzie sa v cloude nenašiel.', 'warn');
          return;
        }
        applyRestore(body);
      })
      .catch(err => {
        console.warn('Obnova tela snímky zlyhala:', errorKind(err));
        get().toast('Verziu sa nepodarilo načítať z cloudu.', 'warn');
      })
      .finally(() => {
        if (get().loadingSnapshotBodyId === id) {
          set({ loadingSnapshotBodyId: null });
        }
      });
  },

  loadSnapshotBodyIfMissing: async id => {
    const snap = get().snapshots.find(item => item.id === id);
    if (!snap) return null;
    if (snap.html) return snap.html;

    const scope = persistenceScope();
    const projectId = get().projectId;
    const epoch = scope.epoch;
    if (scope.kind !== 'account' || !scope.userId) return null;

    set({ loadingSnapshotBodyId: id });
    try {
      const body = await loadCloudSnapshotBody(scope.userId, projectId, id);
      if (persistenceScope().epoch !== epoch || get().projectId !== projectId || !body) return null;
      set(state => withLoadedBody(state, id, body));
      return body.html;
    } catch (err) {
      console.warn('Načítanie tela snímky zlyhalo:', errorKind(err));
      get().toast('Verziu sa nepodarilo načítať z cloudu.', 'warn');
      return null;
    } finally {
      if (get().loadingSnapshotBodyId === id) {
        set({ loadingSnapshotBodyId: null });
      }
    }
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

  currentHtml: () => {
    const s = get();
    return s.viewing ? s.viewing.html : s.liveHtml;
  },

  edSnap: () => {
    const s = get();
    if (s.viewing) return s.viewing;
    return s.snapshots.find(item => item.id === s.liveId) ?? s.snapshots[s.snapshots.length - 1] ?? null;
  },
});

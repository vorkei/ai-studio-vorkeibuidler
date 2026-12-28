import { create } from 'zustand';
import {
  checkpoint,
  discardOwnJournal,
  findRecovery,
  forget,
  isRecoveryOwnedByCurrentScope,
  type Recovery,
} from '../services/persistence/recovery';
import {
  persistenceScope,
} from '../services/persistence/db';
import {
  nextRevision,
  persistProjectState,
  restoreWorkspace,
} from '../services/persistence/projectStore';
import {
  loadCloudHomeDraft,
  loadCloudProjectBundle,
  loadCloudProjects,
  saveCloudHomeDraft,
  saveCloudProjectBundle,
  updateCloudSnapshotPin,
} from '../services/persistence/cloudStore';
import {
  buildDashboard,
  buildKanban,
  buildSaas,
  buildSettings,
  detectKind,
  KIND_INFO,
  type AppKind,
} from '../lib/templates';
import { filesFor, type VfsFile } from '../lib/vfs/filesFor';
import { now, uid } from '../lib/utils';

export interface Message {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  done?: boolean;
}

export interface Snapshot {
  id: string;
  v: number;
  prompt: string;
  kind: string;
  time: string;
  html: string;
  pinned?: boolean;
  msg?: string;
  sourceFiles?: string;
  parentId?: string | null;
}

export interface ConsoleEntry {
  t: string;
  txt: string;
  cls: string;
}

export interface ToastItem {
  id: string;
  msg: string;
  kind: string;
}

export interface AppState {
  /* Core navigation & workspace */
  mode: 'home' | 'work' | 'editor' | 'v0pack';
  mview: 'chat' | 'canvas';
  tab: 'preview' | 'code' | 'console' | 'diff';
  edTab: 'preview' | 'files' | 'history' | 'blueprints';
  model: string;
  isPublic: boolean;
  projectId: string;
  projectTitle: string;
  titleEditing: boolean;
  promptDraft: string;
  workspaceEpoch: number;

  /* Content & history */
  messages: Message[];
  snapshots: Snapshot[];
  vfs: Record<string, VfsFile[]>;
  liveHtml: string | null;
  liveId: string | null;
  viewing: Snapshot | null;
  generating: boolean;
  console: ConsoleEntry[];
  toasts: ToastItem[];

  /* Persistence & recovery */
  localVersion: number | null;
  lastSavedAt: number | null;
  lastDraftSavedAt: number | null;
  saveStatus: 'dirty' | 'saving' | 'local' | 'server' | 'error' | 'conflict';
  recovery: Recovery | null;
  autoRestoredDraft: { scopeName: string; savedAt: number; length: number } | null;
  legacyKeyScrubbed: boolean;

  /* UI menus & panels */
  settingsOpen: boolean;
  mobileSidebarOpen: boolean;

  /* Actions */
  setMode: (m: AppState['mode']) => void;
  setMview: (v: AppState['mview']) => void;
  setTab: (t: AppState['tab']) => void;
  setEdTab: (t: AppState['edTab']) => void;
  setModel: (m: string) => void;
  togglePublic: () => void;
  setTitle: (title: string) => void;
  setTitleEditing: (editing: boolean) => void;
  setPromptDraft: (text: string) => void;
  setSettingsOpen: (open: boolean) => void;
  setMobileSidebarOpen: (open: boolean) => void;
  setLegacyKeyScrubbed: (scrubbed: boolean) => void;

  goHome: () => void;
  goEditor: () => void;
  goV0Pack: () => void;
  newProject: () => void;
  addMsg: (role: Message['role'], text: string, extra?: Partial<Message>) => Message;
  log: (txt: string, cls?: string) => void;
  toast: (msg: string, kind?: string) => void;
  dismissToast: (id: string) => void;

  generate: (prompt: string, kindOverride?: AppKind) => void;
  createSnapshot: (kind: string, prompt: string, html: string) => Snapshot;
  manualSnapshot: () => void;
  viewSnapshot: (id: string) => void;
  backToLive: () => void;
  restoreSnapshot: (id: string) => void;
  pinSnapshot: (id: string) => void;

  restoreFromDb: (requestedId?: string) => Promise<void>;
  persistNow: () => Promise<boolean>;
  recoverDraft: (options?: { force?: boolean; preserveCurrentAsCopy?: boolean }) => {
    ok: boolean;
    reason?: 'none' | 'foreign_scope' | 'would_overwrite';
  };
  dismissRecovery: () => void;
  dismissAutoRestoredBanner: () => void;
  saveLocalCopy: () => Promise<boolean>;

  currentHtml: () => string | null;
  edSnap: () => Snapshot | null;
}

const generationTimers: number[] = [];
const pendingWrites = new Map<string, Promise<boolean>>();
let cloudDraftTimer: number | null = null;

function cancelCloudDraftTimer(): void {
  if (cloudDraftTimer !== null) {
    window.clearTimeout(cloudDraftTimer);
    cloudDraftTimer = null;
  }
}

export function isPureHomePromptDraft(rec: Recovery | null): rec is Recovery {
  return (
    !!rec &&
    !!rec.promptDraft.trim() &&
    !rec.changes?.snapshots?.length &&
    !rec.changes?.messages?.length &&
    rec.projectTitle === 'Nový projekt'
  );
}

export function isRedundantRecovery(
  recovery: Recovery | null,
  promptDraft: string,
  projectTitle: string,
): boolean {
  return (
    !!recovery &&
    recovery.promptDraft === promptDraft &&
    !recovery.changes?.snapshots?.length &&
    !recovery.changes?.messages?.length &&
    recovery.projectTitle === projectTitle
  );
}

export interface RecoveryOverwriteInfo {
  wouldOverwrite: boolean;
  hasPromptConflict: boolean;
  hasProjectConflict: boolean;
  currentPromptPreview: string;
  currentProjectTitle: string;
  currentSnapshotsCount: number;
}

export function getRecoveryOverwriteInfo(state: {
  recovery: Recovery | null;
  promptDraft: string;
  projectTitle: string;
  snapshots: Snapshot[];
  messages: Message[];
  projectId: string;
}): RecoveryOverwriteInfo {
  const rec = state.recovery;
  if (!rec) {
    return {
      wouldOverwrite: false,
      hasPromptConflict: false,
      hasProjectConflict: false,
      currentPromptPreview: '',
      currentProjectTitle: state.projectTitle,
      currentSnapshotsCount: state.snapshots.length,
    };
  }
  const currentPrompt = state.promptDraft.trim();
  const hasPromptConflict = currentPrompt.length > 0 && currentPrompt !== rec.promptDraft.trim();
  const hasProjectWork = state.snapshots.length > 0 || state.messages.length > 0 || state.projectTitle !== 'Nový projekt';
  const hasProjectConflict = hasProjectWork && rec.projectId !== state.projectId;
  return {
    wouldOverwrite: hasPromptConflict || hasProjectConflict,
    hasPromptConflict,
    hasProjectConflict,
    currentPromptPreview:
      currentPrompt.length > 100 ? currentPrompt.slice(0, 100) + '…' : currentPrompt,
    currentProjectTitle: state.projectTitle,
    currentSnapshotsCount: state.snapshots.length,
  };
}

export const useStore = create<AppState>((set, get) => ({
  mode: 'home',
  mview: 'chat',
  tab: 'preview',
  edTab: 'preview',
  model: 'Instant Draft',
  isPublic: false,
  projectId: 'prj_' + uid(),
  projectTitle: 'Nový projekt',
  titleEditing: false,
  promptDraft: '',
  workspaceEpoch: persistenceScope().epoch,

  messages: [],
  snapshots: [],
  vfs: {},
  liveHtml: null,
  liveId: null,
  viewing: null,
  generating: false,
  console: [],
  toasts: [],

  localVersion: null,
  lastSavedAt: null,
  lastDraftSavedAt: null,
  saveStatus: 'local',
  recovery: null,
  autoRestoredDraft: null,
  legacyKeyScrubbed: false,

  settingsOpen: false,
  mobileSidebarOpen: false,

  setMode: m => {
    if (typeof document !== 'undefined') document.body.dataset.mode = m;
    set({ mode: m });
  },
  setMview: v => {
    if (typeof document !== 'undefined') document.body.dataset.view = v;
    set({ mview: v });
  },
  setTab: tab => set({ tab }),
  setEdTab: edTab => set({ edTab }),
  setModel: model => set({ model }),
  togglePublic: () => {
    set(state => ({ isPublic: !state.isPublic }));
    const s = get();
    checkpoint(s, s.saveStatus !== 'local' && s.saveStatus !== 'server', true);
  },
  setTitle: title => {
    set({ projectTitle: title, saveStatus: 'dirty' });
    const saved = checkpoint(get(), true, true);
    if (saved) set({ lastDraftSavedAt: Date.now() });
  },
  setTitleEditing: titleEditing => set({ titleEditing }),

  setPromptDraft: promptDraft => {
    set({
      promptDraft,
      ...(promptDraft.trim() ? {} : { autoRestoredDraft: null }),
    });
    const s = get();
    const ok = checkpoint(s, s.saveStatus !== 'local' && s.saveStatus !== 'server', true);
    if (ok) {
      set({ lastDraftSavedAt: promptDraft.trim() ? Date.now() : null });
    }
    const scope = persistenceScope();
    if (scope.kind === 'account' && scope.userId && s.snapshots.length === 0 && s.messages.length === 0) {
      const uidForWrite = scope.userId;
      const epochForWrite = scope.epoch;
      const draftProjectId = s.projectId;
      const draftProjectTitle = s.projectTitle;
      cancelCloudDraftTimer();
      const delayMs = promptDraft.trim() ? 1500 : 400;
      cloudDraftTimer = window.setTimeout(() => {
        cloudDraftTimer = null;
        const currentScope = persistenceScope();
        if (currentScope.epoch !== epochForWrite || currentScope.userId !== uidForWrite) return;
        void saveCloudHomeDraft(uidForWrite, {
          projectId: draftProjectId,
          projectTitle: draftProjectTitle,
          promptDraft,
        }).catch(err => {
          console.warn('Synchronizácia Home konceptu do cloudu zlyhala:', err);
        });
      }, delayMs);
    }
  },

  setSettingsOpen: settingsOpen => set({ settingsOpen }),
  setMobileSidebarOpen: mobileSidebarOpen => set({ mobileSidebarOpen }),
  setLegacyKeyScrubbed: legacyKeyScrubbed => set({ legacyKeyScrubbed }),

  goHome: () => {
    if (typeof document !== 'undefined') document.body.dataset.mode = 'home';
    set({ mode: 'home', mobileSidebarOpen: false });
  },
  goEditor: () => {
    if (typeof document !== 'undefined') document.body.dataset.mode = 'editor';
    set({ mode: 'editor', mobileSidebarOpen: false });
  },
  goV0Pack: () => {
    if (typeof document !== 'undefined') document.body.dataset.mode = 'v0pack';
    set({ mode: 'v0pack', mobileSidebarOpen: false });
  },

  newProject: () => {
    cancelCloudDraftTimer();
    for (const timer of generationTimers.splice(0)) {
      window.clearTimeout(timer);
    }
    set({
      localVersion: null,
      lastSavedAt: null,
      lastDraftSavedAt: null,
      saveStatus: 'local',
      recovery: null,
      autoRestoredDraft: null,
      workspaceEpoch: persistenceScope().epoch,
      messages: [],
      snapshots: [],
      vfs: {},
      liveHtml: null,
      liveId: null,
      viewing: null,
      projectTitle: 'Nový projekt',
      projectId: 'prj_' + uid(),
      promptDraft: '',
      generating: false,
      titleEditing: false,
      tab: 'preview',
      edTab: 'preview',
    });
  },

  addMsg: (role, text, extra) => {
    const msg: Message = { id: uid(), role, text, done: true, ...extra };
    set(state => ({ messages: [...state.messages, msg] }));
    return msg;
  },

  log: (txt, cls = 'info') => {
    set(state => ({
      console: [...state.console.slice(-99), { t: now(), txt, cls }],
    }));
  },

  toast: (msg, kind = 'ok') => {
    const id = uid();
    set(state => ({ toasts: [...state.toasts, { id, msg, kind }] }));
    window.setTimeout(() => get().dismissToast(id), 2800);
  },

  dismissToast: id => set(state => ({ toasts: state.toasts.filter(item => item.id !== id) })),

  generate: (prompt, kindOverride) => {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      get().toast('Bez pripojenia je generovanie vypnuté.', 'warn');
      return;
    }
    const text = prompt.trim();
    if (!text || get().generating) return;

    const kind =
      kindOverride && KIND_INFO[kindOverride]
        ? { kind: kindOverride, ...KIND_INFO[kindOverride] }
        : detectKind(text);

    const prevProjectId = get().projectId;
    cancelCloudDraftTimer();
    discardOwnJournal(prevProjectId);
    const scope = persistenceScope();
    if (scope.kind === 'account' && scope.userId) {
      void saveCloudHomeDraft(scope.userId, {
        projectId: prevProjectId,
        projectTitle: 'Nový projekt',
        promptDraft: '',
      }).catch(() => {});
    }

    get().addMsg('user', text);
    set({ generating: true, mode: 'work', promptDraft: '', autoRestoredDraft: null });
    if (typeof document !== 'undefined') document.body.dataset.mode = 'work';
    get().log(`Prijaté zadanie: ${kind.name}`, 'info');

    const timer = window.setTimeout(() => {
      const builder =
        kind.kind === 'kanban'
          ? buildKanban
          : kind.kind === 'dashboard'
            ? buildDashboard
            : kind.kind === 'settings'
              ? buildSettings
              : buildSaas;
      const html = builder(text);
      const snap = get().createSnapshot(kind.kind, text, html);
      const files = filesFor({ kind: kind.kind, html });
      get().addMsg(
        'assistant',
        `Hotovo. Pripravil som návrh „${kind.name}“ ako verziu v${snap.v} pre tvoj účet.`,
      );
      set(state => ({
        generating: false,
        liveHtml: html,
        liveId: snap.id,
        viewing: null,
        vfs: { ...state.vfs, [snap.id]: files },
        tab: 'preview',
        projectTitle: state.projectTitle === 'Nový projekt' ? kind.name : state.projectTitle,
      }));
      void get().persistNow();
      get().toast(`Verzia v${snap.v} pripravená`, 'ok');
    }, 520);
    generationTimers.push(timer);
  },

  createSnapshot: (kind, prompt, html) => {
    const s = get();
    const snap: Snapshot = {
      id: uid(),
      parentId: s.liveId,
      v: Math.max(0, ...s.snapshots.map(item => item.v)) + 1,
      prompt,
      kind,
      time: now(),
      html,
      sourceFiles: JSON.stringify(filesFor({ kind, html })),
    };
    set({ snapshots: [...s.snapshots, snap] });
    return snap;
  },

  manualSnapshot: () => {
    const s = get();
    if (!s.liveHtml) {
      get().toast('Najprv vytvor návrh projektu.', 'warn');
      return;
    }
    const snap = get().createSnapshot('manual', 'Ručný bod uloženia', s.liveHtml);
    const files = filesFor({ kind: snap.kind, html: snap.html });
    set(state => ({
      liveId: snap.id,
      viewing: null,
      vfs: { ...state.vfs, [snap.id]: files },
    }));
    void get().persistNow();
    get().toast(`Verzia v${snap.v} uložená`, 'ok');
  },

  viewSnapshot: id => {
    const snap = get().snapshots.find(item => item.id === id);
    if (!snap) return;
    set({ viewing: snap, tab: 'preview' });
  },

  backToLive: () => set({ viewing: null }),

  restoreSnapshot: id => {
    const snap = get().snapshots.find(item => item.id === id);
    if (!snap) return;
    set({ liveId: snap.id, liveHtml: snap.html, viewing: null });
    void get().persistNow();
    get().toast(`Obnovená verzia v${snap.v}`, 'ok');
  },

  pinSnapshot: id => {
    const target = get().snapshots.find(item => item.id === id);
    if (!target) return;
    const nextPinned = !target.pinned;
    set(state => ({
      saveStatus: 'dirty',
      snapshots: state.snapshots.map(item => (item.id === id ? { ...item, pinned: nextPinned } : item)),
    }));
    const scope = persistenceScope();
    if (scope.kind === 'account' && scope.userId) {
      void updateCloudSnapshotPin(scope.userId, get().projectId, id, nextPinned).catch(err => {
        console.warn('Aktualizácia pripnutia v cloude zlyhala:', err);
      });
    }
    void get().persistNow();
  },

  restoreFromDb: async requestedId => {
    const scope = persistenceScope();
    const epoch = scope.epoch;
    const projectId = get().projectId;

    // 1) Try Firebase Firestore cloud persistence first when signed into an account.
    if (scope.kind === 'account' && scope.userId) {
      const uidForRead = scope.userId;
      try {
        let targetProjectId = requestedId ?? null;
        let cloudDraft = null;

        if (!targetProjectId) {
          const [cloudProjects, fetchedDraft] = await Promise.all([
            loadCloudProjects(uidForRead),
            loadCloudHomeDraft(uidForRead),
          ]);
          if (persistenceScope().epoch !== epoch || get().projectId !== projectId) return;
          cloudDraft = fetchedDraft;
          targetProjectId = cloudProjects[0]?.id ?? null;
        }

        if (targetProjectId) {
          const bundle = await loadCloudProjectBundle(uidForRead, targetProjectId);
          if (persistenceScope().epoch !== epoch || get().projectId !== projectId) return;

          if (bundle.project) {
            const reload = requestedId === projectId && bundle.project.id === projectId;
            const promptDraft = reload ? get().promptDraft : '';
            const recovery = requestedId ? null : (findRecovery(bundle.project.id) ?? findRecovery());
            const snaps: Snapshot[] = bundle.snapshots.map(s => ({ ...s }));
            const live =
              snaps.find(s => s.id === bundle.project?.liveSnapshotId) ?? snaps[snaps.length - 1];
            const restoredVfs: Record<string, VfsFile[]> = {};
            for (const snapshot of snaps) {
              restoredVfs[snapshot.id] = filesFor(snapshot);
            }
            const restoredMessages: Message[] = bundle.messages.map(m => ({
              id: m.id,
              role: m.role,
              text: m.text,
              done: m.done,
            }));
            const autoRestorePureHomeDraft =
              !reload &&
              !live &&
              snaps.length === 0 &&
              restoredMessages.length === 0 &&
              bundle.project.title === 'Nový projekt' &&
              isPureHomePromptDraft(recovery);

            set({
              localVersion: bundle.project.updatedAt,
              lastSavedAt: bundle.project.updatedAt,
              lastDraftSavedAt: autoRestorePureHomeDraft
                ? recovery.savedAt
                : cloudDraft?.savedAt ?? null,
              saveStatus: 'server',
              recovery: autoRestorePureHomeDraft ? null : recovery,
              autoRestoredDraft: autoRestorePureHomeDraft
                ? {
                    scopeName: 'Firebase Cloud',
                    savedAt: recovery.savedAt ?? Date.now(),
                    length: recovery.promptDraft.trim().length,
                  }
                : null,
              promptDraft: autoRestorePureHomeDraft ? recovery.promptDraft : promptDraft,
              messages: restoredMessages,
              workspaceEpoch: epoch,
              snapshots: snaps,
              liveId: live?.id ?? null,
              liveHtml: live?.html ?? null,
              viewing: null,
              projectTitle: bundle.project.title,
              isPublic: autoRestorePureHomeDraft
                ? (recovery.changes?.isPublic ?? bundle.project.isPublic)
                : bundle.project.isPublic,
              vfs: restoredVfs,
              projectId: autoRestorePureHomeDraft ? recovery.projectId : bundle.project.id,
            });
            if (autoRestorePureHomeDraft) {
              forget(recovery.key, recovery.projectId);
              checkpoint(get(), true, false);
            }
            if (reload) checkpoint(get());
            get().setMode(live ? 'work' : 'home');
            return;
          }
        } else if (cloudDraft && cloudDraft.promptDraft.trim()) {
          set({
            projectId: cloudDraft.projectId,
            projectTitle: cloudDraft.projectTitle || 'Nový projekt',
            promptDraft: cloudDraft.promptDraft,
            lastDraftSavedAt: cloudDraft.savedAt,
            saveStatus: 'server',
            recovery: null,
            autoRestoredDraft: {
              scopeName: 'Firebase Cloud',
              savedAt: cloudDraft.savedAt,
              length: cloudDraft.promptDraft.trim().length,
            },
          });
          checkpoint(get(), false, false);
          get().setMode('home');
          return;
        }
      } catch (err) {
        console.warn('Cloud obnova zlyhala, prepínam na lokálny záložný režim:', err);
      }
    }

    // 2) Local recovery / IndexedDB fallback (also serves offline mode & non-account scopes).
    try {
      const restored = await restoreWorkspace(requestedId);
      if (persistenceScope().epoch !== epoch || get().projectId !== projectId) return;

      if (!restored.project) {
        const rec = requestedId ? null : findRecovery();
        if (isPureHomePromptDraft(rec)) {
          const savedAt = rec.savedAt ?? Date.now();
          set({
            projectId: rec.projectId,
            promptDraft: rec.promptDraft,
            isPublic: rec.changes?.isPublic ?? get().isPublic,
            lastDraftSavedAt: savedAt,
            saveStatus: 'local',
            recovery: null,
            autoRestoredDraft: {
              scopeName: persistenceScope().databaseName ?? 'lokálne',
              savedAt,
              length: rec.promptDraft.trim().length,
            },
          });
          forget(rec.key, rec.projectId);
          checkpoint(get(), true, false);
          return;
        }
        set({
          recovery: rec,
          autoRestoredDraft: null,
          lastSavedAt: null,
          saveStatus: rec ? 'dirty' : 'local',
        });
        return;
      }

      const reload = requestedId === projectId && restored.project.id === projectId;
      const promptDraft = reload ? get().promptDraft : '';
      const recovery = requestedId ? null : (findRecovery(restored.project.id) ?? findRecovery());
      const snaps: Snapshot[] = restored.snapshots.map(s => ({ ...s }));
      const live = snaps.find(s => s.id === restored.project?.liveSnapshotId) ?? snaps[snaps.length - 1];
      const restoredVfs: Record<string, VfsFile[]> = {};
      for (const snapshot of snaps) {
        if (snapshot.sourceFiles) {
          try {
            const parsed: unknown = JSON.parse(snapshot.sourceFiles);
            if (Array.isArray(parsed)) {
              restoredVfs[snapshot.id] = parsed as VfsFile[];
            }
          } catch {
            /* fallback below */
          }
        }
        if (!restoredVfs[snapshot.id]) {
          restoredVfs[snapshot.id] = filesFor(snapshot);
        }
      }
      if (live && restored.files.length) {
        restoredVfs[live.id] = restored.files.map(file => ({
          name: file.path,
          content: file.content,
          modified: false,
        }));
      }

      const restoredMessages: Message[] = (restored.project.conversation ?? []).map(turn => ({
        id: uid(),
        role: turn.role,
        text: turn.content,
        done: true,
      }));

      const autoRestorePureHomeDraft =
        !reload &&
        !live &&
        snaps.length === 0 &&
        restoredMessages.length === 0 &&
        restored.project.title === 'Nový projekt' &&
        isPureHomePromptDraft(recovery);

      set({
        localVersion: restored.project.updatedAt,
        lastSavedAt: restored.project.updatedAt,
        lastDraftSavedAt: autoRestorePureHomeDraft ? recovery.savedAt : null,
        saveStatus: 'local',
        recovery: autoRestorePureHomeDraft ? null : recovery,
        autoRestoredDraft: autoRestorePureHomeDraft
          ? {
              scopeName: persistenceScope().databaseName ?? 'lokálne',
              savedAt: recovery.savedAt ?? Date.now(),
              length: recovery.promptDraft.trim().length,
            }
          : null,
        promptDraft: autoRestorePureHomeDraft ? recovery.promptDraft : promptDraft,
        messages: restoredMessages,
        workspaceEpoch: epoch,
        snapshots: snaps,
        liveId: live?.id ?? null,
        liveHtml: live?.html ?? null,
        viewing: null,
        projectTitle: restored.project.title,
        isPublic: autoRestorePureHomeDraft
          ? (recovery.changes?.isPublic ?? restored.project.isPublic)
          : restored.project.isPublic,
        vfs: restoredVfs,
        projectId: autoRestorePureHomeDraft ? recovery.projectId : restored.project.id,
      });

      if (autoRestorePureHomeDraft) {
        forget(recovery.key, recovery.projectId);
        checkpoint(get(), true, false);
      }
      if (reload) checkpoint(get());
      if (live) {
        get().setMode('work');
      } else {
        get().setMode('home');
      }
    } catch {
      if (persistenceScope().epoch === epoch && get().projectId === projectId) {
        const rec = requestedId ? null : findRecovery();
        if (isPureHomePromptDraft(rec)) {
          const savedAt = rec.savedAt ?? Date.now();
          set({
            projectId: rec.projectId,
            promptDraft: rec.promptDraft,
            isPublic: rec.changes?.isPublic ?? get().isPublic,
            lastDraftSavedAt: savedAt,
            recovery: null,
            autoRestoredDraft: {
              scopeName: persistenceScope().databaseName ?? 'lokálne',
              savedAt,
              length: rec.promptDraft.trim().length,
            },
          });
          forget(rec.key, rec.projectId);
          checkpoint(get(), true, false);
        } else {
          set({ recovery: rec, saveStatus: 'error' });
        }
      }
    }
  },

  persistNow: async () => {
    const st = get();
    if (st.snapshots.length === 0 && st.messages.length === 0) {
      // Pure Home drafts live solely in the per-account recovery journal.
      const ok = checkpoint(st, st.saveStatus !== 'local' && st.saveStatus !== 'server', true);
      set({
        saveStatus: ok ? 'local' : 'error',
        lastDraftSavedAt: ok && st.promptDraft.trim() ? Date.now() : st.lastDraftSavedAt,
      });
      return ok;
    }

    const active = () => get().projectId === st.projectId && persistenceScope().epoch === st.workspaceEpoch;
    if (!active()) return false;

    const previous = pendingWrites.get(st.projectId);
    set({ saveStatus: 'saving' });
    checkpoint(st, true);

    const write = async (): Promise<boolean> => {
      if (previous) await previous;
      if (!active()) return false;

      const expectedVersion = previous ? get().localVersion : st.localVersion;
      const live = st.snapshots.find(item => item.id === st.liveId);
      const files = live ? (st.vfs[live.id] ?? filesFor(live)) : [];
      const savedAt = Math.max(Date.now(), (expectedVersion ?? 0) + 1);

      const err = await persistProjectState({
        expectedVersion,
        project: {
          id: st.projectId,
          title: st.projectTitle,
          createdAt: savedAt,
          updatedAt: savedAt,
          liveSnapshotId: st.liveId,
          publishedUrl: null,
          isPublic: st.isPublic,
          conversation: st.messages.map(m => ({ role: m.role, content: m.text })),
        },
        snapshots: st.snapshots.map(s => ({ ...s, projectId: st.projectId, pinned: !!s.pinned })),
        files: files.map(f => ({
          projectId: st.projectId,
          path: f.name,
          content: f.content,
          updatedAt: savedAt,
          revision: nextRevision(),
        })),
      });

      if (!active()) return false;
      const latest = pendingWrites.get(st.projectId) === task;

      if (err && latest) {
        set({ saveStatus: err.kind === 'conflict' ? 'conflict' : 'error' });
        get().toast(err.message, err.kind === 'conflict' ? 'warn' : 'err');
        return false;
      }

      if (!err) set({ localVersion: savedAt, lastSavedAt: savedAt });

      // Sync project, messages & snapshots to Firebase Firestore when signed in.
      const currentScope = persistenceScope();
      if (!err && currentScope.kind === 'account' && currentScope.userId) {
        try {
          const cloudResult = await saveCloudProjectBundle(currentScope.userId, {
            projectId: st.projectId,
            title: st.projectTitle,
            isPublic: st.isPublic,
            liveSnapshotId: st.liveId,
            messages: st.messages.map(m => ({
              id: m.id,
              role: m.role,
              text: m.text,
              done: Boolean(m.done ?? true),
            })),
            snapshots: st.snapshots.map(s => ({ ...s, projectId: st.projectId, pinned: !!s.pinned })),
          });
          if (!active()) return false;
          if (cloudResult.ok) {
            if (latest && get().saveStatus === 'saving') {
              set({ saveStatus: 'server', lastSavedAt: savedAt });
              checkpoint(get());
            }
            return true;
          }
          if (latest) {
            set({ saveStatus: 'local' });
            get().toast(cloudResult.message, 'warn');
          }
          return true;
        } catch (cloudErr) {
          console.warn('Cloud uloženie zlyhalo, kópia zostáva uložená lokálne:', cloudErr);
          if (active() && latest) {
            set({ saveStatus: 'local' });
            get().toast('Uložené lokálne — cloudová synchronizácia momentálne zlyhala.', 'warn');
          }
          return true;
        }
      }

      if (!err && latest && get().saveStatus === 'saving') {
        set({ saveStatus: 'local' });
        checkpoint(get());
      } else if (!err) {
        checkpoint(get(), true);
      }
      return !err;
    };

    const task = write();
    pendingWrites.set(st.projectId, task);
    try {
      return await task;
    } finally {
      if (pendingWrites.get(st.projectId) === task) pendingWrites.delete(st.projectId);
    }
  },

  dismissRecovery: () => {
    const s = get();
    const draft = s.recovery;
    if (draft) forget(draft.key);

    const sameDraftInInput =
      !!draft &&
      s.promptDraft === draft.promptDraft &&
      !s.snapshots.length &&
      !s.messages.length;

    if (sameDraftInInput) {
      cancelCloudDraftTimer();
      discardOwnJournal(s.projectId);
      const scope = persistenceScope();
      if (scope.kind === 'account' && scope.userId) {
        void saveCloudHomeDraft(scope.userId, {
          projectId: s.projectId,
          projectTitle: s.projectTitle,
          promptDraft: '',
        }).catch(() => {});
      }
      set({
        recovery: null,
        autoRestoredDraft: null,
        promptDraft: '',
        lastDraftSavedAt: null,
        saveStatus: 'local',
      });
      get().toast('Koncept bol zahodený', 'ok');
      return;
    }

    if (draft && !s.snapshots.length && !s.messages.length) {
      discardOwnJournal(draft.projectId);
    }
    set({ recovery: null });
    get().toast('Koncept bol zahodený', 'ok');
  },

  dismissAutoRestoredBanner: () => {
    set({ autoRestoredDraft: null });
  },

  recoverDraft: options => {
    const current = get();
    const draft = current.recovery;
    if (!draft) return { ok: false, reason: 'none' };

    // Defense-in-depth: refuse any record not strictly belonging to the active account scope.
    if (!isRecoveryOwnedByCurrentScope(draft)) {
      set({ recovery: null });
      get().toast('Návrh obnovy nepatrí aktuálnemu účtu a bol zablokovaný.', 'err');
      return { ok: false, reason: 'foreign_scope' };
    }

    const overwrite = getRecoveryOverwriteInfo(current);
    if (overwrite.wouldOverwrite && !options?.force) {
      return { ok: false, reason: 'would_overwrite' };
    }

    if (options?.preserveCurrentAsCopy && current.snapshots.length > 0) {
      const backupId = 'prj_' + uid();
      const backupTime = Date.now();
      const backupIds = new Map(current.snapshots.map(snap => [snap.id, uid()]));
      const backupSnaps = current.snapshots.map(snap => ({
        ...snap,
        id: backupIds.get(snap.id)!,
        projectId: backupId,
        parentId: snap.parentId ? (backupIds.get(snap.parentId) ?? null) : snap.parentId,
        pinned: !!snap.pinned,
      }));
      const liveBackup = current.snapshots.find(item => item.id === current.liveId);
      const backupFiles = liveBackup ? (current.vfs[liveBackup.id] ?? filesFor(liveBackup)) : [];
      void persistProjectState({
        expectedVersion: null,
        project: {
          id: backupId,
          title: `${current.projectTitle} (záloha)`,
          createdAt: backupTime,
          updatedAt: backupTime,
          liveSnapshotId: current.liveId ? (backupIds.get(current.liveId) ?? null) : null,
          publishedUrl: null,
          isPublic: false,
          conversation: current.messages.map(m => ({ role: m.role, content: m.text })),
        },
        snapshots: backupSnaps,
        files: backupFiles.map(f => ({
          projectId: backupId,
          path: f.name,
          content: f.content,
          updatedAt: backupTime,
          revision: nextRevision(),
        })),
      });
    }

    if (draft.changes) {
      if (draft.projectId !== get().projectId) get().newProject();
      set({
        projectId: draft.projectId,
        projectTitle: draft.projectTitle,
        snapshots: draft.changes.snapshots ?? [],
        messages: draft.changes.messages ?? [],
        liveId: draft.changes.liveId ?? null,
        liveHtml: draft.changes.liveHtml ?? null,
        isPublic: draft.changes.isPublic ?? get().isPublic,
        saveStatus: 'dirty',
        viewing: null,
      });
      if (draft.changes.liveId) {
        get().setMode('work');
      } else if (!(draft.changes.snapshots?.length) && !(draft.changes.messages?.length)) {
        get().setMode('home');
      }
    }

    if (draft.partial && draft.first && draft.projectId !== get().projectId) {
      get().newProject();
      set({ projectId: draft.projectId });
    }
    if (draft.partial && draft.projectId === get().projectId) {
      set({ projectTitle: draft.projectTitle, saveStatus: 'dirty' });
    }

    set({
      promptDraft: draft.promptDraft,
      lastDraftSavedAt: draft.savedAt ?? Date.now(),
      recovery: null,
      autoRestoredDraft: null,
    });
    if (checkpoint(get(), !!draft.changes || !!draft.partial)) {
      forget(draft.key, get().projectId);
    }
    if (draft.changes || draft.partial) {
      void get().persistNow();
    }
    get().toast('Rozpracovaná verzia bola obnovená', 'ok');
    return { ok: true };
  },

  saveLocalCopy: async () => {
    const s = get();
    const ids = new Map(s.snapshots.map(snap => [snap.id, uid()]));
    const projectId = 'prj_' + uid();
    const snapshots = s.snapshots.map(snap => ({
      ...snap,
      id: ids.get(snap.id)!,
      parentId: snap.parentId ? (ids.get(snap.parentId) ?? null) : snap.parentId,
    }));
    const vfs = Object.fromEntries([...ids].flatMap(([oldId, newId]) => (s.vfs[oldId] ? [[newId, s.vfs[oldId]]] : [])));
    set({
      projectId,
      snapshots,
      vfs,
      projectTitle: s.projectTitle + ' (kópia)',
      liveId: s.liveId ? (ids.get(s.liveId) ?? null) : null,
      viewing: null,
      localVersion: null,
      isPublic: false,
    });
    const ok = await get().persistNow();
    if (ok) {
      discardOwnJournal(s.projectId);
      get().toast('Kópia projektu bola uložená lokálne', 'ok');
    }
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
}));

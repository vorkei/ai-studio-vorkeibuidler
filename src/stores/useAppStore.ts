import { errorKind } from '../../shared/errorKind';
import { create } from 'zustand';
import {
  applyThoughtDeltaToSteps,
  attachCachedActivity,
  finalizeRunningSteps,
  saveProjectActivityMap,
} from '../services/persistence/activityCache';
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
  listDeletedHere,
  listPendingLocalProjects,
  loadAccountProjects,
  markCloudSynced,
  markDeletedElsewhere,
  markDeletedHere,
  nextRevision,
  persistProjectState,
  readLocalWorkspace,
  removeLocalProject,
  restoreWorkspace,
} from '../services/persistence/projectStore';
import {
  deleteCloudSnapshot,
  loadCloudHomeDraft,
  loadCloudProjectBundle,
  loadCloudSnapshotBody,
  loadCompleteCloudProject,
  loadOlderCloudMessages,
  loadOlderCloudSnapshots,
  saveCloudHomeDraft,
  deleteCloudProject,
  saveCloudProjectBundle,
  toCloudMeta,
  updateCloudSnapshotPin,
  updateCloudSnapshotPrompt,
  type FirestoreCursor,
} from '../services/persistence/cloudStore';
import {
  completeSnapshotBodies,
  mergeWorkspaces,
  settleWithin,
} from '../services/persistence/reconcile';
import { describeLostParts } from '../features/workspace/lostParts';
import type { PreviewIssue } from '../features/workspace/previewCheck';
import { checkNewVersion } from './versionCheckup';
import { readGenerateStream } from '../services/generateStream';
import { fetchWithIdToken } from '../services/auth';
import {
  detectKind,
  KIND_INFO,
  type AppKind,
} from '../lib/templates';
import {
  ApiErrorResponseSchema,
  MAX_ACTIVITY_STEPS_PER_MESSAGE,
  MAX_CURRENT_HTML_BYTES,
  MAX_MESSAGE_CONTENT_LENGTH,
  MAX_PROMPT_LENGTH,
  MAX_VERSION_NOTE_LENGTH,
  type ActivityStep,
  type AttachmentContract,
  type GenerationMode,
  type SubmitIntent,
} from '../../shared/contracts';
import { fileToBase64, type ComposerAttachment } from '../features/chat/attachments';
import { addWishes, conversationFor, decisionsMessage, decisionsOf } from '../features/chat/projectContext';
import { type VfsFile } from '../lib/vfs/filesFor';
import { nextSeq, sortMessages } from '../services/persistence/messageOrder';
import { versionFiles, type VersionBody } from '../services/persistence/versionBody';
import { formatCount, now, uid } from '../lib/utils';

export interface Message {
  id: string;
  role: 'user' | 'assistant' | 'system';
  text: string;
  done?: boolean;
  /** Position in the conversation; messages from older versions of the app have none. */
  seq?: number;
  /** The answer did not finish. It stays only on the screen: never saved and never sent to AI. */
  failed?: boolean;
  /** Client-only intent metadata (never written to Firestore messages doc). */
  intent?: SubmitIntent;
  /** Client-only activity timeline steps (never written to Firestore messages doc). */
  steps?: ActivityStep[];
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

export interface GenerateOptions {
  approvedPlan?: string;
  /** The question is already in the conversation. */
  retry?: boolean;
}

export interface AppState {
  /* Core navigation & workspace */
  mode: 'home' | 'work' | 'editor' | 'account';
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
  streamingPhase: 'idle' | 'text' | 'code';
  generationMode: GenerationMode;
  submitIntent: SubmitIntent;
  console: ConsoleEntry[];
  toasts: ToastItem[];

  /* Persistence & recovery */
  localVersion: number | null;
  lastSavedAt: number | null;
  lastDraftSavedAt: number | null;
  saveStatus: 'dirty' | 'saving' | 'local' | 'server' | 'error' | 'conflict';
  recovery: Recovery | null;
  autoRestoredDraft: { scopeName: string; savedAt: number; length: number } | null;
  hasMoreMessages: boolean;
  hasMoreSnapshots: boolean;
  loadingOlderMessages: boolean;
  loadingOlderSnapshots: boolean;
  loadingSnapshotBodyId: string | null;
  /** Saves the text typed in an open code editor as a version; null when nothing is unsaved. */
  saveOpenEditor: (() => boolean) | null;
  /** Faults that the automatic check found and AI did not repair. */
  checkup: { snapshotId: string; issues: PreviewIssue[] } | null;
  /** What the last edit dropped although nobody asked for it. */
  lostParts: { snapshotId: string; previousId: string; sentence: string } | null;
  dismissLostParts: () => void;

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

  goHome: () => void;
  goEditor: () => void;
  goAccount: () => void;
  newProject: () => void;
  /** Keeps what holds for the whole project; AI gets it with every request. */
  saveDecisions: (list: string) => void;
  addMsg: (role: Message['role'], text: string, extra?: Partial<Message>) => Message;
  log: (txt: string, cls?: string) => void;
  toast: (msg: string, kind?: string) => void;
  dismissToast: (id: string) => void;

  setGenerationMode: (mode: GenerationMode) => void;
  setSubmitIntent: (intent: SubmitIntent) => void;
  cancelGeneration: () => void;
  /** Returns false when the question was not accepted, so its text must stay in the form. */
  generate: (
    prompt: string,
    kindOverride?: AppKind,
    attachments?: ComposerAttachment[],
    intentOverride?: SubmitIntent,
    options?: GenerateOptions,
  ) => boolean;
  /** Sends the last question again after its answer failed or never came. */
  retryGeneration: () => void;
  /** Returns false when the project could not be deleted on this device. */
  deleteProject: (id: string) => Promise<boolean>;
  /** Starts from an empty project, so a template or a new idea never lands in the open one. */
  generateInNewProject: (prompt: string, kind?: AppKind, attachments?: ComposerAttachment[]) => Promise<void>;
  setSaveOpenEditor: (save: (() => boolean) | null) => void;
  createSnapshot: (kind: string, prompt: string, html: string) => Snapshot;
  /** Makes a new version from AI the live one and opens it. */
  showVersion: (snapshot: Snapshot) => void;
  manualSnapshot: () => void;
  saveEditedCode: (html: string, promptNote?: string, files?: VfsFile[]) => Snapshot | null;
  viewSnapshot: (id: string) => void;
  loadSnapshotBodyIfMissing: (id: string) => Promise<string | null>;
  backToLive: () => void;
  restoreSnapshot: (id: string) => void;
  pinSnapshot: (id: string) => void;
  renameSnapshotPrompt: (id: string, nextPrompt: string) => void;
  deleteSnapshot: (id: string) => Promise<boolean>;

  /** `startup` also offers work that was not saved before the page was closed. */
  restoreFromDb: (requestedId?: string, startup?: boolean) => Promise<void>;
  loadOlderMessages: () => Promise<void>;
  loadOlderSnapshots: () => Promise<void>;
  persistNow: () => Promise<boolean>;
  recoverDraft: (options?: { force?: boolean; preserveCurrentAsCopy?: boolean }) => {
    ok: boolean;
    reason?: 'none' | 'foreign_scope' | 'would_overwrite';
  };
  dismissRecovery: () => void;
  dismissAutoRestoredBanner: () => void;
  saveLocalCopy: () => Promise<boolean>;
  duplicateProject: () => Promise<boolean>;

  currentHtml: () => string | null;
  edSnap: () => Snapshot | null;
}

const GENERATION_MODE_LABELS: Record<GenerationMode, string> = {
  fast: 'Rýchly návrh',
  balanced: 'Vyvážený',
  deep: 'Detailný návrh',
};

export const SUBMIT_INTENT_STORAGE_KEY = 'vorkei_submit_intent';

const SUBMIT_INTENT_LABELS: Record<SubmitIntent, string> = {
  plan: 'Plánovať',
  code: 'Generovať kód',
  auto: 'Automaticky',
};

function readSavedSubmitIntent(): SubmitIntent {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return 'code';
    const raw = window.localStorage.getItem(SUBMIT_INTENT_STORAGE_KEY);
    if (raw === 'plan' || raw === 'code' || raw === 'auto') return raw;
  } catch {
    /* ignore storage access errors */
  }
  return 'code';
}

function writeSavedSubmitIntent(intent: SubmitIntent): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    window.localStorage.setItem(SUBMIT_INTENT_STORAGE_KEY, intent);
  } catch {
    /* ignore storage access errors */
  }
}

let activeGenerationAbort: AbortController | null = null;
let activeCheckup: AbortController | null = null;
/** Parts of the last question that are not in the conversation; needed to send it again. */
let lastRequest: {
  messageId: string;
  kind?: AppKind;
  intent: SubmitIntent;
  attachments: ComposerAttachment[];
  approvedPlan?: string;
} | null = null;
/** The question shown when the person approves a plan; the plan itself travels separately. */
export const BUILD_PLAN_PROMPT = 'Vytvor aplikáciu podľa schváleného plánu.';
const pendingWrites = new Map<string, Promise<boolean>>();
let cloudDraftTimer: number | null = null;
let cloudMessagesCursor: FirestoreCursor | null = null;
let cloudSnapshotsCursor: FirestoreCursor | null = null;
let clearHomeDraftOnNextSave = false;
let checkpointFailureWarned = false;
const cloudSyncPendingProjects = new Set<string>();
/** Projects deleted on another device; their copy here is not sent to the cloud. */
const deletedElsewhereProjects = new Set<string>();
let lastCloudProblem = '';

/** A cloud save that takes longer than this continues in the background. */
const CLOUD_SAVE_TIMEOUT_MS = 12_000;
/** Local part of the latest save; the next save waits for this, never for the network. */
const localWrites = new Map<string, Promise<void>>();
const cloudSavesInFlight = new Map<string, Promise<unknown>>();
let copyInProgress = false;

class CloudDeferredError extends Error {}

type CloudBundle = Parameters<typeof saveCloudProjectBundle>[1];
type CloudSaveResult = Awaited<ReturnType<typeof saveCloudProjectBundle>>;

/** Saves to the cloud without ever blocking local saves on a slow or missing connection. */
async function saveToCloud(
  userId: string,
  bundle: CloudBundle,
  onLateSuccess: () => void,
): Promise<CloudSaveResult> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    throw new CloudDeferredError('Zariadenie je bez pripojenia.');
  }
  const key = `${userId}:${bundle.projectId}`;
  // One save per project at a time: two parallel batches would write the same immutable documents.
  for (let running = cloudSavesInFlight.get(key); running; running = cloudSavesInFlight.get(key)) {
    if (!(await settleWithin(running.catch(() => {}), CLOUD_SAVE_TIMEOUT_MS)).done) {
      throw new CloudDeferredError('Predchádzajúce ukladanie do cloudu ešte beží.');
    }
  }
  const job = saveCloudProjectBundle(userId, bundle);
  cloudSavesInFlight.set(key, job);
  const release = () => {
    if (cloudSavesInFlight.get(key) === job) cloudSavesInFlight.delete(key);
  };
  job.then(release, release);
  const result = await settleWithin(job, CLOUD_SAVE_TIMEOUT_MS);
  if (result.done) return result.value;
  job.then(late => {
    if (late.ok) onLateSuccess();
  }).catch(() => {});
  throw new CloudDeferredError('Cloud neodpovedal včas.');
}

/** Rebuilds the file tree of each version that has a body. */
function buildVfs(snapshots: Snapshot[]): Record<string, VfsFile[]> {
  const vfs: Record<string, VfsFile[]> = {};
  for (const snapshot of snapshots) {
    if (snapshot.html) vfs[snapshot.id] = versionFiles(snapshot);
  }
  return vfs;
}

/** Puts a version body that was read from the cloud into the open project. */
export function withLoadedBody(state: AppState, id: string, body: VersionBody): Partial<AppState> {
  return {
    snapshots: state.snapshots.map(item => (item.id === id ? { ...item, ...body } : item)),
    vfs: { ...state.vfs, [id]: versionFiles(body) },
    viewing: state.viewing?.id === id ? { ...state.viewing, ...body } : state.viewing,
  };
}

/** Text typed in the editor becomes a version before the screen changes. False when that is not possible. */
function closeEditor({ saveOpenEditor }: AppState): boolean {
  return !saveOpenEditor || saveOpenEditor();
}

export function hasPendingCloudSync(projectId?: string): boolean {
  if (projectId) return cloudSyncPendingProjects.has(projectId);
  return cloudSyncPendingProjects.size > 0;
}

function promptTooLong(prompt: string): string | null {
  const { length } = prompt.trim();
  return length > MAX_PROMPT_LENGTH
    ? `Zadanie má ${formatCount(length)} znakov, najviac môže mať ${formatCount(MAX_PROMPT_LENGTH)}. Skráť ho alebo ho prilož ako súbor.`
    : null;
}

/** Messages worth keeping: an answer that is still coming or did not finish is not one of them. */
function finishedMessages(messages: Message[]): Message[] {
  return messages.filter(m => m.done !== false && !m.failed);
}

function resetCloudCursors(): void {
  cloudMessagesCursor = null;
  cloudSnapshotsCursor = null;
  clearHomeDraftOnNextSave = false;
  checkpointFailureWarned = false;
  cloudSyncPendingProjects.clear();
}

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
  model: GENERATION_MODE_LABELS.balanced,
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
  streamingPhase: 'idle',
  generationMode: 'balanced',
  submitIntent: readSavedSubmitIntent(),
  console: [],
  toasts: [],

  localVersion: null,
  lastSavedAt: null,
  lastDraftSavedAt: null,
  saveStatus: 'local',
  recovery: null,
  autoRestoredDraft: null,
  hasMoreMessages: false,
  hasMoreSnapshots: false,
  loadingOlderMessages: false,
  loadingOlderSnapshots: false,
  loadingSnapshotBodyId: null,
  saveOpenEditor: null,
  checkup: null,
  lostParts: null,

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
  setGenerationMode: mode => set({ generationMode: mode, model: GENERATION_MODE_LABELS[mode] }),
  setSubmitIntent: intent => {
    writeSavedSubmitIntent(intent);
    set({ submitIntent: intent });
  },
  cancelGeneration: () => {
    if (activeGenerationAbort) {
      activeGenerationAbort.abort();
    }
  },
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
          console.warn('Synchronizácia Home konceptu do cloudu zlyhala:', errorKind(err));
        });
      }, delayMs);
    }
  },

  setSaveOpenEditor: saveOpenEditor => set({ saveOpenEditor }),
  setSettingsOpen: settingsOpen => set({ settingsOpen }),
  setMobileSidebarOpen: mobileSidebarOpen => set({ mobileSidebarOpen }),

  goHome: () => {
    if (!closeEditor(get())) return;
    if (typeof document !== 'undefined') document.body.dataset.mode = 'home';
    set({ mode: 'home', mobileSidebarOpen: false });
  },
  goEditor: () => {
    if (!closeEditor(get())) return;
    if (typeof document !== 'undefined') document.body.dataset.mode = 'editor';
    set({ mode: 'editor', mobileSidebarOpen: false });
  },
  goAccount: () => {
    if (!closeEditor(get())) return;
    if (typeof document !== 'undefined') document.body.dataset.mode = 'account';
    set({ mode: 'account', mobileSidebarOpen: false });
  },

  newProject: () => {
    cancelCloudDraftTimer();
    resetCloudCursors();
    activeCheckup?.abort();
    if (activeGenerationAbort) {
      activeGenerationAbort.abort();
      activeGenerationAbort = null;
    }
    set({
      checkup: null,
      lostParts: null,
      localVersion: null,
      lastSavedAt: null,
      lastDraftSavedAt: null,
      saveStatus: 'local',
      recovery: null,
      autoRestoredDraft: null,
      hasMoreMessages: false,
      hasMoreSnapshots: false,
      loadingOlderMessages: false,
      loadingOlderSnapshots: false,
      loadingSnapshotBodyId: null,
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
      streamingPhase: 'idle',
      titleEditing: false,
      saveOpenEditor: null,
      tab: 'preview',
      edTab: 'preview',
    });
  },

  addMsg: (role, text, extra) => {
    const msg: Message = { id: uid(), role, text, done: true, seq: nextSeq(get().messages), ...extra };
    set(state => ({ messages: [...state.messages, msg] }));
    return msg;
  },

  saveDecisions: list => {
    get().addMsg('system', decisionsMessage(list));
    void get().persistNow();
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

  retryGeneration: () => {
    const { messages, generating } = get();
    const question = messages.findLast(m => m.role === 'user');
    if (!question || generating) return;
    const known = lastRequest?.messageId === question.id ? lastRequest : null;
    if (!known && question.text.includes('[Príloha ')) {
      get().toast('Prílohy sa po obnovení stránky nezachovali. Pošli zadanie s nimi ešte raz.', 'warn');
      return;
    }
    const previous = messages.slice(0, messages.indexOf(question)).findLast(m => m.role !== 'system');
    get().generate(question.text, known?.kind, known?.attachments, known?.intent, {
      retry: true,
      approvedPlan:
        known?.approvedPlan ??
        (question.text === BUILD_PLAN_PROMPT && previous?.role === 'assistant' ? previous.text : undefined),
    });
  },

  deleteProject: async id => {
    const { kind, userId } = persistenceScope();
    if (kind !== 'account' || !userId) {
      await removeLocalProject(id);
    } else if (!(await markDeletedHere(id))) {
      get().toast('Projekt sa nepodarilo vymazať, prehliadač nedovolil zápis. Skús to znova.', 'err');
      return false;
    }
    if (get().projectId === id) {
      get().newProject();
      get().goHome();
    }
    // A cloud that does not answer must not hold the window; the mark finishes the job later.
    await settleWithin(finishDeletions(), CLOUD_SAVE_TIMEOUT_MS);
    const waiting = (await listDeletedHere()).includes(id);
    get().toast(
      waiting ? 'Projekt je vymazaný. Z cloudu zmizne po obnovení spojenia.' : 'Projekt bol vymazaný',
      waiting ? 'warn' : 'ok',
    );
    return true;
  },

  generateInNewProject: async (prompt, kind, attachments = []) => {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      get().toast('Bez pripojenia je generovanie vypnuté.', 'warn');
      return;
    }
    const { generating, messages, snapshots, projectId, saveOpenEditor, submitIntent } = get();
    if (generating || !prompt.trim()) return;
    const tooLong = promptTooLong(prompt);
    if (tooLong) {
      get().toast(tooLong, 'warn');
      return;
    }
    if (messages.length > 0 || snapshots.length > 0) {
      if (saveOpenEditor && !saveOpenEditor()) return;
      if (get().saveStatus !== 'server' && get().saveStatus !== 'local') void get().persistNow();
      // The local part is enough; the cloud part finishes on its own.
      await localWrites.get(projectId);
      if (get().projectId !== projectId) return;
      if (get().saveStatus === 'error' || get().saveStatus === 'conflict') return;
      get().newProject();
    }
    // A template has no plan to approve, the person expects the app itself.
    get().generate(prompt, kind, attachments, kind && submitIntent === 'plan' ? 'code' : undefined);
  },

  generate: (prompt, kindOverride, attachments = [], intentOverride, options = {}) => {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      get().toast('Bez pripojenia je generovanie vypnuté.', 'warn');
      return false;
    }
    const text = prompt.trim();
    if (!text || get().generating) return false;
    // Nothing is shortened behind the person's back: what does not fit is not sent.
    const tooLong =
      promptTooLong(text) ??
      ((options.approvedPlan?.length ?? 0) > MAX_MESSAGE_CONTENT_LENGTH
        ? 'Plán je príliš dlhý. Požiadaj AI o stručnejší.'
        : null);
    if (tooLong) {
      get().toast(tooLong, 'warn');
      return false;
    }
    // Text typed in the editor becomes a version first, and AI continues from that version.
    const saveOpenEditor = get().saveOpenEditor;
    if (saveOpenEditor && !saveOpenEditor()) return false;
    if ((get().liveHtml?.length ?? 0) > MAX_CURRENT_HTML_BYTES) {
      get().toast('Aplikácia má viac ako 500 000 znakov, AI ju už nevie upraviť. Uprav ju v editore kódu.', 'warn');
      return false;
    }

    const kind =
      kindOverride && KIND_INFO[kindOverride]
        ? { kind: kindOverride, ...KIND_INFO[kindOverride] }
        : detectKind(text);

    if (options.retry) {
      set(state => ({ messages: finishedMessages(state.messages) }));
    }
    const question = options.retry ? get().messages.findLast(m => m.role === 'user') : undefined;
    const stateBefore = get();
    const projectId = stateBefore.projectId;
    const projectTitle = stateBefore.projectTitle;
    const generationMode = stateBefore.generationMode;
    const activeIntent: SubmitIntent = intentOverride ?? stateBefore.submitIntent;
    const currentHtml = stateBefore.liveHtml;
    const history = conversationFor(
      stateBefore.messages.filter(m => m !== question && !m.failed && m.done !== false && m.text.trim().length > 0),
      Boolean(currentHtml),
      BUILD_PLAN_PROMPT,
    );
    const longerList = options.retry ? null : addWishes(decisionsOf(stateBefore.messages), text);
    if (longerList) get().addMsg('system', longerList);
    const decisions = longerList ?? decisionsOf(stateBefore.messages);

    cancelCloudDraftTimer();
    discardOwnJournal(projectId);

    const scope = persistenceScope();
    const epoch = scope.epoch;
    if (scope.kind === 'account' && scope.userId && stateBefore.snapshots.length === 0) {
      clearHomeDraftOnNextSave = true;
    }

    activeCheckup?.abort();
    if (activeGenerationAbort) {
      activeGenerationAbort.abort();
    }
    const controller = new AbortController();
    activeGenerationAbort = controller;

    const { id: questionId } = question ?? get().addMsg('user', text);
    lastRequest = {
      messageId: questionId,
      kind: kindOverride,
      intent: activeIntent,
      attachments,
      approvedPlan: options.approvedPlan,
    };
    const startTs = Date.now();
    const liveSnap = stateBefore.liveId
      ? stateBefore.snapshots.find(s => s.id === stateBefore.liveId)
      : undefined;
    const contextParts: string[] = [`Režim ${SUBMIT_INTENT_LABELS[activeIntent]}`];
    if (liveSnap) contextParts.push(`aktuálny náhľad v${liveSnap.v}`);
    if (attachments.length > 0) {
      contextParts.push(
        attachments.length === 1 ? '1 príloha' : `${attachments.length} prílohy`,
      );
    }
    const initialSteps: ActivityStep[] = [
      {
        id: 'context_init',
        kind: 'context',
        title: 'Kontext projektu',
        detail: contextParts.join(' · '),
        status: 'done',
        startedAt: startTs,
        endedAt: startTs,
      },
      {
        id: 'phase_text',
        kind: 'phase',
        title: activeIntent === 'plan' ? 'Príprava plánu' : 'Príprava odpovede',
        status: 'running',
        startedAt: startTs,
      },
    ];
    const assistantMsg = get().addMsg('assistant', '', {
      done: false,
      intent: activeIntent,
      steps: initialSteps,
    });
    const assistantMsgId = assistantMsg.id;

    set({
      generating: true,
      streamingPhase: 'text',
      mode: 'work',
      promptDraft: '',
      autoRestoredDraft: null,
    });
    if (typeof document !== 'undefined') document.body.dataset.mode = 'work';
    // The question is saved right away, so closing the page before the answer does not lose it.
    void get().persistNow();
    get().log(
      activeIntent === 'plan'
        ? `Pripravujem plán bez zmeny kódu (${GENERATION_MODE_LABELS[generationMode]})…`
        : currentHtml
          ? `Spúšťam iteratívnu úpravu (${SUBMIT_INTENT_LABELS[activeIntent]}, ${GENERATION_MODE_LABELS[generationMode]})…`
          : `Spúšťam generovanie: ${kind.name} (${SUBMIT_INTENT_LABELS[activeIntent]}, ${GENERATION_MODE_LABELS[generationMode]})…`,
      'info',
    );

    const isStillActive = () =>
      !controller.signal.aborted &&
      persistenceScope().epoch === epoch &&
      get().projectId === projectId;

    const updateAssistant = (updater: (prev: string) => string, done = false, failed = false) => {
      set(state => ({
        messages: state.messages.map(m =>
          m.id === assistantMsgId ? { ...m, text: updater(m.text), done, ...(failed ? { failed } : {}) } : m,
        ),
      }));
    };

    const updateAssistantSteps = (updater: (prev: ActivityStep[]) => ActivityStep[]) => {
      set(state => ({
        messages: state.messages.map(m =>
          m.id === assistantMsgId ? { ...m, steps: updater(m.steps ?? []) } : m,
        ),
      }));
    };

    const persistActivityForProject = () => {
      saveProjectActivityMap(projectId, get().messages);
    };

    const failGeneration = (message: string) => {
      if (persistenceScope().epoch !== epoch || get().projectId !== projectId) return;
      const errTs = Date.now();
      updateAssistantSteps(prev => {
        const closed = finalizeRunningSteps(prev, 'error', errTs);
        if (closed.length < MAX_ACTIVITY_STEPS_PER_MESSAGE) {
          closed.push({
            id: `status_err_${errTs}`,
            kind: 'status',
            title: 'Generovanie zlyhalo',
            detail: message.slice(0, 280),
            status: 'error',
            startedAt: errTs,
            endedAt: errTs,
          });
        }
        return closed;
      });
      updateAssistant(prev => (prev.trim() ? `${prev.trim()}\n\n${message}` : message), true, true);
      set({ generating: false, streamingPhase: 'idle' });
      persistActivityForProject();
      get().log(message, 'err');
      get().toast(message, 'err');
    };

    void (async () => {
      try {
        // Prepare attachment payloads (encode image bytes lazily right before fetch).
        const payloadAttachments: AttachmentContract[] = [];
        for (const att of attachments) {
          if (att.kind === 'image') {
            const base64 = att.dataBase64 ?? (att.rawFile ? await fileToBase64(att.rawFile) : undefined);
            payloadAttachments.push({
              id: att.id,
              kind: 'image',
              name: att.name,
              mimeType: att.mimeType,
              sizeBytes: att.sizeBytes,
              ...(base64 ? { dataBase64: base64 } : {}),
            });
          } else {
            payloadAttachments.push({
              id: att.id,
              kind: 'text',
              name: att.name,
              mimeType: att.mimeType,
              sizeBytes: att.sizeBytes,
              ...(att.textContent ? { textContent: att.textContent } : {}),
            });
          }
        }

        const response = await fetchWithIdToken('/api/generate', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            projectId,
            projectTitle,
            prompt: text,
            ...(options.approvedPlan ? { approvedPlan: options.approvedPlan } : {}),
            mode: generationMode,
            intent: activeIntent,
            currentHtml: currentHtml ?? null,
            history,
            ...(decisions ? { decisions } : {}),
            attachments: payloadAttachments,
          }),
          signal: controller.signal,
        });

        if (!isStillActive()) return;

        if (!response.ok) {
          let errMsg = `Generovanie zlyhalo (HTTP ${response.status}).`;
          try {
            const raw: unknown = await response.json();
            const parsedErr = ApiErrorResponseSchema.safeParse(raw);
            if (parsedErr.success) {
              errMsg = parsedErr.data.message;
            }
          } catch {
            /* keep default message */
          }
          failGeneration(errMsg);
          return;
        }

        if (!response.body) {
          failGeneration('Server neposlal streamovaciu odpoveď.');
          return;
        }

        let finished = false;
        let receivedError = false;
        // The page becomes a version only after the server confirms the whole answer.
        let page: { html: string; suggestedTitle?: string } | null = null;

        for await (const event of readGenerateStream(response.body)) {
          if (!isStillActive()) return;
          if (event.type === 'phase') {
            const phaseTs = Date.now();
            set({ streamingPhase: event.phase });
            if (event.phase === 'code') {
              updateAssistantSteps(prev => {
                const closed = finalizeRunningSteps(prev, 'done', phaseTs);
                if (closed.some(s => s.id === 'phase_code') || closed.length >= MAX_ACTIVITY_STEPS_PER_MESSAGE) {
                  return closed;
                }
                return [
                  ...closed,
                  {
                    id: 'phase_code',
                    kind: 'phase',
                    title: 'Generovanie kódu',
                    detail: currentHtml ? 'Zapisujem zmeny do aplikácie…' : 'Tvorím kompletný HTML dokument…',
                    status: 'running',
                    startedAt: phaseTs,
                  },
                ];
              });
              persistActivityForProject();
            }
          } else if (event.type === 'thought') {
            updateAssistantSteps(prev =>
              applyThoughtDeltaToSteps(prev, event.stepId, event.delta, Boolean(event.done)),
            );
            if (event.done) {
              persistActivityForProject();
            }
          } else if (event.type === 'text') {
            if (event.delta) {
              updateAssistant(prev => prev + event.delta, false);
            }
          } else if (event.type === 'html') {
            if (activeIntent === 'plan') {
              // Defense in depth: never mutate preview or snapshots during plan mode.
              continue;
            }
            page = { html: event.html, suggestedTitle: event.suggestedTitle };
          } else if (event.type === 'done') {
            if (event.hasHtml && !page && activeIntent !== 'plan') break;
            finished = true;
            const doneTs = Date.now();
            const createdSnap = page ? get().createSnapshot(kind.kind, text, page.html) : null;
            updateAssistantSteps(prev => {
              const closed = finalizeRunningSteps(prev, 'done', doneTs);
              if (!createdSnap || closed.length >= MAX_ACTIVITY_STEPS_PER_MESSAGE) return closed;
              return [
                ...closed,
                {
                  id: `artifact_${createdSnap.id}`,
                  kind: 'artifact',
                  title: `Nová verzia v${createdSnap.v}`,
                  detail: 'Uložené do histórie a otvorené v náhľade',
                  status: 'done',
                  startedAt: doneTs,
                  endedAt: doneTs,
                },
              ];
            });
            if (createdSnap) {
              const suggestedTitle = page?.suggestedTitle?.trim();
              get().showVersion(createdSnap);
              const sentence = event.lost && stateBefore.liveId ? describeLostParts(event.lost) : null;
              set({
                lostParts:
                  sentence && stateBefore.liveId
                    ? { snapshotId: createdSnap.id, previousId: stateBefore.liveId, sentence }
                    : null,
              });
              set(state => ({
                projectTitle:
                  state.projectTitle === 'Nový projekt' ? suggestedTitle || kind.name : state.projectTitle,
              }));
            }
            updateAssistant(prev => (prev.trim() ? prev : event.summary), true);
            set({ generating: false, streamingPhase: 'idle' });
            persistActivityForProject();
            if (createdSnap) {
              get().log(`Hotovo — uložená verzia v${createdSnap.v}.`, 'ok');
              get().toast(`Verzia v${createdSnap.v} pripravená`, 'ok');
            }
            void get().persistNow();
            if (createdSnap) startCheckup(createdSnap, assistantMsgId, generationMode);
          } else if (event.type === 'error') {
            receivedError = true;
            failGeneration(event.error.message);
          }
        }

        if (!finished && !receivedError && isStillActive()) {
          failGeneration('Odpoveď neprišla celá. Posledná verzia ostala bez zmeny.');
        }
      } catch (err) {
        if (controller.signal.aborted || (err instanceof DOMException && err.name === 'AbortError')) {
          if (persistenceScope().epoch === epoch && get().projectId === projectId) {
            const stopTs = Date.now();
            updateAssistantSteps(prev => {
              const closed = finalizeRunningSteps(prev, 'done', stopTs);
              if (closed.length < MAX_ACTIVITY_STEPS_PER_MESSAGE) {
                closed.push({
                  id: `status_stop_${stopTs}`,
                  kind: 'status',
                  title: 'Generovanie zastavené',
                  status: 'done',
                  startedAt: stopTs,
                  endedAt: stopTs,
                });
              }
              return closed;
            });
            updateAssistant(
              prev => (prev.trim() ? prev : 'Generovanie bolo zastavené.'),
              true,
              true,
            );
            set({ generating: false, streamingPhase: 'idle' });
            persistActivityForProject();
            get().toast('Generovanie bolo zastavené', 'warn');
          }
          return;
        }
        console.error('Chyba pri streamovaní /api/generate:', errorKind(err));
        const offlineHint =
          typeof navigator !== 'undefined' && navigator.onLine === false
            ? 'Stratilo sa internetové pripojenie. Skontroluj sieť a skús to znova.'
            : 'Spojenie so serverom sa prerušilo. Skús to o chvíľu znova.';
        failGeneration(offlineHint);
      } finally {
        if (activeGenerationAbort === controller) {
          activeGenerationAbort = null;
        }
      }
    })();
    return true;
  },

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

  restoreFromDb: async (requestedId, startup = false) => {
    const scope = persistenceScope();
    const epoch = scope.epoch;
    const projectId = get().projectId;

    // 1) Try Firebase Firestore cloud persistence first when signed into an account.
    if (scope.kind === 'account' && scope.userId) {
      const uidForRead = scope.userId;
      try {
        let targetProjectId = requestedId ?? null;
        let cloudDraft = null;

        // Work this device has not synced yet must win over an older cloud copy.
        const pendingLocal = await listPendingLocalProjects();
        void finishDeletions();
        if (!targetProjectId) {
          // Only read 1 latest project metadata doc on startup instead of 30.
          const [cloudPage, fetchedDraft] = await Promise.all([
            loadAccountProjects(uidForRead, { pageSize: 1 }),
            loadCloudHomeDraft(uidForRead),
          ]);
          if (persistenceScope().epoch !== epoch || get().projectId !== projectId) return;
          cloudDraft = fetchedDraft;
          const latestCloud = cloudPage.projects[0] ?? null;
          const latestPending = pendingLocal[0] ?? null;
          targetProjectId =
            latestPending && (!latestCloud || latestPending.updatedAt >= latestCloud.updatedAt)
              ? latestPending.id
              : (latestCloud?.id ?? null);
        }

        if (pendingLocal.length > 0) {
          void syncOtherPendingProjects(uidForRead, epoch, targetProjectId);
        }

        if (targetProjectId && pendingLocal.some(p => p.id === targetProjectId)) {
          const [local, cloud] = await Promise.all([
            readLocalWorkspace(targetProjectId),
            loadCompleteCloudProject(uidForRead, targetProjectId),
          ]);
          if (persistenceScope().epoch !== epoch || get().projectId !== projectId) return;
          if (local) {
            const merged = cloud.project
              ? mergeWorkspaces(local, { ...cloud, project: cloud.project })
              : null;
            const snaps: Snapshot[] = (merged?.snapshots ?? local.snapshots).map(s => ({ ...s }));
            const meta = merged?.meta ?? local.project;
            const live = snaps.find(s => s.id === meta.liveSnapshotId) ?? snaps[snaps.length - 1];
            if (live && !live.html) {
              Object.assign(live, await loadCloudSnapshotBody(uidForRead, targetProjectId, live.id));
              if (persistenceScope().epoch !== epoch || get().projectId !== projectId) return;
            }
            const vfs = buildVfs(snaps);
            if (live && live.id === local.project.liveSnapshotId && local.files.length) {
              vfs[live.id] = local.files.map(f => ({ name: f.path, content: f.content, modified: false }));
            }
            resetCloudCursors();
            const needsPush = !merged || merged.needsPush;
            set({
              localVersion: Math.max(cloud.project?.updatedAt ?? 0, local.project.updatedAt),
              lastSavedAt: local.project.updatedAt,
              lastDraftSavedAt: null,
              saveStatus: needsPush ? 'dirty' : 'server',
              recovery: unsavedRecovery(targetProjectId, snaps, merged?.messages ?? []),
              autoRestoredDraft: null,
              hasMoreMessages: false,
              hasMoreSnapshots: false,
              loadingOlderMessages: false,
              loadingOlderSnapshots: false,
              loadingSnapshotBodyId: null,
              promptDraft: requestedId === projectId ? get().promptDraft : '',
              messages: attachCachedActivity(
                targetProjectId,
                merged?.messages ??
                  (local.project.conversation ?? []).map(turn => ({
                    id: turn.id || uid(),
                    role: turn.role,
                    text: turn.content,
                    done: true,
                    ...(turn.seq !== undefined ? { seq: turn.seq } : {}),
                    ...(turn.intent ? { intent: turn.intent } : {}),
                  })),
              ),
              workspaceEpoch: epoch,
              snapshots: snaps,
              liveId: live?.id ?? null,
              liveHtml: live?.html ?? null,
              viewing: null,
              projectTitle: meta.title,
              isPublic: meta.isPublic,
              vfs,
              projectId: targetProjectId,
            });
            get().setMode(live || get().messages.length > 0 ? 'work' : 'home');
            if (merged?.remoteChanged) {
              get().toast('Spojil som zmeny z dvoch zariadení. Všetky verzie sú v histórii.', 'ok');
            }
            if (needsPush) {
              void get().persistNow();
            } else {
              await markCloudSynced(targetProjectId, toCloudMeta(meta.title, meta.isPublic, meta.liveSnapshotId), null);
            }
            return;
          }
        }

        if (targetProjectId) {
          const [bundle, stored] = await Promise.all([
            loadCloudProjectBundle(uidForRead, targetProjectId),
            readLocalWorkspace(targetProjectId),
          ]);
          if (persistenceScope().epoch !== epoch || get().projectId !== projectId) return;

          if (bundle.project) {
            cloudMessagesCursor = bundle.messagesCursor;
            cloudSnapshotsCursor = bundle.snapshotsCursor;
            const reload = requestedId === projectId && bundle.project.id === projectId;
            const promptDraft = reload ? get().promptDraft : '';
            const recovery = requestedId && !startup ? null : (findRecovery(bundle.project.id) ?? findRecovery());
            const snaps: Snapshot[] = bundle.snapshots.map(s => ({ ...s }));
            const live =
              snaps.find(s => s.id === bundle.project?.liveSnapshotId) ?? snaps[snaps.length - 1];
            const restoredVfs = buildVfs(snaps);
            const restoredMessages: Message[] = attachCachedActivity(
              bundle.project.id,
              bundle.messages.map(m => ({
                id: m.id,
                role: m.role,
                text: m.text,
                done: m.done,
                seq: m.seq,
              })),
            );
            const autoRestorePureHomeDraft =
              !reload &&
              !live &&
              snaps.length === 0 &&
              restoredMessages.length === 0 &&
              bundle.project.title === 'Nový projekt' &&
              isPureHomePromptDraft(recovery);

            set({
              // A local copy may be newer than the server time; taking the later one avoids a false conflict.
              localVersion: Math.max(bundle.project.updatedAt, stored?.project.updatedAt ?? 0),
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
              hasMoreMessages: bundle.hasMoreMessages,
              hasMoreSnapshots: bundle.hasMoreSnapshots,
              loadingOlderMessages: false,
              loadingOlderSnapshots: false,
              loadingSnapshotBodyId: null,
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
            get().setMode(live || get().messages.length > 0 ? 'work' : 'home');
            return;
          }
        } else if (cloudDraft && cloudDraft.promptDraft.trim()) {
          resetCloudCursors();
          set({
            projectId: cloudDraft.projectId,
            projectTitle: cloudDraft.projectTitle || 'Nový projekt',
            promptDraft: cloudDraft.promptDraft,
            lastDraftSavedAt: cloudDraft.savedAt,
            saveStatus: 'server',
            recovery: null,
            hasMoreMessages: false,
            hasMoreSnapshots: false,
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
        console.warn('Cloud obnova zlyhala, prepínam na lokálny záložný režim:', errorKind(err));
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
      const recovery = requestedId && !startup ? null : (findRecovery(restored.project.id) ?? findRecovery());
      const snaps: Snapshot[] = restored.snapshots.map(s => ({ ...s }));
      const live = snaps.find(s => s.id === restored.project?.liveSnapshotId) ?? snaps[snaps.length - 1];
      const restoredVfs = buildVfs(snaps);
      if (live && restored.files.length) {
        restoredVfs[live.id] = restored.files.map(file => ({
          name: file.path,
          content: file.content,
          modified: false,
        }));
      }

      const restoredMessages: Message[] = attachCachedActivity(
        restored.project.id,
        (restored.project.conversation ?? []).map(turn => ({
          id: turn.id || uid(),
          role: turn.role,
          text: turn.content,
          done: true,
          ...(turn.seq !== undefined ? { seq: turn.seq } : {}),
          ...(turn.intent ? { intent: turn.intent } : {}),
        })),
      );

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
      get().setMode(live || restoredMessages.length > 0 ? 'work' : 'home');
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

    const previousLocal = localWrites.get(st.projectId);
    let localDone = () => {};
    const localWrite = new Promise<void>(resolve => {
      localDone = resolve;
    });
    localWrites.set(st.projectId, localWrite);
    set({ saveStatus: 'saving' });
    const initialCheckpointOk = checkpoint(st, true);
    if (!initialCheckpointOk && !checkpointFailureWarned) {
      checkpointFailureWarned = true;
      get().toast(
        'Lokálne úložisko prehliadača je plné — bod obnovy sa nepodarilo uložiť.',
        'warn',
      );
    }

    const write = async (): Promise<boolean> => {
      if (previousLocal) await previousLocal;
      if (!active()) return false;

      // Always read fresh state after waiting so concurrent edits never get overwritten by a stale closure.
      const current = get();
      const expectedVersion = current.localVersion;
      const live = current.snapshots.find(item => item.id === current.liveId);
      const files = live ? (current.vfs[live.id] ?? versionFiles(live)) : [];
      const savedAt = Math.max(Date.now(), (expectedVersion ?? 0) + 1);

      const err = await persistProjectState({
        expectedVersion,
        project: {
          id: current.projectId,
          title: current.projectTitle,
          createdAt: savedAt,
          updatedAt: savedAt,
          liveSnapshotId: current.liveId,
          publishedUrl: null,
          isPublic: current.isPublic,
          conversation: finishedMessages(current.messages).map(m => ({
            id: m.id,
            role: m.role,
            content: m.text,
            ...(m.seq !== undefined ? { seq: m.seq } : {}),
            ...(m.intent ? { intent: m.intent } : {}),
          })),
        },
        snapshots: current.snapshots.map(s => ({ ...s, projectId: current.projectId, pinned: !!s.pinned })),
        files: files.map(f => ({
          projectId: current.projectId,
          path: f.name,
          content: f.content,
          updatedAt: savedAt,
          revision: nextRevision(),
        })),
      });

      if (!active()) return false;
      const latest = pendingWrites.get(st.projectId) === task;

      // A full browser storage must not stop the cloud save of a signed-in account.
      const currentScope = persistenceScope();
      const cloudUserId = currentScope.kind === 'account' ? currentScope.userId : undefined;
      if (err && (err.kind !== 'quota' || !cloudUserId)) {
        if (latest) {
          set({ saveStatus: err.kind === 'conflict' ? 'conflict' : 'error' });
          get().toast(err.message, err.kind === 'conflict' ? 'warn' : 'err');
        }
        return false;
      }

      if (!err) set({ localVersion: savedAt, lastSavedAt: savedAt });
      localDone();

      // Sync project, messages & snapshots to Firebase Firestore when signed in.
      if (cloudUserId && !deletedElsewhereProjects.has(current.projectId)) {
        const cloudMeta = toCloudMeta(current.projectTitle, current.isPublic, current.liveId);
        const shouldClearDraft = clearHomeDraftOnNextSave;
        try {
          const cloudResult = await saveToCloud(cloudUserId, {
            projectId: current.projectId,
            title: current.projectTitle,
            isPublic: current.isPublic,
            liveSnapshotId: current.liveId,
            clearHomeDraft: shouldClearDraft,
            messages: finishedMessages(current.messages).map(m => ({
              id: m.id,
              role: m.role,
              text: m.text,
              done: true,
              seq: m.seq,
            })),
            snapshots: current.snapshots.map(s => ({ ...s, projectId: current.projectId, pinned: !!s.pinned })),
          }, () => {
            if (persistenceScope().epoch !== st.workspaceEpoch) return;
            void markCloudSynced(current.projectId, cloudMeta, err ? null : savedAt);
            // A running generation saves on its own when it ends.
            if (!active() || get().generating) return;
            // Settles the status, or uploads whatever was added while the slow save was running.
            void get().persistNow();
          });
          if (cloudResult.ok && persistenceScope().epoch === st.workspaceEpoch) {
            await markCloudSynced(current.projectId, cloudMeta, err ? null : savedAt);
          }
          if (!active()) return false;
          if (cloudResult.ok) {
            if (shouldClearDraft) {
              clearHomeDraftOnNextSave = false;
            }
            cloudSyncPendingProjects.delete(current.projectId);
            if (latest && get().saveStatus === 'saving') {
              set({ saveStatus: 'server', lastSavedAt: savedAt });
              const ok = checkpoint(get());
              if (!ok && !checkpointFailureWarned) {
                checkpointFailureWarned = true;
                get().toast('Lokálne úložisko prehliadača je plné — bod obnovy sa neuložil.', 'warn');
              }
            }
            return true;
          }
          if (cloudResult.deleted) {
            await rememberDeletedElsewhere(current.projectId, current.projectTitle);
          } else {
            cloudSyncPendingProjects.add(current.projectId);
          }
          if (latest) {
            set({ saveStatus: err ? 'error' : 'local' });
            // The same problem comes back with every save; saying it once is enough.
            if (!cloudResult.deleted && cloudResult.message !== lastCloudProblem) {
              lastCloudProblem = cloudResult.message;
              get().toast(cloudResult.message, 'warn');
            }
          }
          return !err;
        } catch (cloudErr) {
          cloudSyncPendingProjects.add(current.projectId);
          console.warn('Cloud uloženie zlyhalo, kópia zostáva uložená lokálne:', errorKind(cloudErr));
          if (active() && latest) {
            set({ saveStatus: err ? 'error' : 'local' });
            get().toast(
              err
                ? 'Projekt sa neuložil: prehliadač je plný a cloud neodpovedá. Stránku nezatváraj.'
                : cloudErr instanceof CloudDeferredError
                  ? 'Uložené v zariadení. Do cloudu to pošlem po obnovení spojenia.'
                  : 'Uložené lokálne — cloudová synchronizácia momentálne zlyhala.',
              err ? 'err' : 'warn',
            );
          }
          return !err;
        }
      }

      if (!err && latest && get().saveStatus === 'saving') {
        set({ saveStatus: 'local' });
        const ok = checkpoint(get());
        if (!ok && !checkpointFailureWarned) {
          checkpointFailureWarned = true;
          get().toast('Lokálne úložisko prehliadača je plné — bod obnovy sa neuložil.', 'warn');
        }
      } else if (!err) {
        const ok = checkpoint(get(), true);
        if (!ok && !checkpointFailureWarned) {
          checkpointFailureWarned = true;
          get().toast('Lokálne úložisko prehliadača je plné — bod obnovy sa neuložil.', 'warn');
        }
      }
      return !err;
    };

    const task = write();
    pendingWrites.set(st.projectId, task);
    try {
      return await task;
    } finally {
      localDone();
      if (localWrites.get(st.projectId) === localWrite) localWrites.delete(st.projectId);
      if (pendingWrites.get(st.projectId) === task) pendingWrites.delete(st.projectId);
    }
  },

  loadOlderMessages: async () => {
    const scope = persistenceScope();
    const { hasMoreMessages, loadingOlderMessages, projectId } = get();
    if (scope.kind !== 'account' || !scope.userId || !hasMoreMessages || loadingOlderMessages || !cloudMessagesCursor) {
      return;
    }
    const epoch = scope.epoch;
    set({ loadingOlderMessages: true });
    try {
      const page = await loadOlderCloudMessages(scope.userId, projectId, cloudMessagesCursor);
      if (persistenceScope().epoch !== epoch || get().projectId !== projectId) return;
      cloudMessagesCursor = page.lastDoc;
      const hydratedOlder = attachCachedActivity(
        projectId,
        page.messages.map(m => ({
          id: m.id,
          role: m.role,
          text: m.text,
          done: m.done,
          seq: m.seq,
        })),
      );
      set(state => {
        const existingIds = new Set(state.messages.map(m => m.id));
        const older = hydratedOlder.filter(m => !existingIds.has(m.id));
        return {
          messages: sortMessages([...older, ...state.messages]),
          hasMoreMessages: page.hasMore,
          loadingOlderMessages: false,
        };
      });
    } catch (err) {
      console.warn('Načítanie starších správ zlyhalo:', errorKind(err));
      set({ loadingOlderMessages: false });
      get().toast('Staršie správy sa nepodarilo načítať.', 'warn');
    }
  },

  loadOlderSnapshots: async () => {
    const scope = persistenceScope();
    const { hasMoreSnapshots, loadingOlderSnapshots, projectId } = get();
    if (scope.kind !== 'account' || !scope.userId || !hasMoreSnapshots || loadingOlderSnapshots || !cloudSnapshotsCursor) {
      return;
    }
    const epoch = scope.epoch;
    set({ loadingOlderSnapshots: true });
    try {
      const page = await loadOlderCloudSnapshots(scope.userId, projectId, cloudSnapshotsCursor);
      if (persistenceScope().epoch !== epoch || get().projectId !== projectId) return;
      cloudSnapshotsCursor = page.lastDoc;
      set(state => {
        const existingIds = new Set(state.snapshots.map(s => s.id));
        const older = page.snapshots.filter(s => !existingIds.has(s.id));
        return {
          snapshots: [...older, ...state.snapshots],
          hasMoreSnapshots: page.hasMore,
          loadingOlderSnapshots: false,
        };
      });
    } catch (err) {
      console.warn('Načítanie starších verzií zlyhalo:', errorKind(err));
      set({ loadingOlderSnapshots: false });
      get().toast('Staršie verzie sa nepodarilo načítať.', 'warn');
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
      const backupFiles = liveBackup ? (current.vfs[liveBackup.id] ?? versionFiles(liveBackup)) : [];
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
          conversation: finishedMessages(current.messages).map(m => ({ role: m.role, content: m.text, seq: m.seq })),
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
        messages: attachCachedActivity(draft.projectId, draft.changes.messages ?? []),
        liveId: draft.changes.liveId ?? null,
        liveHtml: draft.changes.liveHtml ?? null,
        isPublic: draft.changes.isPublic ?? get().isPublic,
        // The person chose this version, so its save must not stop at a conflict with the stored one.
        localVersion: null,
        vfs: buildVfs(draft.changes.snapshots ?? []),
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
    const source = get().projectId;
    const ok = await copyCurrentProject(get, set, ' (kópia)');
    if (ok) {
      discardOwnJournal(source);
      get().toast('Kópia projektu bola uložená', 'ok');
    }
    return ok;
  },

  duplicateProject: async () => {
    const s = get();
    if (s.snapshots.length === 0 && !s.liveHtml) {
      get().toast('Najprv vytvor projekt, ktorý chceš duplikovať.', 'warn');
      return false;
    }
    const ok = await copyCurrentProject(get, set, ' (duplikát)');
    if (ok) get().toast('Projekt bol duplikovaný', 'ok');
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

/** Copies the open project with its whole history, or leaves everything as it was. */
async function copyCurrentProject(
  get: () => AppState,
  set: (partial: Partial<AppState>) => void,
  titleSuffix: string,
): Promise<boolean> {
  if (copyInProgress) return false;
  copyInProgress = true;
  try {
    const scope = persistenceScope();
    const { projectId, hasMoreMessages, hasMoreSnapshots } = get();
    const userId = scope.kind === 'account' ? scope.userId : undefined;
    const unchanged = () => persistenceScope().epoch === scope.epoch && get().projectId === projectId;
    const refuse = () => {
      if (unchanged()) {
        get().toast('Kópia nevznikla: niektoré verzie sa nepodarilo načítať. Skús to znova.', 'err');
      }
      return false;
    };

    // Older pages that were never opened belong to the copy too.
    if (userId && (hasMoreMessages || hasMoreSnapshots)) {
      try {
        const cloud = await loadCompleteCloudProject(userId, projectId);
        if (!unchanged()) return false;
        const messageIds = new Set(get().messages.map(m => m.id));
        const snapshotIds = new Set(get().snapshots.map(s => s.id));
        set({
          messages: sortMessages([...cloud.messages.filter(m => !messageIds.has(m.id)), ...get().messages]),
          snapshots: [...cloud.snapshots.filter(s => !snapshotIds.has(s.id)), ...get().snapshots].sort(
            (a, b) => a.v - b.v,
          ),
          hasMoreMessages: false,
          hasMoreSnapshots: false,
        });
      } catch {
        return refuse();
      }
    }

    const stored = new Map<string, VersionBody>(
      ((await readLocalWorkspace(projectId))?.snapshots ?? [])
        .filter(s => s.html)
        .map(({ id, html, sourceFiles }) => [id, { html, sourceFiles }]),
    );
    const completed = await completeSnapshotBodies(
      get().snapshots,
      async id => stored.get(id) ?? (userId ? loadCloudSnapshotBody(userId, projectId, id) : null),
    );
    if (!unchanged()) return false;
    const s = get();
    if (!completed.ok) return refuse();
    const bodies = new Map(completed.snapshots.map(({ id, html, sourceFiles }) => [id, { html, sourceFiles }]));
    const complete = s.snapshots
      .map(snap => (snap.html ? snap : { ...snap, ...bodies.get(snap.id) }))
      .filter(snap => snap.html);
    if (s.liveId && !complete.some(snap => snap.id === s.liveId)) return refuse();

    const ids = new Map(complete.map(snap => [snap.id, uid()]));
    const snapshots = complete.map(snap => ({
      ...snap,
      id: ids.get(snap.id)!,
      parentId: snap.parentId ? (ids.get(snap.parentId) ?? null) : snap.parentId,
    }));
    const opened = Object.fromEntries(
      [...ids].flatMap(([oldId, newId]) => (s.vfs[oldId] ? [[newId, s.vfs[oldId]]] : [])),
    );
    resetCloudCursors();
    set({
      projectId: 'prj_' + uid(),
      snapshots,
      vfs: { ...buildVfs(snapshots), ...opened },
      projectTitle: s.projectTitle + titleSuffix,
      liveId: s.liveId ? (ids.get(s.liveId) ?? null) : null,
      viewing: null,
      localVersion: null,
      isPublic: false,
      hasMoreMessages: false,
      hasMoreSnapshots: false,
      saveStatus: 'dirty',
    });
    if (complete.length < s.snapshots.length) {
      get().toast(
        `Počet verzií bez uloženého obsahu, ktoré v kópii chýbajú: ${s.snapshots.length - complete.length}.`,
        'warn',
      );
    }
    return await get().persistNow();
  } finally {
    copyInProgress = false;
  }
}

/** Offers the recovery journal only when it holds something the restored project does not. */
function unsavedRecovery(
  projectId: string,
  snapshots: Array<{ id: string }>,
  messages: Array<{ id: string }>,
): Recovery | null {
  const recovery = findRecovery(projectId);
  if (!recovery || recovery.projectId !== projectId) return null;
  const known = new Set([...snapshots, ...messages].map(item => item.id));
  const extra = [...(recovery.changes?.snapshots ?? []), ...(recovery.changes?.messages ?? [])].some(
    item => !known.has(item.id),
  );
  return extra || recovery.promptDraft.trim() ? recovery : null;
}

async function rememberDeletedElsewhere(projectId: string, title: string): Promise<void> {
  deletedElsewhereProjects.add(projectId);
  cloudSyncPendingProjects.delete(projectId);
  await markDeletedElsewhere(projectId);
  useStore
    .getState()
    .toast(`Projekt „${title}“ bol vymazaný na inom zariadení. Tvoju kópiu nájdeš v Moje projekty.`, 'warn');
}

/** Checks the new version in the background and lets AI repair what the check finds. */
function startCheckup(snapshot: Snapshot, messageId: string, mode: GenerationMode): void {
  activeCheckup?.abort();
  const controller = new AbortController();
  activeCheckup = controller;
  const { epoch } = persistenceScope();
  const { projectId } = useStore.getState();
  void checkNewVersion(useStore, snapshot, messageId, mode, {
    signal: controller,
    isCurrent: () => {
      const s = useStore.getState();
      return (
        !controller.signal.aborted &&
        persistenceScope().epoch === epoch &&
        s.projectId === projectId &&
        s.liveId === snapshot.id &&
        !s.saveOpenEditor
      );
    },
    setBusy: busy => {
      if (busy) {
        activeGenerationAbort = busy;
        useStore.setState({ generating: true, streamingPhase: 'code' });
      } else if (activeGenerationAbort === controller) {
        activeGenerationAbort = null;
        useStore.setState({ generating: false, streamingPhase: 'idle' });
      }
    },
  }).finally(() => {
    const s = useStore.getState();
    if (persistenceScope().epoch === epoch && s.projectId === projectId) saveProjectActivityMap(projectId, s.messages);
  });
}

let deletionsRunning: Promise<void> | null = null;

/** Deletes in the cloud what was deleted on this device while the cloud was out of reach. */
export function finishDeletions(): Promise<void> {
  const { kind, userId, epoch } = persistenceScope();
  if (kind !== 'account' || !userId) return Promise.resolve();
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return Promise.resolve();
  const previous = deletionsRunning ?? Promise.resolve();
  const run = previous.then(async () => {
    for (const id of await listDeletedHere()) {
      if (persistenceScope().epoch !== epoch) return;
      try {
        await deleteCloudProject(userId, id);
        if (persistenceScope().epoch !== epoch) return;
        await removeLocalProject(id);
      } catch (err) {
        console.warn('Vymazanie projektu v cloude sa zopakuje neskôr:', errorKind(err));
      }
    }
  });
  deletionsRunning = run;
  return run;
}

/** Uploads unsynced projects other than the one being opened. */
async function syncOtherPendingProjects(
  userId: string,
  epoch: number,
  openedId: string | null,
): Promise<void> {
  for (const { id } of await listPendingLocalProjects()) {
    if (id === openedId) continue;
    try {
      const local = await readLocalWorkspace(id);
      const cloud = await loadCompleteCloudProject(userId, id);
      if (persistenceScope().epoch !== epoch) return;
      // Opened or changed in the meantime: the normal save path takes over.
      if (!local || useStore.getState().projectId === id) continue;
      const merged = cloud.project ? mergeWorkspaces(local, { ...cloud, project: cloud.project }) : null;
      const meta = merged?.meta ?? local.project;
      const cloudMeta = toCloudMeta(meta.title, meta.isPublic, meta.liveSnapshotId);
      const result = await saveToCloud(
        userId,
        {
          projectId: id,
          ...cloudMeta,
          messages:
            merged?.messages ??
            (local.project.conversation ?? []).flatMap(turn =>
              turn.id ? [{ id: turn.id, role: turn.role, text: turn.content, done: true, seq: turn.seq }] : [],
            ),
          snapshots: merged?.snapshots ?? local.snapshots,
        },
        () => {
          if (persistenceScope().epoch === epoch) void markCloudSynced(id, cloudMeta, local.project.updatedAt);
        },
      );
      if (persistenceScope().epoch !== epoch) return;
      if (result.ok) await markCloudSynced(id, cloudMeta, local.project.updatedAt);
      else if (result.deleted) await rememberDeletedElsewhere(id, meta.title);
    } catch (err) {
      console.warn('Čakajúci projekt sa zatiaľ nepodarilo odoslať do cloudu:', errorKind(err));
    }
  }
}

/** Sends to the cloud everything that can still be sent, for example before signing out. */
export async function sendRemainingWork(): Promise<void> {
  const { kind, userId, epoch } = persistenceScope();
  if (kind !== 'account' || !userId) return;
  useStore.getState().saveOpenEditor?.();
  const { projectId, projectTitle, promptDraft, snapshots, messages, saveStatus, persistNow } = useStore.getState();
  if (snapshots.length > 0 || messages.length > 0) {
    if (saveStatus !== 'server') await persistNow();
  } else if (promptDraft.trim()) {
    cancelCloudDraftTimer();
    await saveCloudHomeDraft(userId, { projectId, projectTitle, promptDraft }).catch(() => {});
  }
  await finishDeletions();
  if (persistenceScope().epoch === epoch) await syncOtherPendingProjects(userId, epoch, projectId);
}

if (typeof import.meta.env !== 'undefined' && import.meta.env.VITE_E2E === '1') {
  Object.assign(window, { __store: useStore });
}

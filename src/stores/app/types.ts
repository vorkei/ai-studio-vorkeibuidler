import type { StateCreator, StoreApi } from 'zustand';
import type { Recovery } from '../../services/persistence/recovery';
import type { PreviewIssue } from '../../features/workspace/previewCheck';
import type { AppKind } from '../../lib/templates';
import type { ActivityStep, GenerationMode, SubmitIntent } from '../../../shared/contracts';
import type { ComposerAttachment } from '../../features/chat/attachments';
import type { VfsFile } from '../../lib/vfs/filesFor';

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

export interface InterfaceSlice {
  mode: 'home' | 'work' | 'editor' | 'account';
  mview: 'chat' | 'canvas';
  tab: 'preview' | 'code' | 'console' | 'diff';
  edTab: 'preview' | 'files' | 'history' | 'blueprints';
  titleEditing: boolean;
  console: ConsoleEntry[];
  toasts: ToastItem[];
  settingsOpen: boolean;
  mobileSidebarOpen: boolean;
  setMode: (m: AppState['mode']) => void;
  setMview: (v: AppState['mview']) => void;
  setTab: (t: AppState['tab']) => void;
  setEdTab: (t: AppState['edTab']) => void;
  setTitleEditing: (editing: boolean) => void;
  setSettingsOpen: (open: boolean) => void;
  setMobileSidebarOpen: (open: boolean) => void;
  goHome: () => void;
  goEditor: () => void;
  goAccount: () => void;
  log: (txt: string, cls?: string) => void;
  toast: (msg: string, kind?: string) => void;
  dismissToast: (id: string) => void;
}

export interface ProjectSlice {
  isPublic: boolean;
  projectId: string;
  projectTitle: string;
  promptDraft: string;
  workspaceEpoch: number;
  messages: Message[];
  /** Saves the text typed in an open code editor as a version; null when nothing is unsaved. */
  saveOpenEditor: (() => boolean) | null;
  togglePublic: () => void;
  setTitle: (title: string) => void;
  setPromptDraft: (text: string) => void;
  newProject: () => void;
  /** Keeps what holds for the whole project; AI gets it with every request. */
  saveDecisions: (list: string) => void;
  addMsg: (role: Message['role'], text: string, extra?: Partial<Message>) => Message;
  /** Returns false when the project could not be deleted on this device. */
  deleteProject: (id: string) => Promise<boolean>;
  setSaveOpenEditor: (save: (() => boolean) | null) => void;
  saveLocalCopy: () => Promise<boolean>;
  duplicateProject: () => Promise<boolean>;
}

export interface GenerationSlice {
  model: string;
  generating: boolean;
  streamingPhase: 'idle' | 'text' | 'code';
  generationMode: GenerationMode;
  submitIntent: SubmitIntent;
  /** Faults that the automatic check found and AI did not repair. */
  checkup: { snapshotId: string; issues: PreviewIssue[] } | null;
  setModel: (m: string) => void;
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
  /** Starts from an empty project, so a template or a new idea never lands in the open one. */
  generateInNewProject: (prompt: string, kind?: AppKind, attachments?: ComposerAttachment[]) => Promise<void>;
}

export interface VersionsSlice {
  snapshots: Snapshot[];
  vfs: Record<string, VfsFile[]>;
  liveHtml: string | null;
  liveId: string | null;
  viewing: Snapshot | null;
  loadingSnapshotBodyId: string | null;
  /** What the last edit dropped although nobody asked for it. */
  lostParts: { snapshotId: string; previousId: string; sentence: string } | null;
  dismissLostParts: () => void;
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
  currentHtml: () => string | null;
  edSnap: () => Snapshot | null;
}

export interface RestoreSlice {
  hasMoreMessages: boolean;
  hasMoreSnapshots: boolean;
  loadingOlderMessages: boolean;
  loadingOlderSnapshots: boolean;
  /** `startup` also offers work that was not saved before the page was closed. */
  restoreFromDb: (requestedId?: string, startup?: boolean) => Promise<void>;
  loadOlderMessages: () => Promise<void>;
  loadOlderSnapshots: () => Promise<void>;
}

export interface SaveSlice {
  localVersion: number | null;
  lastSavedAt: number | null;
  lastDraftSavedAt: number | null;
  saveStatus: 'dirty' | 'saving' | 'local' | 'server' | 'error' | 'conflict';
  persistNow: () => Promise<boolean>;
}

export interface RecoverySlice {
  recovery: Recovery | null;
  autoRestoredDraft: { scopeName: string; savedAt: number; length: number } | null;
  recoverDraft: (options?: { force?: boolean; preserveCurrentAsCopy?: boolean }) => {
    ok: boolean;
    reason?: 'none' | 'foreign_scope' | 'would_overwrite';
  };
  dismissRecovery: () => void;
  dismissAutoRestoredBanner: () => void;
}

export type AppState = InterfaceSlice &
  ProjectSlice &
  GenerationSlice &
  VersionsSlice &
  RestoreSlice &
  SaveSlice &
  RecoverySlice;

/** The store for code that runs outside its actions. */
export type Store = Pick<StoreApi<AppState>, 'getState' | 'setState'>;

/** One part of the store; it sees the whole store through `get`, `set` and `store`. */
export type Slice<T> = StateCreator<AppState, [], [], T>;

import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Bookmark,
  Check,
  CheckCircle2,
  Code2,
  Copy,
  Download,
  Eye,
  FileDiff,
  History,
  MessageSquare,
  MoreHorizontal,
  MousePointerClick,
  Pencil,
  RotateCcw,
  Save,
  ScanEye,
  Search,
  Trash2,
  Wrench,
  X,
} from 'lucide-react';
import { ErrorBoundary } from '../../components/ErrorBoundary';
import type { VfsFile } from '../../lib/vfs/filesFor';
import { rememberedPane, rememberPane, useBackToClose } from '../../lib/navigation';
import { persistenceScope } from '../../services/persistence/db';
import { DecisionsPanel } from '../chat/DecisionsPanel';
import { decisionsOf } from '../chat/projectContext';
import { BUILD_PLAN_PROMPT, useStore } from '../../stores/useAppStore';
import {
  ChatComposer,
  ChatProvider,
  MessagesList,
  type ComposerAttachment,
  type ComposerPrefill,
} from '../chat';
import { QuickFileSwitcher, type QuickSwitchItem } from '../editor/QuickFileSwitcher';
import {
  INSPECTOR_SET_MODE_TYPE,
  formatInspectorPrompt,
  injectInspectorBridge,
  parseInspectorMessage,
} from './inspectorBridge';
import { keepFormsInPreview, PREVIEW_SANDBOX } from './previewDocument';
import { injectPreviewStorage, parsePreviewStorage, rememberPreviewStorage } from './previewStorage';
import {
  checkPreview,
  describeIssue,
  repairPrompt,
  type PreviewCheckResult,
} from './previewCheck';
import {
  RUNTIME_CRASH_MESSAGE_TYPE,
  formatRuntimeRepairPrompt,
  injectRuntimeBoundary,
  parseRuntimeCrashMessage,
  type RuntimeCrashPayload,
} from './runtimeBoundary';
import { SnapshotDiffView } from './SnapshotDiffView';

const ExportSheet = lazy(() =>
  import('../../components/ExportSheet').then(m => ({ default: m.ExportSheet })),
);

function createBridgeToken(): string {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID();
    }
  } catch {
    /* fallback below */
  }
  return `vk-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

const MOBILE_PANES = ['chat', 'preview', 'code', 'history'] as const;
type MobilePane = (typeof MOBILE_PANES)[number];

export function Workspace() {
  const projectId = useStore(s => s.projectId);
  const projectTitle = useStore(s => s.projectTitle);
  const messages = useStore(s => s.messages);
  const snapshots = useStore(s => s.snapshots);
  const liveId = useStore(s => s.liveId);
  const viewing = useStore(s => s.viewing);
  const tab = useStore(s => s.tab);
  const generating = useStore(s => s.generating);
  const streamingPhase = useStore(s => s.streamingPhase);
  const decisions = useStore(s => decisionsOf(s.messages));
  const saveDecisions = useStore(s => s.saveDecisions);
  const checkup = useStore(s => s.checkup);
  const lostParts = useStore(s => s.lostParts);
  const dismissLostParts = useStore(s => s.dismissLostParts);
  const cancelGeneration = useStore(s => s.cancelGeneration);
  const goHome = useStore(s => s.goHome);
  const manualSnapshot = useStore(s => s.manualSnapshot);
  const saveEditedCode = useStore(s => s.saveEditedCode);
  const setSaveOpenEditor = useStore(s => s.setSaveOpenEditor);
  const retryGeneration = useStore(s => s.retryGeneration);
  const duplicateProject = useStore(s => s.duplicateProject);
  const setTab = useStore(s => s.setTab);
  const backToLive = useStore(s => s.backToLive);
  const viewSnapshot = useStore(s => s.viewSnapshot);
  const loadSnapshotBodyIfMissing = useStore(s => s.loadSnapshotBodyIfMissing);
  const restoreSnapshot = useStore(s => s.restoreSnapshot);
  const pinSnapshot = useStore(s => s.pinSnapshot);
  const renameSnapshotPrompt = useStore(s => s.renameSnapshotPrompt);
  const deleteSnapshot = useStore(s => s.deleteSnapshot);
  const vfs = useStore(s => s.vfs);
  const hasMoreSnapshots = useStore(s => s.hasMoreSnapshots);
  const loadingOlderSnapshots = useStore(s => s.loadingOlderSnapshots);
  const loadOlderSnapshots = useStore(s => s.loadOlderSnapshots);
  const loadingSnapshotBodyId = useStore(s => s.loadingSnapshotBodyId);
  const hasMoreMessages = useStore(s => s.hasMoreMessages);
  const loadingOlderMessages = useStore(s => s.loadingOlderMessages);
  const loadOlderMessages = useStore(s => s.loadOlderMessages);
  const generate = useStore(s => s.generate);
  const html = useStore(s => (s.viewing ? s.viewing.html : s.liveHtml));
  const activeSnap = useStore(s =>
    s.viewing
      ? s.viewing
      : (s.snapshots.find(item => item.id === s.liveId) ?? s.snapshots[s.snapshots.length - 1] ?? null),
  );

  const accountScope = persistenceScope().databaseName ?? 'locked';
  const isolationKey = `${accountScope}:${projectId}`;
  // A fresh token for every account and project, so an old preview can never talk to a new one.
  const { bridgeToken } = useMemo(
    () => ({ isolationKey, bridgeToken: createBridgeToken() }),
    [isolationKey],
  );

  const [mobilePane, setMobilePane] = useState<MobilePane>(() => MOBILE_PANES.find(pane => pane === rememberedPane()) ?? 'chat');
  const [historyDrawerOpen, setHistoryDrawerOpen] = useState(false);
  const [actionMenuOpen, setActionMenuOpen] = useState(false);
  const [showDiff, setShowDiff] = useState(false);
  const [editMode, setEditMode] = useState(false);
  const [switcherOpen, setSwitcherOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [prefill, setPrefill] = useState<ComposerPrefill | null>(null);
  const [runtimeError, setRuntimeError] = useState<RuntimeCrashPayload | null>(null);
  const [checkingLayout, setCheckingLayout] = useState(false);
  const [checkResult, setCheckResult] = useState<PreviewCheckResult | null>(null);

  const activeFiles = useMemo<VfsFile[]>(() => {
    if (activeSnap && vfs[activeSnap.id]?.length) return vfs[activeSnap.id];
    if (html) return [{ name: 'index.html', content: html }];
    return [];
  }, [activeSnap, vfs, html]);

  const [activeFileName, setActiveFileName] = useState<string>('index.html');
  const [codeDrafts, setCodeDrafts] = useState<Record<string, string>>({});
  const [editNote, setEditNote] = useState('');
  const [pendingAction, setPendingAction] = useState<{ label: string; run: () => void } | null>(null);

  const [historyFilter, setHistoryFilter] = useState<'all' | 'pinned'>('all');
  const [renamingSnapId, setRenamingSnapId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [confirmDeleteSnapId, setConfirmDeleteSnapId] = useState<string | null>(null);

  const iframeRef = useRef<HTMLIFrameElement>(null);
  const prefillSeqRef = useRef(0);
  const checkAbortRef = useRef<AbortController | null>(null);

  useEffect(() => rememberPane(mobilePane), [mobilePane]);
  useBackToClose(historyDrawerOpen, () => setHistoryDrawerOpen(false));

  const queuePrefill = useCallback((text: string) => {
    prefillSeqRef.current += 1;
    setPrefill({ id: prefillSeqRef.current, text });
  }, []);

  const handlePrefillConsumed = useCallback(() => {
    setPrefill(null);
  }, []);

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if ((e.target as HTMLElement | null)?.closest?.('[data-ws-menu]')) return;
      setActionMenuOpen(false);
    };
    document.addEventListener('click', onDocClick);
    return () => document.removeEventListener('click', onDocClick);
  }, []);

  useEffect(() => {
    checkAbortRef.current?.abort();
    checkAbortRef.current = null;
    setShowDiff(false);
    setEditMode(false);
    setSwitcherOpen(false);
    setHistoryDrawerOpen(false);
    setActionMenuOpen(false);
    setPrefill(null);
    setRuntimeError(null);
    setCheckingLayout(false);
    setCheckResult(null);
    setCodeDrafts({});
    setEditNote('');
    setPendingAction(null);
    setRenamingSnapId(null);
    setConfirmDeleteSnapId(null);
  }, [isolationKey]);

  useEffect(() => {
    if (activeFiles.length === 0) return;
    if (!activeFiles.some(f => f.name === activeFileName)) {
      setActiveFileName(activeFiles[0].name);
    }
  }, [activeFiles, activeFileName]);

  useEffect(() => {
    setCodeDrafts({});
    setEditNote('');
    setPendingAction(null);
  }, [activeSnap?.id]);

  const hasUnsavedCode = useMemo(() => {
    return Object.entries(codeDrafts).some(([name, content]) => {
      const orig = activeFiles.find(f => f.name === name)?.content;
      return orig !== undefined && orig !== content;
    });
  }, [codeDrafts, activeFiles]);

  const activeFileContent = useMemo(() => {
    if (activeFileName in codeDrafts) return codeDrafts[activeFileName];
    return activeFiles.find(f => f.name === activeFileName)?.content ?? html ?? '';
  }, [activeFileName, codeDrafts, activeFiles, html]);

  const commitCodeEdits = useCallback((): boolean => {
    if (!hasUnsavedCode) return true;
    const nextFiles: VfsFile[] = activeFiles.map(f => ({
      ...f,
      content: f.name in codeDrafts ? codeDrafts[f.name] : f.content,
    }));
    const indexFile = nextFiles.find(f => f.name === 'index.html');
    const nextHtml = indexFile ? indexFile.content : (html ?? '');
    const note = editNote.trim() || `Ručná úprava (${Object.keys(codeDrafts).join(', ')})`;
    const created = saveEditedCode(nextHtml, note, nextFiles);
    if (created) {
      setCodeDrafts({});
      setEditNote('');
      setPendingAction(null);
    }
    return Boolean(created);
  }, [hasUnsavedCode, activeFiles, codeDrafts, html, editNote, saveEditedCode]);

  useEffect(() => {
    if (!hasUnsavedCode) return;
    setSaveOpenEditor(commitCodeEdits);
    return () => setSaveOpenEditor(null);
  }, [hasUnsavedCode, commitCodeEdits, setSaveOpenEditor]);

  const discardCodeEdits = useCallback(() => {
    // Otherwise the action that follows would still save the discarded text.
    setSaveOpenEditor(null);
    setCodeDrafts({});
    setEditNote('');
    setPendingAction(null);
  }, [setSaveOpenEditor]);

  const guardUnsaved = useCallback(
    (label: string, run: () => void) => {
      if (hasUnsavedCode) {
        setPendingAction({ label, run });
        return;
      }
      run();
    },
    [hasUnsavedCode],
  );

  useEffect(() => {
    if (!hasUnsavedCode) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [hasUnsavedCode]);

  useEffect(() => {
    setRuntimeError(null);
    setCheckResult(null);
  }, [html]);

  // After the effect above, so the faults of the version that has just opened stay on the screen.
  useEffect(() => {
    if (checkup && checkup.snapshotId === liveId && !viewing) {
      setCheckResult({ status: 'issues', issues: checkup.issues });
    }
  }, [checkup, liveId, viewing, html]);

  useEffect(() => {
    return () => {
      checkAbortRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'p') {
        e.preventDefault();
        setSwitcherOpen(v => !v);
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's' && hasUnsavedCode) {
        e.preventDefault();
        commitCodeEdits();
      }
      if (e.key === 'Escape') {
        setHistoryDrawerOpen(false);
        setActionMenuOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [hasUnsavedCode, commitCodeEdits]);

  useEffect(() => {
    const win = iframeRef.current?.contentWindow;
    if (!win) return;
    try {
      win.postMessage(
        {
          vorkeiToken: bridgeToken,
          type: INSPECTOR_SET_MODE_TYPE,
          enabled: editMode,
        },
        '*',
      );
    } catch {
      /* iframe may not be ready yet */
    }
  }, [editMode, bridgeToken, html, showDiff, tab, mobilePane]);

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      const source = iframeRef.current?.contentWindow ?? null;
      const stored = parsePreviewStorage(event, source, bridgeToken);
      if (stored) {
        rememberPreviewStorage(isolationKey, stored);
        return;
      }
      const crash = parseRuntimeCrashMessage(event, source, bridgeToken);
      if (crash) {
        setRuntimeError(crash);
        if (crash.type === RUNTIME_CRASH_MESSAGE_TYPE) {
          queuePrefill(formatRuntimeRepairPrompt(crash));
        }
        return;
      }
      const inspected = parseInspectorMessage(event, source, bridgeToken);
      if (!inspected) return;
      if (inspected.kind === 'exit') {
        setEditMode(false);
        return;
      }
      queuePrefill(formatInspectorPrompt(inspected));
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [bridgeToken, isolationKey, queuePrefill]);

  const previewDoc = useMemo(() => {
    if (!html) return '';
    const watched = injectInspectorBridge(injectRuntimeBoundary(html, bridgeToken), bridgeToken, editMode);
    return injectPreviewStorage(keepFormsInPreview(watched), isolationKey, bridgeToken);
    // `showDiff` and `tab` remove the frame, so the next one has to start with the newest data.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [html, bridgeToken, isolationKey, showDiff, tab]);

  const runLayoutCheck = useCallback(async () => {
    if (!html) return;
    checkAbortRef.current?.abort();
    const controller = new AbortController();
    checkAbortRef.current = controller;
    setCheckingLayout(true);
    setCheckResult(null);
    try {
      const result = await checkPreview(html, { signal: controller.signal });
      if (!controller.signal.aborted) {
        setCheckResult(result);
      }
    } finally {
      if (checkAbortRef.current === controller) {
        checkAbortRef.current = null;
        setCheckingLayout(false);
      }
    }
  }, [html]);

  const cancelLayoutCheck = useCallback(() => {
    checkAbortRef.current?.abort();
    checkAbortRef.current = null;
    setCheckingLayout(false);
  }, []);

  const initialChatMeta = useMemo(() => {
    const state = useStore.getState();
    const isFreshFirstPrompt =
      state.generating && state.messages.length === 1 && state.snapshots.length === 0;
    const isExistingHistory = !isFreshFirstPrompt && state.messages.length > 0;
    return {
      isExistingHistory,
      initialSeenMessageIds: isExistingHistory ? state.messages.map(m => m.id) : [],
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isolationKey]);

  const handleFollowUp = useCallback(
    (text: string, attachments?: ComposerAttachment[]) => {
      return generate(text, undefined, attachments);
    },
    [generate],
  );

  const handleGenerateFromPlan = useCallback(
    (planText: string) => {
      const trimmed = planText.trim();
      if (!trimmed || generating) return;
      generate(BUILD_PLAN_PROMPT, undefined, [], 'code', { approvedPlan: trimmed });
    },
    [generate, generating],
  );

  const quickItems = useMemo<QuickSwitchItem[]>(() => {
    const base: QuickSwitchItem[] = [
      { id: 'view-preview', label: 'Náhľad (index.html)', meta: 'Zobrazenie' },
      { id: 'view-code', label: 'Upraviť kód', meta: 'Editor' },
      { id: 'view-diff', label: 'Porovnanie zmien (Diff)', meta: 'Verzie' },
      { id: 'view-history', label: 'Otvoriť históriu verzií', meta: 'Verzie' },
      { id: 'act:export', label: 'Exportovať projekt (HTML / ZIP / GitHub)', meta: 'Akcia' },
      { id: 'act:snapshot', label: 'Uložiť novú verziu', meta: 'Akcia' },
      { id: 'act:duplicate', label: 'Duplikovať projekt', meta: 'Akcia' },
    ];
    const fileItems: QuickSwitchItem[] = activeFiles.map(file => ({
      id: `file:${file.name}`,
      label: file.name,
      meta: 'Súbor',
    }));
    const snapItems: QuickSwitchItem[] = [...snapshots].reverse().map(snap => ({
      id: `snap:${snap.id}`,
      label: `v${snap.v} — ${snap.prompt}`,
      meta: snap.id === liveId ? 'aktívna' : snap.pinned ? 'pripnutá' : snap.time,
    }));
    return [...base, ...fileItems, ...snapItems];
  }, [snapshots, liveId, activeFiles]);

  const handleQuickSelect = useCallback(
    (item: QuickSwitchItem) => {
      if (item.id === 'view-preview') {
        setShowDiff(false);
        setTab('preview');
        setMobilePane('preview');
      } else if (item.id === 'view-code') {
        setShowDiff(false);
        setEditMode(false);
        setTab('code');
        setMobilePane('code');
      } else if (item.id === 'view-diff') {
        setEditMode(false);
        setShowDiff(true);
        setMobilePane('preview');
      } else if (item.id === 'view-history') {
        setHistoryDrawerOpen(true);
        setMobilePane('history');
      } else if (item.id === 'act:export') {
        setExportOpen(true);
      } else if (item.id === 'act:snapshot') {
        if (hasUnsavedCode) commitCodeEdits();
        else manualSnapshot();
      } else if (item.id === 'act:duplicate') {
        void duplicateProject();
      } else if (item.id.startsWith('file:')) {
        const nextName = item.id.slice(5);
        setActiveFileName(nextName);
        setShowDiff(false);
        setEditMode(false);
        setTab('code');
        setMobilePane('code');
      } else if (item.id.startsWith('snap:')) {
        const targetId = item.id.slice(5);
        guardUnsaved('prepnúť verziu', () => {
          viewSnapshot(targetId);
          setShowDiff(false);
          setTab('preview');
          setMobilePane('preview');
        });
      }
    },
    [setTab, viewSnapshot, manualSnapshot, duplicateProject, hasUnsavedCode, commitCodeEdits, guardUnsaved],
  );

  const activeCenterMode: 'preview' | 'code' | 'diff' =
    showDiff || tab === 'diff' ? 'diff' : tab === 'code' ? 'code' : 'preview';

  const visibleHistorySnapshots = useMemo(() => {
    const rev = [...snapshots].reverse();
    return historyFilter === 'pinned' ? rev.filter(item => item.pinned) : rev;
  }, [snapshots, historyFilter]);

  const previewCardMeta =
    html && activeSnap
      ? {
          title: projectTitle,
          version: activeSnap.v,
          time: activeSnap.time,
          onTry: () => {
            setShowDiff(false);
            setTab('preview');
            setMobilePane('preview');
          },
          onEdit: () => {
            queuePrefill('Uprav prosím: ');
            setMobilePane('chat');
          },
        }
      : null;

  const renderHistoryContent = (showCloseButton = false) => (
    <div className="h-full flex flex-col bg-[var(--bg-outer)]">
      <div className="h-12 px-3.5 border-b border-[var(--border)] flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2 text-[13.5px] font-semibold text-[var(--text)] whitespace-nowrap">
          <History className="w-4 h-4 text-[var(--accent)]" aria-hidden="true" />
          História verzií
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => void duplicateProject()}
            title="Duplikovať projekt"
            aria-label="Duplikovať projekt"
            className="w-8 h-8 rounded-[999px] text-[var(--muted)] hover:text-[var(--text)] hover:bg-white/[0.08] flex items-center justify-center"
          >
            <Copy className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
          {showCloseButton && (
            <button
              type="button"
              onClick={() => setHistoryDrawerOpen(false)}
              aria-label="Zavrieť históriu verzií"
              className="w-8 h-8 rounded-[999px] text-[var(--muted)] hover:text-[var(--text)] hover:bg-white/[0.08] flex items-center justify-center"
            >
              <X className="w-4 h-4" aria-hidden="true" />
            </button>
          )}
        </div>
      </div>

      <div className="px-3 pt-2.5 pb-1.5 flex items-center gap-1 shrink-0">
        <button
          type="button"
          onClick={() => setHistoryFilter('all')}
          className={`flex-1 min-h-[32px] rounded-[999px] text-[11.5px] font-medium transition-colors ${
            historyFilter === 'all'
              ? 'bg-[var(--surface-elevated)] text-[var(--text)] border border-[var(--border)]'
              : 'text-[var(--muted)] hover:text-[var(--text)] hover:bg-white/[0.04]'
          }`}
        >
          Všetky ({snapshots.length})
        </button>
        <button
          type="button"
          onClick={() => setHistoryFilter('pinned')}
          className={`flex-1 min-h-[32px] rounded-[999px] text-[11.5px] font-medium transition-colors ${
            historyFilter === 'pinned'
              ? 'bg-[var(--accent-soft)] text-[var(--accent)] border border-[var(--accent)]/30'
              : 'text-[var(--muted)] hover:text-[var(--text)] hover:bg-white/[0.04]'
          }`}
        >
          Pripnuté ({snapshots.filter(s => s.pinned).length})
        </button>
      </div>

      <div className="flex-1 overflow-y-auto vk-scroll-clean p-3 space-y-2">
        {visibleHistorySnapshots.length === 0 ? (
          <p className="text-[12.5px] text-[var(--muted)] px-2 py-3">
            {historyFilter === 'pinned'
              ? 'Zatiaľ žiadne pripnuté verzie.'
              : 'Zatiaľ žiadne uložené verzie.'}
          </p>
        ) : (
          visibleHistorySnapshots.map(snap => {
            const isLive = snap.id === liveId;
            const isViewing = snap.id === viewing?.id;
            const isRenaming = renamingSnapId === snap.id;
            const isConfirmDelete = confirmDeleteSnapId === snap.id;
            return (
              <div
                key={snap.id}
                className={`rounded-[14px] border p-3 space-y-1.5 transition-colors ${
                  isViewing || (isLive && !viewing)
                    ? 'border-[var(--accent)]/40 bg-[var(--accent-soft)]'
                    : 'border-[var(--border)] bg-[var(--surface)]'
                }`}
              >
                <div className="flex items-center justify-between text-[12px]">
                  <span className="font-mono font-semibold text-[var(--text)]">
                    v{snap.v} {isLive ? '· aktívna' : ''}
                  </span>
                  <span className="font-mono text-[11px] text-[var(--muted)] tabular-nums">
                    {snap.time}
                  </span>
                </div>

                {isRenaming ? (
                  <form
                    onSubmit={e => {
                      e.preventDefault();
                      renameSnapshotPrompt(snap.id, renameValue);
                      setRenamingSnapId(null);
                    }}
                    className="flex items-center gap-1"
                  >
                    <input
                      autoFocus
                      type="text"
                      value={renameValue}
                      onChange={e => setRenameValue(e.target.value)}
                      aria-label="Nový popis verzie"
                      className="flex-1 min-w-0 h-8 px-2.5 rounded-[10px] bg-[var(--bg-terminal)] border border-[var(--accent)]/60 text-[12px] text-[var(--text)] focus:outline-none"
                    />
                    <button
                      type="submit"
                      aria-label="Uložiť popis"
                      className="w-8 h-8 rounded-[10px] bg-[var(--accent)] text-[var(--accent-ink)] flex items-center justify-center"
                    >
                      <Check className="w-3.5 h-3.5" aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setRenamingSnapId(null)}
                      aria-label="Zrušiť premenovanie"
                      className="w-8 h-8 rounded-[10px] hover:bg-white/[0.08] text-[var(--muted)] flex items-center justify-center"
                    >
                      <X className="w-3.5 h-3.5" aria-hidden="true" />
                    </button>
                  </form>
                ) : (
                  <p className="text-[12px] text-[var(--muted)] line-clamp-2">{snap.prompt}</p>
                )}

                {isConfirmDelete ? (
                  <div className="flex items-center justify-between gap-1.5 pt-1.5 border-t border-[var(--border)]">
                    <span className="text-[11px] text-[var(--danger)]">Odstrániť v{snap.v}?</span>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteSnapId(null)}
                        className="min-h-[28px] px-2.5 rounded-[8px] border border-[var(--border-strong)] text-[11px] text-[var(--text)]"
                      >
                        Nie
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setConfirmDeleteSnapId(null);
                          void deleteSnapshot(snap.id);
                        }}
                        className="min-h-[28px] px-2.5 rounded-[8px] bg-[var(--danger)] text-[11px] font-semibold text-white"
                      >
                        Odstrániť
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="flex items-center gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() =>
                        guardUnsaved('zobraziť verziu', () => {
                          viewSnapshot(snap.id);
                          setShowDiff(false);
                          setTab('preview');
                          setMobilePane('preview');
                          setHistoryDrawerOpen(false);
                        })
                      }
                      disabled={loadingSnapshotBodyId === snap.id}
                      className="text-[11.5px] font-medium text-[var(--text)] hover:text-[var(--accent)] disabled:opacity-50"
                    >
                      {loadingSnapshotBodyId === snap.id ? 'Načítavam…' : 'Zobraziť'}
                    </button>
                    {!isLive && (
                      <button
                        type="button"
                        onClick={() =>
                          guardUnsaved('obnoviť verziu', () => {
                            restoreSnapshot(snap.id);
                            setHistoryDrawerOpen(false);
                          })
                        }
                        disabled={loadingSnapshotBodyId === snap.id}
                        className="text-[11.5px] font-medium text-[var(--accent)] hover:underline disabled:opacity-50 inline-flex items-center gap-1"
                      >
                        <RotateCcw className="w-3 h-3" aria-hidden="true" />
                        Obnoviť
                      </button>
                    )}
                    <div className="ml-auto flex items-center gap-0.5">
                      <button
                        type="button"
                        onClick={() => {
                          setRenamingSnapId(snap.id);
                          setRenameValue(snap.prompt);
                        }}
                        aria-label="Premenovať popis verzie"
                        className="w-7 h-7 rounded-[8px] text-[var(--dim)] hover:text-[var(--text)] hover:bg-white/[0.06] flex items-center justify-center"
                      >
                        <Pencil className="w-3 h-3" aria-hidden="true" />
                      </button>
                      {!isLive && (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteSnapId(snap.id)}
                          aria-label="Odstrániť verziu"
                          className="w-7 h-7 rounded-[8px] text-[var(--dim)] hover:text-[var(--danger)] hover:bg-[var(--danger-soft)] flex items-center justify-center"
                        >
                          <Trash2 className="w-3 h-3" aria-hidden="true" />
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => pinSnapshot(snap.id)}
                        aria-label={snap.pinned ? 'Odopnúť verziu' : 'Pripnúť verziu'}
                        className={`w-7 h-7 rounded-[8px] flex items-center justify-center hover:bg-white/[0.06] ${
                          snap.pinned ? 'text-[var(--accent)]' : 'text-[var(--dim)] hover:text-[var(--text)]'
                        }`}
                      >
                        <Bookmark className="w-3 h-3" aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                )}
              </div>
            );
          })
        )}

        {hasMoreSnapshots && (
          <button
            type="button"
            disabled={loadingOlderSnapshots}
            onClick={() => void loadOlderSnapshots()}
            className="w-full min-h-[38px] mt-1 rounded-[12px] border border-[var(--border)] bg-[var(--surface)] hover:bg-[var(--surface-elevated)] disabled:opacity-50 text-[12px] font-medium text-[var(--text)] transition-colors"
          >
            {loadingOlderSnapshots ? 'Načítavam…' : 'Načítať staršie verzie'}
          </button>
        )}
      </div>
    </div>
  );

  return (
    <ErrorBoundary scopeLabel="Pracovisko VORKEI" resetKeys={[isolationKey]}>
      <main className="flex-1 min-h-0 overflow-hidden flex flex-col lg:flex-row bg-[var(--bg-canvas)]">
        {/* Mobile segmented tab switcher (Chat / Náhľad / Kód / Verzie) */}
        <div
          role="tablist"
          aria-label="Prepínač panelov pracoviska"
          className="lg:hidden shrink-0 px-3 py-2 border-b border-[var(--border)] bg-[var(--bg-canvas)] grid grid-cols-4 gap-1"
        >
          {(
            [
              { id: 'chat', label: 'Chat', icon: MessageSquare },
              { id: 'preview', label: 'Náhľad', icon: Eye },
              { id: 'code', label: 'Kód', icon: Code2 },
              { id: 'history', label: 'Verzie', icon: History },
            ] as const
          ).map(item => {
            const Icon = item.icon;
            const active = mobilePane === item.id;
            return (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => {
                  setMobilePane(item.id);
                  if (item.id === 'preview') {
                    setShowDiff(false);
                    setTab('preview');
                  } else if (item.id === 'code') {
                    setShowDiff(false);
                    setEditMode(false);
                    setTab('code');
                  }
                }}
                className={`min-h-[38px] rounded-[999px] text-[12px] font-medium flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-[var(--surface-elevated)] text-[var(--text)] border border-[var(--border-strong)]'
                    : 'text-[var(--muted)] border border-transparent'
                }`}
              >
                <Icon className={`w-3.5 h-3.5 ${active ? 'text-[var(--accent)]' : ''}`} aria-hidden="true" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>

        {/* Left Chat Panel */}
        <section
          className={`${
            mobilePane === 'chat' ? 'flex' : 'hidden'
          } lg:flex flex-1 lg:flex-none lg:w-[372px] min-h-0 shrink-0 lg:border-r border-[var(--border)] bg-[var(--bg-canvas)] flex-col overflow-hidden`}
        >
          <ChatProvider
            key={isolationKey}
            accountScope={accountScope}
            projectId={projectId}
            initialSeenMessageIds={initialChatMeta.initialSeenMessageIds}
          >
            <div className="relative flex-1 min-h-0 flex flex-col overflow-hidden">
              {(liveId || decisions) && <DecisionsPanel list={decisions} onSave={saveDecisions} />}
              {hasMoreMessages && (
                <div className="px-3 pt-2.5 shrink-0 flex justify-center">
                  <button
                    type="button"
                    disabled={loadingOlderMessages}
                    onClick={() => void loadOlderMessages()}
                    className="h-7 px-3 rounded-[999px] border border-[var(--border)] bg-[var(--surface)] hover:bg-[var(--surface-elevated)] disabled:opacity-50 text-[11px] font-medium text-[var(--text)] transition-colors"
                  >
                    {loadingOlderMessages ? 'Načítavam…' : 'Načítať staršie správy'}
                  </button>
                </div>
              )}
              <MessagesList
                messages={messages}
                isExistingHistory={initialChatMeta.isExistingHistory}
                generating={generating}
                streamingPhase={streamingPhase}
                previewCard={previewCardMeta}
                onGenerateFromPlan={handleGenerateFromPlan}
                onRetry={retryGeneration}
              />
              <ChatComposer
                projectId={projectId}
                onSend={handleFollowUp}
                disabled={generating}
                generating={generating}
                onStop={cancelGeneration}
                prefill={prefill}
                onPrefillConsumed={handlePrefillConsumed}
              />
            </div>
          </ChatProvider>
        </section>

        {/* Center Preview / Code / Diff Panel */}
        <section
          className={`${
            mobilePane === 'preview' || mobilePane === 'code' ? 'flex' : 'hidden'
          } lg:flex flex-1 min-h-0 min-w-0 flex-col bg-[var(--bg-canvas)] overflow-hidden`}
        >
          <div className="min-h-[48px] px-3 py-1.5 border-b border-[var(--border)] bg-[var(--bg-canvas)] flex flex-wrap items-center justify-between gap-2 shrink-0">
            <div className="flex items-center gap-1 p-0.5 rounded-[999px] bg-[var(--surface)] border border-[var(--border)]">
              <button
                type="button"
                onClick={() => {
                  setShowDiff(false);
                  setTab('preview');
                  setMobilePane('preview');
                }}
                className={`h-7 px-3 rounded-[999px] text-[12px] font-medium inline-flex items-center gap-1.5 whitespace-nowrap transition-colors ${
                  activeCenterMode === 'preview'
                    ? 'bg-[var(--surface-elevated)] text-[var(--text)]'
                    : 'text-[var(--muted)] hover:text-[var(--text)]'
                }`}
              >
                <Eye className="w-3.5 h-3.5" aria-hidden="true" />
                Náhľad
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowDiff(false);
                  setEditMode(false);
                  setTab('code');
                  setMobilePane('code');
                }}
                className={`h-7 px-3 rounded-[999px] text-[12px] font-medium inline-flex items-center gap-1.5 whitespace-nowrap transition-colors ${
                  activeCenterMode === 'code'
                    ? 'bg-[var(--surface-elevated)] text-[var(--text)]'
                    : 'text-[var(--muted)] hover:text-[var(--text)]'
                }`}
              >
                <Code2 className="w-3.5 h-3.5" aria-hidden="true" />
                Kód
                {hasUnsavedCode && (
                  <span
                    className="w-1.5 h-1.5 rounded-full bg-[var(--amber)]"
                    title="Neuložené úpravy"
                  />
                )}
              </button>
              <button
                type="button"
                onClick={() => {
                  setEditMode(false);
                  setShowDiff(true);
                  setMobilePane('preview');
                }}
                className={`h-7 px-3 rounded-[999px] text-[12px] font-medium inline-flex items-center gap-1.5 whitespace-nowrap transition-colors ${
                  activeCenterMode === 'diff'
                    ? 'bg-[var(--surface-elevated)] text-[var(--text)]'
                    : 'text-[var(--muted)] hover:text-[var(--text)]'
                }`}
              >
                <FileDiff className="w-3.5 h-3.5" aria-hidden="true" />
                Diff
              </button>
            </div>

            <div className="flex items-center gap-1.5">
              {activeSnap && (
                <div className="hidden sm:flex items-center gap-1.5 text-[11.5px] text-[var(--muted)] font-mono tabular-nums whitespace-nowrap pr-1">
                  <span>v{activeSnap.v}</span>
                  {viewing && (
                    <button
                      type="button"
                      onClick={() => guardUnsaved('prepnúť na aktívnu verziu', backToLive)}
                      className="text-[var(--accent)] hover:underline font-sans font-medium"
                    >
                      Aktívna
                    </button>
                  )}
                </div>
              )}

              {/* Version history drawer button visible on tablet/laptop (< xl) */}
              <button
                type="button"
                onClick={() => setHistoryDrawerOpen(true)}
                aria-label="História verzií"
                title="História verzií"
                className="hidden lg:inline-flex xl:hidden h-8 px-2.5 rounded-[999px] border border-[var(--border)] bg-[var(--surface)] hover:bg-[var(--surface-elevated)] text-[12px] font-medium text-[var(--text)] items-center gap-1.5 whitespace-nowrap"
              >
                <History className="w-3.5 h-3.5 text-[var(--accent)]" aria-hidden="true" />
                <span>Verzie</span>
              </button>

              <button
                type="button"
                onClick={() => setExportOpen(true)}
                disabled={!html && !activeSnap}
                title="Exportovať HTML, ZIP alebo nahrať na GitHub"
                className="h-8 px-3 rounded-[999px] border border-[var(--border)] bg-[var(--surface)] hover:bg-[var(--surface-elevated)] disabled:opacity-40 text-[12px] font-medium text-[var(--text)] inline-flex items-center gap-1.5 whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5 text-[var(--accent)]" aria-hidden="true" />
                <span className="hidden sm:inline">Export</span>
              </button>

              {/* Frosted glass workspace actions popover (matching reference prototype) */}
              <div className="relative" data-ws-menu>
                <button
                  type="button"
                  onClick={() => setActionMenuOpen(v => !v)}
                  aria-expanded={actionMenuOpen}
                  aria-label="Viac akcií pracoviska"
                  className="w-8 h-8 rounded-[999px] border border-[var(--border)] bg-[var(--surface)] hover:bg-[var(--surface-elevated)] text-[var(--text)] flex items-center justify-center"
                >
                  <MoreHorizontal className="w-4 h-4" aria-hidden="true" />
                </button>

                {actionMenuOpen && (
                  <div
                    role="menu"
                    className="vk-glass vk-fade-slide-in absolute right-0 mt-2 w-[232px] rounded-[16px] p-1.5 shadow-[0_18px_44px_rgba(0,0,0,0.68)] z-40 flex flex-col gap-0.5"
                  >
                    {html && activeCenterMode === 'preview' && (
                      <>
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            setEditMode(v => !v);
                            setActionMenuOpen(false);
                          }}
                          className="w-full px-3 py-2 rounded-[10px] hover:bg-white/[0.08] text-[var(--text)] text-[13px] flex items-center justify-between text-left"
                        >
                          <span className="inline-flex items-center gap-2">
                            <MousePointerClick className="w-4 h-4 text-[var(--accent)]" aria-hidden="true" />
                            {editMode ? 'Ukončiť výber prvku' : 'Vybrať prvok'}
                          </span>
                        </button>
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            if (checkingLayout) cancelLayoutCheck();
                            else void runLayoutCheck();
                            setActionMenuOpen(false);
                          }}
                          className="w-full px-3 py-2 rounded-[10px] hover:bg-white/[0.08] text-[var(--text)] text-[13px] flex items-center gap-2 text-left"
                        >
                          <ScanEye className="w-4 h-4 text-[var(--muted)]" aria-hidden="true" />
                          <span>{checkingLayout ? 'Zastaviť kontrolu' : 'Skontrolovať rozloženie'}</span>
                        </button>
                        <div className="h-px bg-[var(--border)] my-1 mx-1.5" />
                      </>
                    )}

                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setActionMenuOpen(false);
                        setSwitcherOpen(true);
                      }}
                      className="w-full px-3 py-2 rounded-[10px] hover:bg-white/[0.08] text-[var(--text)] text-[13px] flex items-center justify-between text-left"
                    >
                      <span className="inline-flex items-center gap-2">
                        <Search className="w-4 h-4 text-[var(--muted)]" aria-hidden="true" />
                        Rýchly prechod
                      </span>
                      <span className="font-mono text-[11px] text-[var(--dim)]">Ctrl+P</span>
                    </button>

                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setActionMenuOpen(false);
                        if (hasUnsavedCode) commitCodeEdits();
                        else manualSnapshot();
                      }}
                      className="w-full px-3 py-2 rounded-[10px] hover:bg-white/[0.08] text-[var(--text)] text-[13px] flex items-center gap-2 text-left"
                    >
                      <Save className="w-4 h-4 text-[var(--accent)]" aria-hidden="true" />
                      <span>{hasUnsavedCode ? 'Uložiť novú verziu' : 'Vytvoriť snímku'}</span>
                    </button>

                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setActionMenuOpen(false);
                        void duplicateProject();
                      }}
                      className="w-full px-3 py-2 rounded-[10px] hover:bg-white/[0.08] text-[var(--text)] text-[13px] flex items-center gap-2 text-left"
                    >
                      <Copy className="w-4 h-4 text-[var(--muted)]" aria-hidden="true" />
                      <span>Duplikovať projekt</span>
                    </button>
                  </div>
                )}
              </div>
            </div>
          </div>

          {runtimeError && (
            <div className="px-3.5 py-2 border-b border-[var(--danger)]/30 bg-[var(--danger-soft)] flex flex-wrap items-center justify-between gap-2 text-[12px]">
              <div className="flex items-center gap-2 min-w-0 text-[var(--text)]">
                <AlertTriangle className="w-4 h-4 shrink-0 text-[var(--danger)]" aria-hidden="true" />
                <span className="truncate font-mono">{runtimeError.message}</span>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    queuePrefill(formatRuntimeRepairPrompt(runtimeError));
                    setMobilePane('chat');
                  }}
                  className="h-7 px-2.5 rounded-[10px] bg-[var(--accent)] text-[var(--accent-ink)] text-[11.5px] font-semibold inline-flex items-center gap-1 whitespace-nowrap"
                >
                  <Wrench className="w-3 h-3" aria-hidden="true" />
                  Opraviť v chate
                </button>
                <button
                  type="button"
                  onClick={() => setRuntimeError(null)}
                  aria-label="Skryť upozornenie na chybu"
                  className="text-[var(--muted)] hover:text-[var(--text)] p-1"
                >
                  <X className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              </div>
            </div>
          )}

          {lostParts && lostParts.snapshotId === liveId && !viewing && (
            <div
              role="status"
              className="px-3.5 py-2 border-b border-[var(--amber)]/35 bg-[var(--amber-soft)] flex flex-wrap items-center justify-between gap-2 text-[12px] text-[var(--text)]"
            >
              <div className="flex items-center gap-2 min-w-0">
                <AlertTriangle className="w-4 h-4 text-[var(--amber)] shrink-0" aria-hidden="true" />
                <span>{lostParts.sentence} Ak si to nechcel, vráť predošlú verziu.</span>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    setEditMode(false);
                    setShowDiff(true);
                  }}
                  className="h-7 px-2.5 rounded-[8px] border border-[var(--border-strong)] font-medium"
                >
                  Porovnať
                </button>
                <button
                  type="button"
                  onClick={() => guardUnsaved('obnoviť verziu', () => restoreSnapshot(lostParts.previousId))}
                  className="h-7 px-2.5 rounded-[8px] bg-[var(--accent)] text-[var(--accent-ink)] font-semibold"
                >
                  Vrátiť predošlú
                </button>
                <button
                  type="button"
                  onClick={dismissLostParts}
                  aria-label="Zavrieť upozornenie na chýbajúce časti"
                  className="p-1 text-[var(--muted)] hover:text-[var(--text)]"
                >
                  <X className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              </div>
            </div>
          )}

          {checkResult && (
            <div
              className={`px-3.5 py-2.5 border-b text-[12px] flex flex-col gap-2 ${
                checkResult.status === 'ok'
                  ? 'border-[var(--accent)]/30 bg-[var(--accent-soft)] text-[var(--text)]'
                  : checkResult.status === 'issues'
                    ? 'border-[var(--amber)]/30 bg-[var(--amber-soft)] text-[var(--text)]'
                    : 'border-[var(--border)] bg-[var(--surface)] text-[var(--muted)]'
              }`}
            >
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2 font-medium">
                  {checkResult.status === 'ok' ? (
                    <>
                      <CheckCircle2 className="w-4 h-4 text-[var(--accent)]" aria-hidden="true" />
                      <span>Rozloženie prešlo kontrolou na mobile, tablete aj desktope.</span>
                    </>
                  ) : checkResult.status === 'issues' ? (
                    <>
                      <AlertTriangle className="w-4 h-4 text-[var(--amber)]" aria-hidden="true" />
                      <span>
                        Kontrola našla {checkResult.issues.length}{' '}
                        {checkResult.issues.length === 1 ? 'problém' : 'problémov'}.
                      </span>
                    </>
                  ) : (
                    <span>Kontrolu sa nepodarilo dokončiť.</span>
                  )}
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  {checkResult.status === 'issues' && (
                    <button
                      type="button"
                      onClick={() => {
                        queuePrefill(repairPrompt(checkResult.issues));
                        setMobilePane('chat');
                      }}
                      className="h-7 px-2.5 rounded-[10px] bg-[var(--accent)] text-[var(--accent-ink)] text-[11.5px] font-semibold whitespace-nowrap"
                    >
                      Opraviť v chate
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setCheckResult(null)}
                    aria-label="Zavrieť výsledok kontroly"
                    className="p-1 text-[var(--muted)] hover:text-[var(--text)]"
                  >
                    <X className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                </div>
              </div>

              {checkResult.status === 'issues' && (
                <ul className="space-y-1 pl-5 list-disc text-[11.5px] text-[var(--text)]/90">
                  {checkResult.issues.slice(0, 6).map((issue, idx) => (
                    <li key={idx}>{describeIssue(issue)}</li>
                  ))}
                </ul>
              )}
            </div>
          )}

          {pendingAction && (
            <div className="px-3.5 py-2.5 border-b border-[var(--amber)]/35 bg-[var(--amber-soft)] flex flex-wrap items-center justify-between gap-2 text-[12px] text-[var(--text)]">
              <div className="flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 text-[var(--amber)] shrink-0" aria-hidden="true" />
                <span>Máš neuložené úpravy. Uložiť ich pred akciou „{pendingAction.label}“?</span>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => setPendingAction(null)}
                  className="h-7 px-2.5 rounded-[8px] border border-[var(--border-strong)] text-[var(--text)]"
                >
                  Zrušiť
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const run = pendingAction.run;
                    discardCodeEdits();
                    run();
                  }}
                  className="h-7 px-2.5 rounded-[8px] bg-[var(--danger)] text-white font-medium"
                >
                  Zahodiť
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const run = pendingAction.run;
                    if (commitCodeEdits()) run();
                  }}
                  className="h-7 px-2.5 rounded-[8px] bg-[var(--accent)] text-[var(--accent-ink)] font-semibold"
                >
                  Uložiť verziu
                </button>
              </div>
            </div>
          )}

          <div className="flex-1 min-h-0 overflow-auto vk-scroll-clean">
            {!html ? (
              <div className="h-full flex items-center justify-center p-8 text-center">
                <div className="max-w-[340px] space-y-3">
                  <p className="text-[14px] text-[var(--muted)]">
                    Tento projekt ešte nemá vygenerovaný náhľad.
                  </p>
                  <button
                    type="button"
                    onClick={goHome}
                    className="min-h-[40px] px-4 rounded-[999px] bg-[var(--accent)] text-[var(--accent-ink)] text-[13px] font-semibold"
                  >
                    Zadať nápad
                  </button>
                </div>
              </div>
            ) : activeCenterMode === 'diff' ? (
              <ErrorBoundary scopeLabel="Diff porovnanie" resetKeys={[isolationKey, activeSnap?.id]} compact>
                <SnapshotDiffView
                  snapshots={snapshots}
                  activeSnapshot={activeSnap}
                  onLoadSnapshotBody={loadSnapshotBodyIfMissing}
                />
              </ErrorBoundary>
            ) : activeCenterMode === 'code' ? (
              <ErrorBoundary scopeLabel="Editor kódu" resetKeys={[isolationKey, activeSnap?.id]} compact>
                <div className="h-full flex flex-col bg-[var(--bg-terminal)]">
                  <div className="px-3.5 py-2 border-b border-[var(--border)] bg-[var(--surface)] flex flex-wrap items-center justify-between gap-2 shrink-0">
                    <div className="flex items-center gap-2 min-w-0 flex-wrap">
                      {activeFiles.length > 1 ? (
                        <div className="flex items-center gap-1 flex-wrap">
                          {activeFiles.map(file => {
                            const dirty = file.name in codeDrafts && codeDrafts[file.name] !== file.content;
                            const selected = file.name === activeFileName;
                            return (
                              <button
                                key={file.name}
                                type="button"
                                onClick={() => setActiveFileName(file.name)}
                                className={`h-7 px-2.5 rounded-[10px] font-mono text-[11px] flex items-center gap-1.5 ${
                                  selected
                                    ? 'bg-[var(--surface-elevated)] text-[var(--text)] border border-[var(--border-strong)]'
                                    : 'text-[var(--muted)] hover:text-[var(--text)] hover:bg-white/[0.05]'
                                }`}
                              >
                                {file.name}
                                {dirty && <span className="w-1.5 h-1.5 rounded-full bg-[var(--amber)]" />}
                              </button>
                            );
                          })}
                        </div>
                      ) : (
                        <span className="font-mono text-[12px] text-[var(--text)]">
                          {activeFileName}
                        </span>
                      )}

                      {hasUnsavedCode && (
                        <span className="text-[11px] font-medium text-[var(--amber)] bg-[var(--amber-soft)] border border-[var(--amber)]/30 rounded-[999px] px-2 py-0.5 whitespace-nowrap">
                          Neuložené
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-2 flex-wrap">
                      <input
                        type="text"
                        value={editNote}
                        onChange={e => setEditNote(e.target.value)}
                        placeholder="Poznámka k verzii…"
                        aria-label="Poznámka k novej verzii"
                        className="h-7 w-[170px] px-3 rounded-[999px] bg-[var(--bg-terminal)] border border-[var(--border)] text-[12px] text-[var(--text)] placeholder:text-[var(--muted)] focus:outline-none focus:border-[var(--accent)]/60"
                      />
                      {hasUnsavedCode && (
                        <button
                          type="button"
                          onClick={discardCodeEdits}
                          className="h-7 px-2.5 rounded-[999px] border border-[var(--border)] hover:bg-white/[0.06] text-[12px] text-[var(--muted)] whitespace-nowrap"
                        >
                          Zahodiť
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={!hasUnsavedCode}
                        onClick={commitCodeEdits}
                        title="Uložiť úpravy ako novú verziu (Ctrl+S)"
                        className="h-7 px-3 rounded-[999px] bg-[var(--accent)] disabled:opacity-40 text-[var(--accent-ink)] text-[12px] font-semibold inline-flex items-center gap-1.5 whitespace-nowrap"
                      >
                        <Save className="w-3.5 h-3.5" aria-hidden="true" />
                        Uložiť verziu
                      </button>
                    </div>
                  </div>

                  <textarea
                    value={activeFileContent}
                    onChange={e => {
                      const val = e.target.value;
                      setCodeDrafts(prev => {
                        const orig = activeFiles.find(f => f.name === activeFileName)?.content;
                        if (orig === val) {
                          const next = { ...prev };
                          delete next[activeFileName];
                          return next;
                        }
                        return { ...prev, [activeFileName]: val };
                      });
                    }}
                    spellCheck={false}
                    aria-label={`Editor súboru ${activeFileName}`}
                    className="flex-1 w-full min-h-[280px] p-4 bg-[var(--bg-terminal)] text-[var(--text)] font-mono text-[12.5px] leading-[1.6] resize-none focus:outline-none"
                  />
                </div>
              </ErrorBoundary>
            ) : (
              <ErrorBoundary scopeLabel="Náhľad projektu" resetKeys={[isolationKey, activeSnap?.id]} compact>
                <iframe
                  ref={iframeRef}
                  // A new frame for new content: changing it in place would add a step to the Back button.
                  key={`${isolationKey}:${activeSnap?.id}:${html ? 'full' : 'empty'}`}
                  title="Náhľad projektu"
                  sandbox={PREVIEW_SANDBOX}
                  srcDoc={previewDoc}
                  className="w-full h-full min-h-[320px] border-0 bg-[var(--bg-canvas)]"
                />
              </ErrorBoundary>
            )}
          </div>
        </section>

        {/* Mobile full-height History pane */}
        {mobilePane === 'history' && (
          <section className="lg:hidden flex-1 min-h-0 flex flex-col overflow-hidden">
            {renderHistoryContent(false)}
          </section>
        )}

        {/* Desktop persistent right snapshot history rail (xl+) */}
        <aside className="hidden xl:flex w-[268px] shrink-0 border-l border-[var(--border)] flex-col overflow-hidden">
          {renderHistoryContent(false)}
        </aside>

        {/* Tablet/laptop slide-over frosted glass history drawer (lg to xl) */}
        {historyDrawerOpen && (
          <div className="xl:hidden fixed inset-0 z-50 flex justify-end">
            <button
              type="button"
              aria-label="Zavrieť históriu verzií"
              className="fixed inset-0 bg-black/60 backdrop-blur-[4px]"
              onClick={() => setHistoryDrawerOpen(false)}
            />
            <aside className="relative z-10 w-[310px] max-w-[88vw] h-[100dvh] vk-glass border-l border-[var(--border-strong)] shadow-2xl overflow-hidden">
              {renderHistoryContent(true)}
            </aside>
          </div>
        )}

        <QuickFileSwitcher
          open={switcherOpen}
          onClose={() => setSwitcherOpen(false)}
          items={quickItems}
          onSelect={handleQuickSelect}
          title="Rýchly prechod a akcie"
          placeholder="Hľadaj súbor, verziu alebo akciu (bez diakritiky)…"
        />
        {exportOpen && (
          <Suspense fallback={null}>
            <ExportSheet open={exportOpen} onClose={() => setExportOpen(false)} />
          </Suspense>
        )}
      </main>
    </ErrorBoundary>
  );
}

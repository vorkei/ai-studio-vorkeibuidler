import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import {
  Code2,
  Copy,
  Download,
  Eye,
  FileDiff,
  History,
  LayoutTemplate,
  MessageSquare,
  Monitor,
  MoreHorizontal,
  MousePointerClick,
  Save,
  ScanEye,
  Search,
  Smartphone,
  Tablet,
} from 'lucide-react';
import { ErrorBoundary } from '../../components/ErrorBoundary';
import { Button, Dialog, EmptyState, IconButton, Input, Menu, Notice, Segmented, Skeleton, type MenuAction } from '../../components/ui';
import type { VfsFile } from '../../lib/vfs/filesFor';
import { rememberedPane, rememberPane } from '../../lib/navigation';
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
import { HistoryPanel } from './HistoryPanel';
import { DEVICES, DeviceStage, HISTORY_RAIL_FROM, SplitHandle, useChatWidth, useHistoryShown, type DeviceId } from './layout';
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

const DEVICE_ICONS: Record<DeviceId, typeof Eye> = { phone: Smartphone, tablet: Tablet, full: Monitor };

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
  const vfs = useStore(s => s.vfs);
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
  const [historyShown, setHistoryShown] = useHistoryShown();
  const [chatWidth, setChatWidth] = useChatWidth();
  const [device, setDevice] = useState<DeviceId>('full');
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

  const iframeRef = useRef<HTMLIFrameElement>(null);
  const prefillSeqRef = useRef(0);
  const checkAbortRef = useRef<AbortController | null>(null);

  useEffect(() => rememberPane(mobilePane), [mobilePane]);

  const queuePrefill = useCallback((text: string) => {
    prefillSeqRef.current += 1;
    setPrefill({ id: prefillSeqRef.current, text });
  }, []);

  const handlePrefillConsumed = useCallback(() => {
    setPrefill(null);
  }, []);

  useEffect(() => {
    checkAbortRef.current?.abort();
    checkAbortRef.current = null;
    setShowDiff(false);
    setEditMode(false);
    setSwitcherOpen(false);
    setHistoryDrawerOpen(false);
    setPrefill(null);
    setRuntimeError(null);
    setCheckingLayout(false);
    setCheckResult(null);
    setCodeDrafts({});
    setEditNote('');
    setPendingAction(null);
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
      { id: 'view-diff', label: 'Porovnanie zmien', meta: 'Verzie' },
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
      label: `v${snap.v}: ${snap.prompt}`,
      meta: snap.id === liveId ? 'aktívna' : snap.pinned ? 'pripnutá' : snap.time,
    }));
    return [...base, ...fileItems, ...snapItems];
  }, [snapshots, liveId, activeFiles]);

  const openHistory = useCallback(() => {
    if (window.innerWidth >= HISTORY_RAIL_FROM) setHistoryShown(true);
    else if (window.innerWidth >= 1024) setHistoryDrawerOpen(true);
  }, [setHistoryShown]);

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
        openHistory();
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
    [setTab, viewSnapshot, manualSnapshot, duplicateProject, hasUnsavedCode, commitCodeEdits, guardUnsaved, openHistory],
  );

  const activeCenterMode: 'preview' | 'code' | 'diff' =
    showDiff || tab === 'diff' ? 'diff' : tab === 'code' ? 'code' : 'preview';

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

  // A phone shows one pane, so the tab says that there is a version nobody has looked at yet.
  const seenVersion = useRef(liveId);
  const [newVersion, setNewVersion] = useState(false);
  useEffect(() => {
    if (mobilePane === 'preview' || !liveId) {
      seenVersion.current = liveId;
      setNewVersion(false);
    } else if (seenVersion.current !== liveId) {
      seenVersion.current = liveId;
      setNewVersion(true);
    }
  }, [liveId, mobilePane]);
  useEffect(() => setNewVersion(false), [isolationKey]);

  const openCenter = (mode: 'preview' | 'code' | 'diff') => {
    if (mode !== 'preview') setEditMode(false);
    setShowDiff(mode === 'diff');
    if (mode !== 'diff') setTab(mode);
    setMobilePane(mode === 'code' ? 'code' : 'preview');
  };

  const history = (onClose?: () => void) => (
    <HistoryPanel
      onClose={onClose}
      onShow={id =>
        guardUnsaved('zobraziť verziu', () => {
          viewSnapshot(id);
          openCenter('preview');
          setHistoryDrawerOpen(false);
        })
      }
      onRestore={id =>
        guardUnsaved('obnoviť verziu', () => {
          restoreSnapshot(id);
          setHistoryDrawerOpen(false);
        })
      }
    />
  );

  const menuIcon = (Icon: typeof Eye) => <Icon aria-hidden="true" />;
  const actions: MenuAction[] = [
    ...(html && activeCenterMode === 'preview'
      ? [
          {
            id: 'pick',
            label: editMode ? 'Ukončiť výber prvku' : 'Vybrať prvok',
            hint: 'Ukáž, čo má AI zmeniť',
            icon: menuIcon(MousePointerClick),
            onSelect: () => setEditMode(v => !v),
          },
          {
            id: 'check',
            label: checkingLayout ? 'Zastaviť kontrolu' : 'Skontrolovať rozloženie',
            icon: menuIcon(ScanEye),
            onSelect: () => (checkingLayout ? cancelLayoutCheck() : void runLayoutCheck()),
          },
        ]
      : []),
    ...(snapshots.length > 0
      ? [
          {
            id: 'diff',
            label: 'Porovnať verzie',
            icon: menuIcon(FileDiff),
            compactOnly: true,
            onSelect: () => openCenter('diff'),
          },
        ]
      : []),
    { id: 'find', label: 'Rýchly prechod', hint: 'Ctrl+P', icon: menuIcon(Search), onSelect: () => setSwitcherOpen(true) },
    {
      id: 'save',
      label: hasUnsavedCode ? 'Uložiť novú verziu' : 'Vytvoriť snímku',
      icon: menuIcon(Save),
      onSelect: () => (hasUnsavedCode ? void commitCodeEdits() : void manualSnapshot()),
    },
    { id: 'copy', label: 'Duplikovať projekt', icon: menuIcon(Copy), onSelect: () => void duplicateProject() },
  ];

  const repairInChat = (prompt: string) => {
    queuePrefill(prompt);
    setMobilePane('chat');
  };

  const notices = (
    <>
      {runtimeError && (
        <Notice
          tone="error"
          role="alert"
          onClose={() => setRuntimeError(null)}
          closeLabel="Skryť upozornenie na chybu"
          actions={
            <Button onClick={() => repairInChat(formatRuntimeRepairPrompt(runtimeError))}>Opraviť v chate</Button>
          }
        >
          V aplikácii nastala chyba: <span className="font-mono text-caption">{runtimeError.message}</span>
        </Notice>
      )}

      {lostParts && lostParts.snapshotId === liveId && !viewing && (
        <Notice
          tone="warn"
          role="status"
          onClose={dismissLostParts}
          closeLabel="Zavrieť upozornenie na chýbajúce časti"
          actions={
            <>
              <Button
                onClick={() => {
                  setEditMode(false);
                  setShowDiff(true);
                }}
              >
                Porovnať
              </Button>
              <Button
                variant="primary"
                onClick={() => guardUnsaved('obnoviť verziu', () => restoreSnapshot(lostParts.previousId))}
              >
                Vrátiť predošlú
              </Button>
            </>
          }
        >
          <span>{lostParts.sentence} Ak si to nechcel, vráť predošlú verziu.</span>
        </Notice>
      )}

      {checkResult && (
        <Notice
          tone={checkResult.status === 'ok' ? 'ok' : checkResult.status === 'issues' ? 'warn' : 'info'}
          role="status"
          onClose={() => setCheckResult(null)}
          closeLabel="Zavrieť výsledok kontroly"
          actions={
            checkResult.status === 'issues' && (
              <Button onClick={() => repairInChat(repairPrompt(checkResult.issues))}>Opraviť v chate</Button>
            )
          }
        >
          {checkResult.status === 'ok' ? (
            <span>Rozloženie prešlo kontrolou na mobile, tablete aj desktope.</span>
          ) : checkResult.status === 'issues' ? (
            <>
              <span>
                Kontrola našla {checkResult.issues.length} {checkResult.issues.length === 1 ? 'problém' : 'problémov'}.
              </span>
              <ul className="pl-4 list-disc text-muted">
                {checkResult.issues.slice(0, 6).map((issue, idx) => (
                  <li key={idx}>{describeIssue(issue)}</li>
                ))}
              </ul>
            </>
          ) : (
            <span>Kontrolu sa nepodarilo dokončiť.</span>
          )}
        </Notice>
      )}

      {pendingAction && (
        <Notice
          tone="warn"
          role="alert"
          actions={
            <>
              <Button onClick={() => setPendingAction(null)}>Zrušiť</Button>
              <Button
                variant="danger"
                onClick={() => {
                  const run = pendingAction.run;
                  discardCodeEdits();
                  run();
                }}
              >
                Zahodiť
              </Button>
              <Button
                variant="primary"
                onClick={() => {
                  const run = pendingAction.run;
                  if (commitCodeEdits()) run();
                }}
              >
                Uložiť verziu
              </Button>
            </>
          }
        >
          Máš neuložené úpravy. Uložiť ich pred akciou „{pendingAction.label}“?
        </Notice>
      )}
    </>
  );

  return (
    <ErrorBoundary scopeLabel="Pracovisko VORKEI" resetKeys={[isolationKey]}>
      <main className="flex-1 min-h-0 overflow-hidden flex flex-col lg:flex-row bg-canvas">
        <h1 className="sr-only">{projectTitle}</h1>
        <div className="lg:hidden shrink-0 px-3 py-2 border-b border-line">
          <Segmented
            kind="tab"
            label="Prepínač panelov pracoviska"
            className="w-full"
            options={[
              { id: 'chat', label: 'Chat', icon: <MessageSquare className="max-sm:hidden" aria-hidden="true" /> },
              {
                id: 'preview',
                label: 'Náhľad',
                icon: <Eye className="max-sm:hidden" aria-hidden="true" />,
                mark: newVersion && (
                  <span className="w-2 h-2 shrink-0 rounded-pill bg-accent" title="Nová verzia">
                    <span className="sr-only">nová verzia</span>
                  </span>
                ),
              },
              { id: 'code', label: 'Kód', icon: <Code2 className="max-sm:hidden" aria-hidden="true" /> },
              { id: 'history', label: 'Verzie', icon: <History className="max-sm:hidden" aria-hidden="true" /> },
            ]}
            value={mobilePane}
            onChange={(pane: MobilePane) => (pane === 'preview' || pane === 'code' ? openCenter(pane) : setMobilePane(pane))}
          />
        </div>

        <section
          aria-label="Chat"
          style={{ '--chat': `${chatWidth}px` } as CSSProperties}
          className={`${
            mobilePane === 'chat' ? 'flex' : 'hidden'
          } lg:flex flex-1 lg:flex-none lg:w-(--chat) lg:max-w-3/5 min-h-0 flex-col overflow-hidden`}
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
                <Button
                  variant="ghost"
                  className="mt-2 self-center"
                  busy={loadingOlderMessages}
                  disabled={loadingOlderMessages}
                  onClick={() => void loadOlderMessages()}
                >
                  {loadingOlderMessages ? 'Načítavam…' : 'Načítať staršie správy'}
                </Button>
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

        <SplitHandle width={chatWidth} onChange={setChatWidth} />

        <section
          aria-label="Aplikácia"
          className={`${
            mobilePane === 'preview' || mobilePane === 'code' ? 'flex' : 'hidden'
          } lg:flex flex-1 min-h-0 min-w-0 flex-col overflow-hidden`}
        >
          <div className="px-3 py-2 border-b border-line flex flex-wrap items-center gap-2 shrink-0">
            <Segmented
              kind="toggle"
              label="Čo vidíš"
              className="max-lg:hidden"
              options={[
                { id: 'preview', label: 'Náhľad' },
                {
                  id: 'code',
                  label: 'Kód',
                  mark: hasUnsavedCode && <span className="w-2 h-2 shrink-0 rounded-pill bg-amber" title="Neuložené úpravy" />,
                },
                { id: 'diff', label: 'Zmeny' },
              ]}
              value={activeCenterMode}
              onChange={openCenter}
            />
            {html && activeCenterMode === 'preview' && (
              <Segmented
                kind="radio"
                label="Šírka náhľadu"
                className="max-lg:hidden"
                options={DEVICES.map(({ id, label }) => {
                  const Icon = DEVICE_ICONS[id];
                  return { id, label, iconOnly: true, icon: <Icon aria-hidden="true" /> };
                })}
                value={device}
                onChange={setDevice}
              />
            )}
            {activeSnap && (
              <span className="text-ui text-muted tabular-nums whitespace-nowrap">
                <span className="lg:max-xl:hidden">Verzia </span>
                {activeSnap.v}
              </span>
            )}
            {viewing && (
              <Button size="tight" onClick={() => guardUnsaved('prepnúť na aktívnu verziu', backToLive)}>
                Späť na aktívnu
              </Button>
            )}

            <div className="ml-auto flex items-center gap-1">
              <IconButton
                label={historyShown ? 'Skryť históriu verzií' : 'Ukázať históriu verzií'}
                className="max-xl:hidden"
                aria-pressed={historyShown}
                variant={historyShown ? 'secondary' : 'ghost'}
                onClick={() => setHistoryShown(!historyShown)}
              >
                <History aria-hidden="true" />
              </IconButton>
              <IconButton label="História verzií" className="max-lg:hidden xl:hidden" onClick={() => setHistoryDrawerOpen(true)}>
                <History aria-hidden="true" />
              </IconButton>
              <Button
                size="tight"
                variant="ghost"
                icon={<Download className="w-4 h-4" aria-hidden="true" />}
                onClick={() => setExportOpen(true)}
                disabled={!html && !activeSnap}
                title="Exportovať HTML, ZIP alebo nahrať na GitHub"
              >
                Export
              </Button>
              <Menu
                label="Akcie pracoviska"
                items={actions}
                trigger={props => (
                  <IconButton label="Viac akcií pracoviska" {...props}>
                    <MoreHorizontal aria-hidden="true" />
                  </IconButton>
                )}
              />
            </div>
          </div>

          <div className="shrink-0 max-h-1/2 overflow-y-auto px-3 space-y-2 *:first:mt-2 *:last:mb-2">{notices}</div>

          <div className="flex-1 min-h-0 overflow-auto vk-scroll-clean">
            {!html ? (
              generating ? (
                <div role="status" className="h-full flex flex-col gap-4 p-6">
                  <p className="text-ui text-muted">Prvá verzia sa práve tvorí. Hneď ako bude hotová, ukáže sa tu.</p>
                  <Skeleton className="h-12" />
                  <div className="flex-1 grid grid-cols-3 gap-4">
                    <Skeleton className="col-span-2" />
                    <Skeleton />
                  </div>
                </div>
              ) : (
                <div className="h-full flex items-center justify-center">
                  <EmptyState
                    icon={<LayoutTemplate aria-hidden="true" />}
                    title="Zatiaľ tu nie je čo ukázať"
                    action={<Button onClick={goHome}>Zadať nápad</Button>}
                  >
                    Napíš v chate, akú aplikáciu chceš, a jej náhľad sa ukáže tu.
                  </EmptyState>
                </div>
              )
            ) : activeCenterMode === 'diff' ? (
              <ErrorBoundary scopeLabel="Porovnanie verzií" resetKeys={[isolationKey, activeSnap?.id]} compact>
                <SnapshotDiffView
                  snapshots={snapshots}
                  activeSnapshot={activeSnap}
                  onLoadSnapshotBody={loadSnapshotBodyIfMissing}
                />
              </ErrorBoundary>
            ) : activeCenterMode === 'code' ? (
              <ErrorBoundary scopeLabel="Editor kódu" resetKeys={[isolationKey, activeSnap?.id]} compact>
                <div className="h-full flex flex-col bg-code">
                  <div className="px-3 py-2 border-b border-line flex flex-wrap items-center gap-2 shrink-0">
                    {activeFiles.length > 1 ? (
                      <Segmented
                        kind="toggle"
                        label="Súbory"
                        className="max-w-full overflow-x-auto vk-scroll-clean"
                        options={activeFiles.map(file => ({
                          id: file.name,
                          label: file.name,
                          mark: file.name in codeDrafts && codeDrafts[file.name] !== file.content && (
                            <span className="w-2 h-2 shrink-0 rounded-pill bg-amber" title="Neuložené" />
                          ),
                        }))}
                        value={activeFileName}
                        onChange={setActiveFileName}
                      />
                    ) : (
                      <span className="px-1 font-mono text-ui text-muted">{activeFileName}</span>
                    )}
                    {hasUnsavedCode && (
                      <div className="flex-1 flex flex-wrap items-center justify-end gap-2">
                        <Input
                          value={editNote}
                          onChange={e => setEditNote(e.target.value)}
                          placeholder="Poznámka k verzii…"
                          aria-label="Poznámka k novej verzii"
                          className="flex-1 basis-40 max-w-xs"
                        />
                        <Button size="tight" variant="ghost" onClick={discardCodeEdits}>
                          Zahodiť
                        </Button>
                        <Button
                          size="tight"
                          variant="primary"
                          onClick={commitCodeEdits}
                          title="Uložiť úpravy ako novú verziu (Ctrl+S)"
                        >
                          Uložiť verziu
                        </Button>
                      </div>
                    )}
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
                    className="flex-1 w-full min-h-72 p-4 bg-code text-ink font-mono text-ui resize-none focus-visible:-outline-offset-2"
                  />
                </div>
              </ErrorBoundary>
            ) : (
              <ErrorBoundary scopeLabel="Náhľad projektu" resetKeys={[isolationKey, activeSnap?.id]} compact>
                <DeviceStage device={device}>
                  <iframe
                    ref={iframeRef}
                    // A new frame for new content: changing it in place would add a step to the Back button.
                    key={`${isolationKey}:${activeSnap?.id}:${html ? 'full' : 'empty'}`}
                    title="Náhľad projektu"
                    sandbox={PREVIEW_SANDBOX}
                    srcDoc={previewDoc}
                    className="w-full h-full border-0 bg-canvas animate-fade"
                  />
                </DeviceStage>
              </ErrorBoundary>
            )}
          </div>
        </section>

        {mobilePane === 'history' && (
          <section aria-label="Verzie" className="lg:hidden flex-1 min-h-0">
            {history()}
          </section>
        )}
        {historyShown && (
          <aside aria-label="Verzie" className="hidden xl:block w-72 shrink-0 border-l border-line">
            {history(() => setHistoryShown(false))}
          </aside>
        )}
        <Dialog
          open={historyDrawerOpen}
          onClose={() => setHistoryDrawerOpen(false)}
          title="História verzií"
          place="right"
          bare
        >
          {history(() => setHistoryDrawerOpen(false))}
        </Dialog>

        <QuickFileSwitcher
          open={switcherOpen}
          onClose={() => setSwitcherOpen(false)}
          items={quickItems}
          onSelect={handleQuickSelect}
          title="Rýchly prechod a akcie"
          placeholder="Hľadaj súbor, verziu alebo akciu"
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

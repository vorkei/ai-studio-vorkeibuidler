import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { Code2, Eye, History, LayoutTemplate, MessageSquare } from 'lucide-react';
import { ErrorBoundary } from '../../components/ErrorBoundary';
import { Button, Dialog, EmptyState, Segmented, Skeleton } from '../../components/ui';
import { rememberedPane, rememberPane } from '../../lib/navigation';
import { persistenceScope } from '../../services/persistence/db';
import { useStore } from '../../stores/useAppStore';
import type { ComposerPrefill } from '../chat';
import { QuickFileSwitcher, type QuickSwitchItem } from '../editor/QuickFileSwitcher';
import { ChatPane } from './ChatPane';
import { CodePane } from './CodePane';
import { HistoryPanel } from './HistoryPanel';
import { DeviceStage, HISTORY_RAIL_FROM, SplitHandle, useChatWidth, useHistoryShown, type DeviceId } from './layout';
import { PREVIEW_SANDBOX } from './previewDocument';
import { SnapshotDiffView } from './SnapshotDiffView';
import { useCodeEdits } from './useCodeEdits';
import { useLayoutCheck } from './useLayoutCheck';
import { usePreviewFrame } from './usePreviewFrame';
import { WorkspaceNotices } from './WorkspaceNotices';
import { WorkspaceToolbar, type CenterMode } from './WorkspaceToolbar';

const ExportSheet = lazy(() =>
  import('../../components/ExportSheet').then(m => ({ default: m.ExportSheet })),
);

const MOBILE_PANES = ['chat', 'preview', 'code', 'history'] as const;
type MobilePane = (typeof MOBILE_PANES)[number];

export function Workspace() {
  const projectId = useStore(s => s.projectId);
  const projectTitle = useStore(s => s.projectTitle);
  const snapshots = useStore(s => s.snapshots);
  const liveId = useStore(s => s.liveId);
  const tab = useStore(s => s.tab);
  const generating = useStore(s => s.generating);
  const goHome = useStore(s => s.goHome);
  const manualSnapshot = useStore(s => s.manualSnapshot);
  const duplicateProject = useStore(s => s.duplicateProject);
  const setTab = useStore(s => s.setTab);
  const viewSnapshot = useStore(s => s.viewSnapshot);
  const loadSnapshotBodyIfMissing = useStore(s => s.loadSnapshotBodyIfMissing);
  const restoreSnapshot = useStore(s => s.restoreSnapshot);
  const html = useStore(s => (s.viewing ? s.viewing.html : s.liveHtml));
  const activeSnap = useStore(s =>
    s.viewing
      ? s.viewing
      : (s.snapshots.find(item => item.id === s.liveId) ?? s.snapshots[s.snapshots.length - 1] ?? null),
  );

  const accountScope = persistenceScope().databaseName ?? 'locked';
  const isolationKey = `${accountScope}:${projectId}`;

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
  const prefillSeqRef = useRef(0);

  useEffect(() => rememberPane(mobilePane), [mobilePane]);

  const queuePrefill = useCallback((text: string) => {
    prefillSeqRef.current += 1;
    setPrefill({ id: prefillSeqRef.current, text });
  }, []);

  const handlePrefillConsumed = useCallback(() => {
    setPrefill(null);
  }, []);

  useEffect(() => {
    setShowDiff(false);
    setEditMode(false);
    setSwitcherOpen(false);
    setHistoryDrawerOpen(false);
    setPrefill(null);
  }, [isolationKey]);

  const edits = useCodeEdits(isolationKey, activeSnap, html);
  const { activeFiles, setActiveFileName, hasUnsavedCode, commitCodeEdits, guardUnsaved } = edits;
  const check = useLayoutCheck(isolationKey, html);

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

  const { iframeRef, previewDoc, runtimeError, setRuntimeError } = usePreviewFrame({
    isolationKey,
    html,
    editMode,
    setEditMode,
    queuePrefill,
    showDiff,
    tab,
    mobilePane,
  });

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
    [setTab, setActiveFileName, viewSnapshot, manualSnapshot, duplicateProject, hasUnsavedCode, commitCodeEdits, guardUnsaved, openHistory],
  );

  const activeCenterMode: CenterMode =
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

  const openCenter = (mode: CenterMode) => {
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

  const repairInChat = (prompt: string) => {
    queuePrefill(prompt);
    setMobilePane('chat');
  };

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
          <ChatPane
            isolationKey={isolationKey}
            accountScope={accountScope}
            previewCard={previewCardMeta}
            prefill={prefill}
            onPrefillConsumed={handlePrefillConsumed}
          />
        </section>

        <SplitHandle width={chatWidth} onChange={setChatWidth} />

        <section
          aria-label="Aplikácia"
          className={`${
            mobilePane === 'preview' || mobilePane === 'code' ? 'flex' : 'hidden'
          } lg:flex flex-1 min-h-0 min-w-0 flex-col overflow-hidden`}
        >
          <WorkspaceToolbar
            html={html}
            activeSnap={activeSnap}
            activeCenterMode={activeCenterMode}
            openCenter={openCenter}
            device={device}
            setDevice={setDevice}
            editMode={editMode}
            onToggleEditMode={() => setEditMode(v => !v)}
            historyShown={historyShown}
            setHistoryShown={setHistoryShown}
            onOpenHistoryDrawer={() => setHistoryDrawerOpen(true)}
            onOpenSwitcher={() => setSwitcherOpen(true)}
            onExport={() => setExportOpen(true)}
            edits={edits}
            check={check}
          />

          <div className="shrink-0 max-h-1/2 overflow-y-auto px-3 space-y-2 *:first:mt-2 *:last:mb-2">
            <WorkspaceNotices
              edits={edits}
              check={check}
              runtimeError={runtimeError}
              onHideRuntimeError={() => setRuntimeError(null)}
              repairInChat={repairInChat}
              onCompare={() => {
                setEditMode(false);
                setShowDiff(true);
              }}
            />
          </div>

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
                <CodePane edits={edits} />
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

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Bookmark,
  CheckCircle2,
  Code2,
  Eye,
  FileDiff,
  History,
  MousePointerClick,
  RotateCcw,
  Save,
  ScanEye,
  Search,
  Wrench,
  X,
} from 'lucide-react';
import { ErrorBoundary } from '../../components/ErrorBoundary';
import { persistenceScope } from '../../services/persistence/db';
import { useStore } from '../../stores/useAppStore';
import { ChatComposer, ChatProvider, MessagesList, type ComposerPrefill } from '../chat';
import { QuickFileSwitcher, type QuickSwitchItem } from '../editor/QuickFileSwitcher';
import {
  INSPECTOR_SET_MODE_TYPE,
  formatInspectorPrompt,
  injectInspectorBridge,
  parseInspectorMessage,
} from './inspectorBridge';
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

export function Workspace() {
  const projectId = useStore(s => s.projectId);
  const messages = useStore(s => s.messages);
  const snapshots = useStore(s => s.snapshots);
  const liveId = useStore(s => s.liveId);
  const viewing = useStore(s => s.viewing);
  const tab = useStore(s => s.tab);
  const generating = useStore(s => s.generating);
  const goHome = useStore(s => s.goHome);
  const manualSnapshot = useStore(s => s.manualSnapshot);
  const setTab = useStore(s => s.setTab);
  const backToLive = useStore(s => s.backToLive);
  const viewSnapshot = useStore(s => s.viewSnapshot);
  const restoreSnapshot = useStore(s => s.restoreSnapshot);
  const pinSnapshot = useStore(s => s.pinSnapshot);
  const generate = useStore(s => s.generate);
  const html = useStore(s => (s.viewing ? s.viewing.html : s.liveHtml));
  const activeSnap = useStore(s =>
    s.viewing
      ? s.viewing
      : (s.snapshots.find(item => item.id === s.liveId) ?? s.snapshots[s.snapshots.length - 1] ?? null),
  );

  const accountScope = persistenceScope().databaseName ?? 'locked';
  const isolationKey = `${accountScope}:${projectId}`;

  // Per-account/project token keeps iframe bridges strictly isolated across switches.
  const bridgeToken = useMemo(() => createBridgeToken(), [isolationKey]);

  // Local workspace UI states so PR #67 store (useAppStore.ts) remains untouched.
  const [showDiff, setShowDiff] = useState(false);
  const [editMode, setEditMode] = useState(false);
  const [switcherOpen, setSwitcherOpen] = useState(false);
  const [prefill, setPrefill] = useState<ComposerPrefill | null>(null);
  const [runtimeError, setRuntimeError] = useState<RuntimeCrashPayload | null>(null);
  const [checkingLayout, setCheckingLayout] = useState(false);
  const [checkResult, setCheckResult] = useState<PreviewCheckResult | null>(null);

  const iframeRef = useRef<HTMLIFrameElement>(null);
  const prefillSeqRef = useRef(0);
  const checkAbortRef = useRef<AbortController | null>(null);

  const queuePrefill = useCallback((text: string) => {
    prefillSeqRef.current += 1;
    setPrefill({ id: prefillSeqRef.current, text });
  }, []);

  const handlePrefillConsumed = useCallback(() => {
    setPrefill(null);
  }, []);

  // Reset transient bridge/audit states when switching account or project.
  useEffect(() => {
    checkAbortRef.current?.abort();
    checkAbortRef.current = null;
    setShowDiff(false);
    setEditMode(false);
    setSwitcherOpen(false);
    setPrefill(null);
    setRuntimeError(null);
    setCheckingLayout(false);
    setCheckResult(null);
  }, [isolationKey]);

  // Clear stale runtime error banner whenever active HTML changes.
  useEffect(() => {
    setRuntimeError(null);
    setCheckResult(null);
  }, [html]);

  // Abort pending layout check on unmount.
  useEffect(() => {
    return () => {
      checkAbortRef.current?.abort();
    };
  }, []);

  // Global Ctrl+P / Cmd+P quick switcher inside Workspace.
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'p') {
        e.preventDefault();
        setSwitcherOpen(v => !v);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  // Sync edit mode toggle into the mounted preview iframe.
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
  }, [editMode, bridgeToken, html, showDiff, tab]);

  // Listen to hardened iframe messages (runtime errors + inspector events).
  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      const source = iframeRef.current?.contentWindow ?? null;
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
  }, [bridgeToken, queuePrefill]);

  const previewDoc = useMemo(() => {
    if (!html) return '';
    return injectInspectorBridge(injectRuntimeBoundary(html, bridgeToken), bridgeToken, editMode);
    // Do not rebuild iframe srcDoc merely when editMode toggles — postMessage handles toggling smoothly.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [html, bridgeToken]);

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

  // Snapshot initial chat history strictly once per accountScope:projectId mount.
  const initialChatMeta = useMemo(() => {
    const state = useStore.getState();
    const isFreshFirstPrompt =
      state.generating && state.messages.length === 1 && state.snapshots.length === 0;
    const isExistingHistory = !isFreshFirstPrompt && state.messages.length > 0;
    return {
      isExistingHistory,
      initialSeenMessageIds: isExistingHistory ? state.messages.map(m => m.id) : [],
    };
    // Intentionally re-computed only when accountScope or projectId changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isolationKey]);

  const handleFollowUp = useCallback(
    (text: string) => {
      generate(text);
    },
    [generate],
  );

  const quickItems = useMemo<QuickSwitchItem[]>(() => {
    const base: QuickSwitchItem[] = [
      { id: 'view-preview', label: 'Náhľad (index.html)', meta: 'Zobrazenie' },
      { id: 'view-code', label: 'HTML kód (index.html)', meta: 'Kód' },
      { id: 'view-diff', label: 'Porovnanie zmien (Diff)', meta: 'Verzie' },
    ];
    const snapItems: QuickSwitchItem[] = [...snapshots].reverse().map(snap => ({
      id: `snap:${snap.id}`,
      label: `v${snap.v} — ${snap.prompt}`,
      meta: snap.id === liveId ? 'aktívna' : snap.time,
    }));
    return [...base, ...snapItems];
  }, [snapshots, liveId]);

  const handleQuickSelect = useCallback(
    (item: QuickSwitchItem) => {
      if (item.id === 'view-preview') {
        setShowDiff(false);
        setTab('preview');
      } else if (item.id === 'view-code') {
        setShowDiff(false);
        setTab('code');
      } else if (item.id === 'view-diff') {
        setShowDiff(true);
      } else if (item.id.startsWith('snap:')) {
        viewSnapshot(item.id.slice(5));
        setShowDiff(false);
        setTab('preview');
      }
    },
    [setTab, viewSnapshot],
  );

  const activeCenterMode: 'preview' | 'code' | 'diff' =
    showDiff || tab === 'diff' ? 'diff' : tab === 'code' ? 'code' : 'preview';

  return (
    <ErrorBoundary scopeLabel="Pracovisko VORKEI" resetKeys={[isolationKey]}>
      <main className="flex-1 overflow-hidden flex flex-col lg:flex-row">
        {/* Left chat / prompt panel powered by composable ChatProvider */}
        <section className="w-full lg:w-[340px] shrink-0 border-b lg:border-b-0 lg:border-r border-white/[0.08] bg-[#1B1B1E] flex flex-col min-h-[260px] max-h-[45vh] lg:max-h-none">
          <div className="h-12 px-4 border-b border-white/[0.07] flex items-center justify-between shrink-0">
            <button
              type="button"
              onClick={goHome}
              className="text-[13px] font-medium text-[#A1A1AA] hover:text-[#FAFAFA] flex items-center gap-1.5 whitespace-nowrap"
            >
              <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
              Späť domov
            </button>
            <button
              type="button"
              onClick={manualSnapshot}
              className="h-7 px-2.5 rounded-md border border-white/[0.1] hover:bg-white/[0.06] text-[12px] text-[#E4E4E7] flex items-center gap-1.5 whitespace-nowrap"
            >
              <Save className="w-3 h-3" aria-hidden="true" />
              Uložiť verziu
            </button>
          </div>

          <ChatProvider
            key={isolationKey}
            accountScope={accountScope}
            projectId={projectId}
            initialSeenMessageIds={initialChatMeta.initialSeenMessageIds}
          >
            <div className="relative flex-1 min-h-0 flex flex-col overflow-hidden">
              <MessagesList
                messages={messages}
                isExistingHistory={initialChatMeta.isExistingHistory}
                generating={generating}
              />
              <ChatComposer
                projectId={projectId}
                onSend={handleFollowUp}
                disabled={generating}
                prefill={prefill}
                onPrefillConsumed={handlePrefillConsumed}
              />
            </div>
          </ChatProvider>
        </section>

        {/* Center preview / code / diff */}
        <section className="flex-1 flex flex-col min-w-0 bg-[#171717]">
          <div className="min-h-12 px-4 py-2 border-b border-white/[0.07] flex flex-wrap items-center justify-between gap-2 shrink-0">
            <div className="flex items-center gap-1 p-1 rounded-lg bg-[#1F1F22] border border-white/[0.06]">
              <button
                type="button"
                onClick={() => {
                  setShowDiff(false);
                  setTab('preview');
                }}
                className={`h-7 px-2.5 rounded-md text-[12px] font-medium flex items-center gap-1.5 whitespace-nowrap ${
                  activeCenterMode === 'preview'
                    ? 'bg-[#2B2B30] text-[#FAFAFA]'
                    : 'text-[#A1A1AA] hover:text-[#FAFAFA]'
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
                }}
                className={`h-7 px-2.5 rounded-md text-[12px] font-medium flex items-center gap-1.5 whitespace-nowrap ${
                  activeCenterMode === 'code'
                    ? 'bg-[#2B2B30] text-[#FAFAFA]'
                    : 'text-[#A1A1AA] hover:text-[#FAFAFA]'
                }`}
              >
                <Code2 className="w-3.5 h-3.5" aria-hidden="true" />
                HTML kód
              </button>
              <button
                type="button"
                onClick={() => {
                  setEditMode(false);
                  setShowDiff(true);
                }}
                className={`h-7 px-2.5 rounded-md text-[12px] font-medium flex items-center gap-1.5 whitespace-nowrap ${
                  activeCenterMode === 'diff'
                    ? 'bg-[#2B2B30] text-[#FAFAFA]'
                    : 'text-[#A1A1AA] hover:text-[#FAFAFA]'
                }`}
              >
                <FileDiff className="w-3.5 h-3.5" aria-hidden="true" />
                Diff
              </button>
            </div>

            <div className="flex items-center gap-2 flex-wrap">
              {html && activeCenterMode === 'preview' && (
                <>
                  <button
                    type="button"
                    onClick={() => setEditMode(v => !v)}
                    aria-pressed={editMode}
                    title="Vybrať prvok v náhľade alebo dvojklikom upraviť text (Esc ukončí)"
                    className={`h-7 px-2.5 rounded-md border text-[12px] font-medium inline-flex items-center gap-1.5 whitespace-nowrap transition-colors ${
                      editMode
                        ? 'border-[#4ADE80]/50 bg-[#16A34A]/15 text-[#4ADE80]'
                        : 'border-white/[0.1] text-[#D4D4D8] hover:bg-white/[0.06]'
                    }`}
                  >
                    <MousePointerClick className="w-3.5 h-3.5" aria-hidden="true" />
                    {editMode ? 'Výber aktívny' : 'Vybrať prvok'}
                  </button>

                  {checkingLayout ? (
                    <button
                      type="button"
                      onClick={cancelLayoutCheck}
                      className="h-7 px-2.5 rounded-md border border-amber-400/35 bg-amber-500/10 text-amber-200 text-[12px] font-medium inline-flex items-center gap-1.5 whitespace-nowrap"
                    >
                      <ScanEye className="w-3.5 h-3.5" aria-hidden="true" />
                      Zastaviť kontrolu
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={runLayoutCheck}
                      className="h-7 px-2.5 rounded-md border border-white/[0.1] hover:bg-white/[0.06] text-[12px] font-medium text-[#D4D4D8] inline-flex items-center gap-1.5 whitespace-nowrap"
                    >
                      <ScanEye className="w-3.5 h-3.5" aria-hidden="true" />
                      Skontrolovať rozloženie
                    </button>
                  )}
                </>
              )}

              <button
                type="button"
                onClick={() => setSwitcherOpen(true)}
                title="Rýchly prechod (Ctrl+P)"
                className="h-7 px-2.5 rounded-md border border-white/[0.1] hover:bg-white/[0.06] text-[12px] text-[#A1A1AA] hover:text-[#FAFAFA] inline-flex items-center gap-1.5 whitespace-nowrap"
              >
                <Search className="w-3.5 h-3.5" aria-hidden="true" />
                <span className="hidden sm:inline font-mono text-[11px]">Ctrl+P</span>
              </button>

              {activeSnap && (
                <div className="flex items-center gap-2 text-[12px] text-[#A1A1AA] font-mono tabular-nums whitespace-nowrap pl-1">
                  <span>v{activeSnap.v}</span>
                  <span className="text-[#52525B]" aria-hidden="true">
                    ·
                  </span>
                  <span>{activeSnap.time}</span>
                  {viewing && (
                    <button
                      type="button"
                      onClick={backToLive}
                      className="ml-1 text-[#4ADE80] hover:underline font-sans"
                    >
                      Späť na aktívnu
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* Non-intrusive runtime error notice bar */}
          {runtimeError && (
            <div className="px-4 py-2 border-b border-red-500/25 bg-red-500/10 flex flex-wrap items-center justify-between gap-2 text-[12px]">
              <div className="flex items-center gap-2 min-w-0 text-red-200">
                <AlertTriangle className="w-4 h-4 shrink-0 text-red-400" aria-hidden="true" />
                <span className="truncate font-mono">{runtimeError.message}</span>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => queuePrefill(formatRuntimeRepairPrompt(runtimeError))}
                  className="h-6 px-2.5 rounded-md bg-[#16A34A] hover:bg-[#15803D] text-[#052E16] text-[11px] font-semibold inline-flex items-center gap-1 whitespace-nowrap"
                >
                  <Wrench className="w-3 h-3" aria-hidden="true" />
                  Vložiť opravu do chatu
                </button>
                <button
                  type="button"
                  onClick={() => setRuntimeError(null)}
                  aria-label="Skryť upozornenie na chybu"
                  className="text-red-300/80 hover:text-red-100 p-0.5"
                >
                  <X className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              </div>
            </div>
          )}

          {/* Layout check results drawer */}
          {checkResult && (
            <div
              className={`px-4 py-2.5 border-b text-[12px] flex flex-col gap-2 ${
                checkResult.status === 'ok'
                  ? 'border-[#16A34A]/30 bg-[#16A34A]/10 text-[#BBF7D0]'
                  : checkResult.status === 'issues'
                    ? 'border-amber-400/30 bg-amber-500/10 text-amber-100'
                    : 'border-white/[0.08] bg-[#1B1B1E] text-[#D4D4D8]'
              }`}
            >
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2 font-medium">
                  {checkResult.status === 'ok' ? (
                    <>
                      <CheckCircle2 className="w-4 h-4 text-[#4ADE80]" aria-hidden="true" />
                      <span>Rozloženie prešlo kontrolou na telefóne, tablete aj počítači.</span>
                    </>
                  ) : checkResult.status === 'issues' ? (
                    <>
                      <AlertTriangle className="w-4 h-4 text-amber-300" aria-hidden="true" />
                      <span>
                        Kontrola našla {checkResult.issues.length}{' '}
                        {checkResult.issues.length === 1 ? 'problém' : 'problémov'} v rozložení.
                      </span>
                    </>
                  ) : (
                    <span>
                      Kontrolu nebolo možné dokončiť ({checkResult.reason ?? 'neznámy dôvod'}).
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  {checkResult.status === 'issues' && (
                    <button
                      type="button"
                      onClick={() => queuePrefill(repairPrompt(checkResult.issues))}
                      className="h-6 px-2.5 rounded-md bg-[#16A34A] hover:bg-[#15803D] text-[#052E16] text-[11px] font-semibold whitespace-nowrap"
                    >
                      Opraviť rozloženie v chate
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setCheckResult(null)}
                    aria-label="Zavrieť výsledok kontroly"
                    className="opacity-75 hover:opacity-100 p-0.5"
                  >
                    <X className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                </div>
              </div>

              {checkResult.status === 'issues' && (
                <ul className="space-y-1 pl-6 list-disc text-[11.5px] text-amber-100/90">
                  {checkResult.issues.slice(0, 6).map((issue, idx) => (
                    <li key={idx}>{describeIssue(issue)}</li>
                  ))}
                  {checkResult.issues.length > 6 && (
                    <li className="text-amber-200/70">
                      …a ďalších {checkResult.issues.length - 6} nálezov.
                    </li>
                  )}
                </ul>
              )}
            </div>
          )}

          <div className="flex-1 overflow-auto">
            {!html ? (
              <div className="h-full flex items-center justify-center p-8 text-center">
                <div className="max-w-[360px] space-y-3">
                  <p className="text-[14px] text-[#A1A1AA]">
                    Tento projekt ešte nemá vygenerovaný náhľad.
                  </p>
                  <button
                    type="button"
                    onClick={goHome}
                    className="h-9 px-4 rounded-lg bg-[#16A34A] hover:bg-[#15803D] text-[#052E16] text-[13px] font-semibold"
                  >
                    Prejsť na zadanie nápadu
                  </button>
                </div>
              </div>
            ) : activeCenterMode === 'diff' ? (
              <ErrorBoundary scopeLabel="Diff porovnanie" resetKeys={[isolationKey, activeSnap?.id]} compact>
                <SnapshotDiffView snapshots={snapshots} activeSnapshot={activeSnap} />
              </ErrorBoundary>
            ) : activeCenterMode === 'code' ? (
              <ErrorBoundary scopeLabel="HTML kód" resetKeys={[isolationKey, activeSnap?.id]} compact>
                <pre className="p-5 text-[12px] font-mono text-[#D4D4D8] leading-relaxed whitespace-pre-wrap break-words">
                  {html}
                </pre>
              </ErrorBoundary>
            ) : (
              <ErrorBoundary scopeLabel="Náhľad projektu" resetKeys={[isolationKey, activeSnap?.id]} compact>
                <iframe
                  ref={iframeRef}
                  key={isolationKey}
                  title="Náhľad projektu"
                  sandbox="allow-scripts"
                  srcDoc={previewDoc}
                  className="w-full h-full min-h-[420px] border-0 bg-[#171717]"
                />
              </ErrorBoundary>
            )}
          </div>
        </section>

        {/* Right snapshot history rail */}
        <aside className="hidden xl:flex w-[248px] shrink-0 border-l border-white/[0.08] bg-[#1B1B1E] flex-col">
          <div className="h-12 px-4 border-b border-white/[0.07] flex items-center gap-2 text-[13px] font-semibold text-[#FAFAFA]">
            <History className="w-4 h-4 text-[#A1A1AA]" aria-hidden="true" />
            História verzií
          </div>
          <div className="flex-1 overflow-y-auto p-3 space-y-1.5">
            {snapshots.length === 0 ? (
              <p className="text-[12px] text-[#71717A] px-2 py-2">Zatiaľ žiadne uložené snímky.</p>
            ) : (
              [...snapshots].reverse().map(snap => {
                const isLive = snap.id === liveId;
                const isViewing = snap.id === viewing?.id;
                return (
                  <div
                    key={snap.id}
                    className={`rounded-lg border p-2.5 space-y-1.5 ${
                      isViewing || (isLive && !viewing)
                        ? 'border-[#16A34A]/40 bg-[#16A34A]/10'
                        : 'border-white/[0.06] bg-[#171717]'
                    }`}
                  >
                    <div className="flex items-center justify-between text-[12px]">
                      <span className="font-mono font-semibold text-[#FAFAFA]">
                        v{snap.v} {isLive ? '· aktívna' : ''}
                      </span>
                      <span className="font-mono text-[11px] text-[#71717A]">{snap.time}</span>
                    </div>
                    <p className="text-[12px] text-[#A1A1AA] line-clamp-2">{snap.prompt}</p>
                    <div className="flex items-center gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => viewSnapshot(snap.id)}
                        className="text-[11px] text-[#D4D4D8] hover:text-[#FAFAFA]"
                      >
                        Zobraziť
                      </button>
                      {!isLive && (
                        <button
                          type="button"
                          onClick={() => restoreSnapshot(snap.id)}
                          className="text-[11px] text-[#4ADE80] hover:underline flex items-center gap-1"
                        >
                          <RotateCcw className="w-3 h-3" aria-hidden="true" />
                          Obnoviť
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => pinSnapshot(snap.id)}
                        aria-label={snap.pinned ? 'Odopnúť verziu' : 'Pripnúť verziu'}
                        className={`ml-auto ${snap.pinned ? 'text-[#4ADE80]' : 'text-[#52525B] hover:text-[#A1A1AA]'}`}
                      >
                        <Bookmark className="w-3 h-3" aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </aside>

        <QuickFileSwitcher
          open={switcherOpen}
          onClose={() => setSwitcherOpen(false)}
          items={quickItems}
          onSelect={handleQuickSelect}
          title="Rýchly prechod v projekte"
          placeholder="Hľadaj zobrazenie alebo verziu (bez diakritiky)…"
        />
      </main>
    </ErrorBoundary>
  );
}

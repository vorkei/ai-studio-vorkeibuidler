import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowUpRight,
  BarChart3,
  Code2,
  Columns3,
  Copy,
  Download,
  FileText,
  Globe,
  Save,
  Search,
} from 'lucide-react';
import { KIND_INFO, type AppKind } from '../../lib/templates';
import { useStore } from '../../stores/useAppStore';
import { TEMPLATE_PREVIEWS } from './templatePreviews';
import { QuickFileSwitcher, type QuickSwitchItem } from './QuickFileSwitcher';

const ExportSheet = lazy(() =>
  import('../../components/ExportSheet').then(m => ({ default: m.ExportSheet })),
);

const ITEMS: Array<{ kind: AppKind; icon: typeof Globe; prompt: string }> = [
  { kind: 'saas', icon: Globe, prompt: 'Web pre štúdio s ponukou služieb a kontaktným formulárom' },
  { kind: 'kanban', icon: Columns3, prompt: 'Kanban nástenka s 3 stĺpcami na správu úloh' },
  { kind: 'dashboard', icon: BarChart3, prompt: 'CRM prehľad s obchodnými metrikami a klientmi' },
  { kind: 'settings', icon: FileText, prompt: 'Jednoduchý blog so zoznamom článkov a kategóriami' },
];

/** A sample page drawn at desktop width and scaled to the card. */
function TemplatePreview({ kind, name }: { kind: AppKind; name: string }) {
  return (
    <div className="relative aspect-[16/9] overflow-hidden border-b border-[var(--border)] bg-white [container-type:inline-size]">
      <iframe
        title={`Ukážka: ${name}`}
        sandbox=""
        loading="lazy"
        tabIndex={-1}
        aria-hidden="true"
        srcDoc={TEMPLATE_PREVIEWS[kind]}
        className="absolute left-0 top-0 h-[720px] w-[1280px] origin-top-left border-0 pointer-events-none [transform:scale(calc(100cqw/1280px))]"
      />
      <span className="absolute right-3 bottom-3 rounded-[999px] bg-black/70 px-2.5 py-1 text-[11px] font-medium text-white">
        Ukážka
      </span>
    </div>
  );
}

export function EditorDashboard() {
  const generateInNewProject = useStore(s => s.generateInNewProject);
  const setSaveOpenEditor = useStore(s => s.setSaveOpenEditor);
  const goHome = useStore(s => s.goHome);
  const setMode = useStore(s => s.setMode);
  const saveEditedCode = useStore(s => s.saveEditedCode);
  const duplicateProject = useStore(s => s.duplicateProject);
  const liveHtml = useStore(s => s.liveHtml);
  const projectTitle = useStore(s => s.projectTitle);
  const activeSnap = useStore(s =>
    s.viewing
      ? s.viewing
      : (s.snapshots.find(item => item.id === s.liveId) ?? s.snapshots[s.snapshots.length - 1] ?? null),
  );
  const canExport = useStore(s => Boolean(s.liveHtml || s.snapshots.length > 0));
  const baseHtml = activeSnap?.html || liveHtml || '';

  const [switcherOpen, setSwitcherOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [codeDraft, setCodeDraft] = useState<string | null>(null);
  const [editNote, setEditNote] = useState('');
  const [pendingAction, setPendingAction] = useState<{ label: string; run: () => void } | null>(null);

  useEffect(() => {
    setCodeDraft(null);
    setEditNote('');
    setPendingAction(null);
  }, [activeSnap?.id]);

  const hasUnsaved = codeDraft !== null && codeDraft !== baseHtml;
  const currentCode = codeDraft ?? baseHtml;

  const commitEdits = useCallback((): boolean => {
    if (!hasUnsaved || codeDraft === null) return false;
    const created = saveEditedCode(codeDraft, editNote.trim() || 'Úprava kódu v Šablónach');
    if (created) {
      setCodeDraft(null);
      setEditNote('');
      setPendingAction(null);
      return true;
    }
    return false;
  }, [hasUnsaved, codeDraft, editNote, saveEditedCode]);

  useEffect(() => {
    if (!hasUnsaved) return;
    setSaveOpenEditor(commitEdits);
    return () => setSaveOpenEditor(null);
  }, [hasUnsaved, commitEdits, setSaveOpenEditor]);

  const guardUnsaved = useCallback(
    (label: string, run: () => void) => {
      if (hasUnsaved) {
        setPendingAction({ label, run });
        return;
      }
      run();
    },
    [hasUnsaved],
  );

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'p') {
        e.preventDefault();
        setSwitcherOpen(v => !v);
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's' && hasUnsaved) {
        e.preventDefault();
        commitEdits();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [hasUnsaved, commitEdits]);

  useEffect(() => {
    if (!hasUnsaved) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [hasUnsaved]);

  const quickItems = useMemo<QuickSwitchItem[]>(() => {
    const templateItems: QuickSwitchItem[] = ITEMS.map(item => ({
      id: `tpl:${item.kind}`,
      label: KIND_INFO[item.kind].name,
      meta: 'Šablóna',
    }));
    const actionItems: QuickSwitchItem[] = canExport
      ? [
          { id: 'act:workspace', label: 'Otvoriť aktívny projekt v pracovisku', meta: 'Akcia' },
          { id: 'act:export', label: 'Exportovať projekt (HTML / ZIP / GitHub)', meta: 'Akcia' },
          { id: 'act:duplicate', label: 'Duplikovať projekt', meta: 'Akcia' },
        ]
      : [];
    return [...templateItems, ...actionItems];
  }, [canExport]);

  return (
    <main className="flex-1 min-h-0 overflow-y-auto vk-scroll-clean px-4 sm:px-6 py-6 sm:py-8 pb-[max(2rem,env(safe-area-inset-bottom))] bg-[var(--bg-canvas)]">
      <div className="max-w-[920px] mx-auto space-y-6">
        <div className="flex items-center justify-between gap-4 flex-wrap">
          <div className="space-y-1">
            <h1 className="text-[24px] sm:text-[28px] font-semibold tracking-tight text-[var(--text)]">
              Šablóny projektov
            </h1>
            <p className="text-[14px] text-[var(--muted)]">
              AI podľa šablóny vytvorí vlastnú aplikáciu, ukážka je len príklad výsledku. Nižšie môžeš upraviť kód otvoreného projektu.
            </p>
          </div>
          <div className="flex items-center gap-2 flex-wrap shrink-0">
            <button
              type="button"
              disabled={!canExport}
              onClick={() => setExportOpen(true)}
              className="min-h-[38px] px-3.5 rounded-[999px] border border-[var(--border)] bg-[var(--surface)] hover:bg-[var(--surface-elevated)] disabled:opacity-45 text-[13px] font-medium text-[var(--text)] inline-flex items-center gap-2 whitespace-nowrap transition-colors"
            >
              <Download className="w-4 h-4 text-[var(--accent)]" aria-hidden="true" />
              Export
            </button>
            <button
              type="button"
              onClick={() => setSwitcherOpen(true)}
              className="min-h-[38px] px-3.5 rounded-[999px] border border-[var(--border)] bg-[var(--surface)] hover:bg-[var(--surface-elevated)] text-[13px] font-medium text-[var(--muted)] hover:text-[var(--text)] inline-flex items-center gap-2 whitespace-nowrap transition-colors"
            >
              <Search className="w-4 h-4" aria-hidden="true" />
              Hľadať
              <span className="hidden sm:inline font-mono text-[11px] text-[var(--dim)]">Ctrl+P</span>
            </button>
            <button
              type="button"
              onClick={() => guardUnsaved('odísť domov', goHome)}
              className="min-h-[38px] px-3.5 rounded-[999px] border border-[var(--border)] bg-[var(--surface)] hover:bg-[var(--surface-elevated)] text-[13px] font-medium text-[var(--text)] inline-flex items-center gap-2 whitespace-nowrap transition-colors"
            >
              <ArrowLeft className="w-4 h-4" aria-hidden="true" />
              Domov
            </button>
          </div>
        </div>

        {pendingAction && (
          <div className="rounded-[14px] border border-[var(--amber)]/35 bg-[var(--amber-soft)] px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-[13px] text-[var(--text)]">
            <div className="flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-[var(--amber)] shrink-0" aria-hidden="true" />
              <span>Máš neuložené úpravy v kóde. Uložiť ich pred akciou „{pendingAction.label}“?</span>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setPendingAction(null)}
                className="min-h-[34px] px-3 rounded-[10px] border border-[var(--border-strong)] text-[12px] text-[var(--text)]"
              >
                Zrušiť
              </button>
              <button
                type="button"
                onClick={() => {
                  const run = pendingAction.run;
                  // Otherwise the action would still save the discarded text.
                  setSaveOpenEditor(null);
                  setCodeDraft(null);
                  setEditNote('');
                  setPendingAction(null);
                  run();
                }}
                className="min-h-[34px] px-3 rounded-[10px] bg-[var(--danger)] text-[12px] font-medium text-white"
              >
                Zahodiť
              </button>
              <button
                type="button"
                onClick={() => {
                  const run = pendingAction.run;
                  if (commitEdits()) run();
                }}
                className="min-h-[34px] px-3 rounded-[10px] bg-[var(--accent)] text-[12px] font-semibold text-[var(--accent-ink)]"
              >
                Uložiť verziu
              </button>
            </div>
          </div>
        )}

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
          {ITEMS.map(item => {
            const Icon = item.icon;
            const info = KIND_INFO[item.kind];
            return (
              <div
                key={item.kind}
                className="vk-card overflow-hidden flex flex-col hover:border-[var(--border-strong)] transition-colors"
              >
                <TemplatePreview kind={item.kind} name={info.name} />
                <div className="p-5 flex-1 flex flex-col justify-between gap-5">
                <div className="space-y-2.5">
                  <div className="flex items-center gap-2.5 text-[15px] font-semibold text-[var(--text)]">
                    <span className="w-8 h-8 rounded-[10px] bg-[var(--accent-soft)] flex items-center justify-center shrink-0">
                      <Icon className="w-4 h-4 text-[var(--accent)]" aria-hidden="true" />
                    </span>
                    <span>{info.name}</span>
                  </div>
                  <p className="text-[13px] text-[var(--muted)] leading-relaxed">{info.summary}</p>
                </div>
                <div className="flex items-center justify-end">
                  <button
                    type="button"
                    onClick={() =>
                      guardUnsaved(`použiť šablónu ${info.name}`, () => void generateInNewProject(item.prompt, item.kind))
                    }
                    className="min-h-[36px] px-4 rounded-[999px] bg-[var(--accent)] hover:opacity-92 text-[var(--accent-ink)] text-[12.5px] font-semibold whitespace-nowrap transition-opacity"
                  >
                    Použiť šablónu
                  </button>
                </div>
                </div>
              </div>
            );
          })}
        </div>

        {baseHtml && (
          <section className="vk-card overflow-hidden">
            <div className="px-4 py-3 border-b border-[var(--border)] bg-[var(--surface-elevated)]/60 flex flex-wrap items-center justify-between gap-2.5">
              <div className="flex items-center gap-2 min-w-0">
                <Code2 className="w-4 h-4 text-[var(--accent)] shrink-0" aria-hidden="true" />
                <h2 className="text-[14px] font-semibold text-[var(--text)] truncate">
                  Rýchly editor · {projectTitle}
                </h2>
                {activeSnap && (
                  <span className="font-mono text-[11px] text-[var(--muted)] whitespace-nowrap">
                    v{activeSnap.v}
                  </span>
                )}
                {hasUnsaved && (
                  <span className="text-[11px] font-medium text-[var(--amber)] bg-[var(--amber-soft)] border border-[var(--amber)]/30 rounded-[999px] px-2.5 py-0.5 whitespace-nowrap">
                    Neuložené
                  </span>
                )}
              </div>

              <div className="flex items-center gap-2 flex-wrap">
                <button
                  type="button"
                  onClick={() => guardUnsaved('otvoriť pracovisko', () => setMode('work'))}
                  className="min-h-[34px] px-3 rounded-[999px] border border-[var(--accent)]/35 bg-[var(--accent-soft)] text-[var(--accent)] text-[12px] font-semibold inline-flex items-center gap-1 whitespace-nowrap"
                >
                  Otvoriť v pracovisku
                  <ArrowUpRight className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
                <input
                  type="text"
                  value={editNote}
                  onChange={e => setEditNote(e.target.value)}
                  placeholder="Poznámka k verzii…"
                  aria-label="Poznámka k novej verzii"
                  className="h-8 w-[170px] px-3 rounded-[999px] bg-[var(--bg-terminal)] border border-[var(--border)] text-[12px] text-[var(--text)] placeholder:text-[var(--muted)] focus:outline-none focus:border-[var(--accent)]/60"
                />
                {hasUnsaved && (
                  <button
                    type="button"
                    onClick={() => {
                      setCodeDraft(null);
                      setEditNote('');
                    }}
                    className="min-h-[34px] px-2.5 rounded-[10px] border border-[var(--border)] hover:bg-white/[0.06] text-[12px] text-[var(--muted)]"
                  >
                    Zahodiť
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => void duplicateProject()}
                  className="min-h-[34px] px-2.5 rounded-[10px] border border-[var(--border)] hover:bg-white/[0.06] text-[12px] text-[var(--text)] inline-flex items-center gap-1.5 whitespace-nowrap"
                >
                  <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                  Duplikovať
                </button>
                <button
                  type="button"
                  disabled={!hasUnsaved}
                  onClick={commitEdits}
                  title="Uložiť úpravy ako novú verziu (Ctrl+S)"
                  className="min-h-[34px] px-3.5 rounded-[999px] bg-[var(--accent)] hover:opacity-92 disabled:opacity-40 text-[var(--accent-ink)] text-[12px] font-semibold inline-flex items-center gap-1.5 whitespace-nowrap"
                >
                  <Save className="w-3.5 h-3.5" aria-hidden="true" />
                  Uložiť verziu
                </button>
              </div>
            </div>

            <textarea
              value={currentCode}
              onChange={e => {
                const next = e.target.value;
                setCodeDraft(next === baseHtml ? null : next);
              }}
              spellCheck={false}
              aria-label="HTML kód aktívneho projektu"
              className="w-full h-[280px] p-4 bg-[var(--bg-terminal)] text-[var(--text)] font-mono text-[12px] leading-[1.6] resize-y focus:outline-none"
            />
          </section>
        )}
      </div>

      <QuickFileSwitcher
        open={switcherOpen}
        onClose={() => setSwitcherOpen(false)}
        items={quickItems}
        title="Rýchly výber šablóny a akcií"
        placeholder="Hľadaj šablónu alebo akciu (bez diakritiky)…"
        onSelect={selected => {
          if (selected.id === 'act:workspace') {
            guardUnsaved('otvoriť pracovisko', () => setMode('work'));
            return;
          }
          if (selected.id === 'act:export') {
            setExportOpen(true);
            return;
          }
          if (selected.id === 'act:duplicate') {
            void duplicateProject();
            return;
          }
          if (selected.id.startsWith('tpl:')) {
            const kind = selected.id.slice(4);
            const item = ITEMS.find(entry => entry.kind === kind);
            if (item) {
              guardUnsaved(`použiť šablónu ${KIND_INFO[item.kind].name}`, () =>
                void generateInNewProject(item.prompt, item.kind),
              );
            }
          }
        }}
      />
      {exportOpen && (
        <Suspense fallback={null}>
          <ExportSheet open={exportOpen} onClose={() => setExportOpen(false)} />
        </Suspense>
      )}
    </main>
  );
}

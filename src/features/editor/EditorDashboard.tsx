import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import { ArrowUpRight, Copy, Download, Search } from 'lucide-react';
import { AppThumbnail } from '../../components/AppThumbnail';
import { Button, Card, Input, Notice } from '../../components/ui';
import { KIND_INFO, type AppKind } from '../../lib/templates';
import { useOnline } from '../../services/useOnline';
import { useStore } from '../../stores/useAppStore';
import { TEMPLATE_PREVIEWS } from './templatePreviews';
import { QuickFileSwitcher, type QuickSwitchItem } from './QuickFileSwitcher';

const ExportSheet = lazy(() =>
  import('../../components/ExportSheet').then(m => ({ default: m.ExportSheet })),
);

const ITEMS: Array<{ kind: AppKind; prompt: string }> = [
  { kind: 'saas', prompt: 'Web pre štúdio s ponukou služieb a kontaktným formulárom' },
  { kind: 'kanban', prompt: 'Kanban nástenka s 3 stĺpcami na správu úloh' },
  { kind: 'dashboard', prompt: 'CRM prehľad s obchodnými metrikami a klientmi' },
  { kind: 'settings', prompt: 'Jednoduchý blog so zoznamom článkov a kategóriami' },
];

export function EditorDashboard() {
  const generateInNewProject = useStore(s => s.generateInNewProject);
  const setSaveOpenEditor = useStore(s => s.setSaveOpenEditor);
  const online = useOnline();
  const setMode = useStore(s => s.setMode);
  const saveEditedCode = useStore(s => s.saveEditedCode);
  const duplicateProject = useStore(s => s.duplicateProject);
  const liveHtml = useStore(s => s.liveHtml);
  const viewing = useStore(s => s.viewing);
  const projectTitle = useStore(s => s.projectTitle);
  const activeSnap = useStore(s =>
    s.viewing
      ? s.viewing
      : (s.snapshots.find(item => item.id === s.liveId) ?? s.snapshots[s.snapshots.length - 1] ?? null),
  );
  const canExport = useStore(s => Boolean(s.liveHtml || s.snapshots.length > 0));
  const baseHtml = (viewing ? viewing.html : liveHtml) ?? '';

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
    <main className="flex-1 min-h-0 overflow-y-auto vk-scroll-clean bg-canvas px-4 sm:px-6 py-6 sm:py-10 pb-[max(2rem,env(safe-area-inset-bottom))]">
      <div className="max-w-5xl mx-auto space-y-8">
        <div className="flex items-end justify-between gap-4 flex-wrap">
          <div className="space-y-2 max-w-xl">
            <h1 className="text-heading font-semibold tracking-tight">Šablóny projektov</h1>
            <p className="text-body text-muted">
              AI podľa šablóny vytvorí vlastnú aplikáciu, ukážka je len príklad výsledku.
            </p>
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            <Button
              icon={<Search className="w-4 h-4" aria-hidden="true" />}
              title="Hľadať (Ctrl+P)"
              onClick={() => setSwitcherOpen(true)}
            >
              Hľadať
            </Button>
            <Button
              icon={<Download className="w-4 h-4" aria-hidden="true" />}
              disabled={!canExport}
              onClick={() => setExportOpen(true)}
            >
              Export
            </Button>
          </div>
        </div>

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
                    // Otherwise the action would still save the discarded text.
                    setSaveOpenEditor(null);
                    setCodeDraft(null);
                    setEditNote('');
                    setPendingAction(null);
                    run();
                  }}
                >
                  Zahodiť
                </Button>
                <Button
                  variant="primary"
                  onClick={() => {
                    const run = pendingAction.run;
                    if (commitEdits()) run();
                  }}
                >
                  Uložiť verziu
                </Button>
              </>
            }
          >
            Máš neuložené úpravy v kóde. Uložiť ich pred akciou „{pendingAction.label}“?
          </Notice>
        )}

        <ul className="grid grid-cols-1 md:grid-cols-2 gap-4 sm:gap-6">
          {ITEMS.map(item => {
            const info = KIND_INFO[item.kind];
            return (
              <li key={item.kind}>
                <Card className="h-full overflow-hidden flex flex-col">
                  <AppThumbnail html={TEMPLATE_PREVIEWS[item.kind]} title={`Ukážka: ${info.name}`} />
                  <div className="p-4 sm:p-5 flex-1 flex flex-col gap-4 justify-between">
                    <div className="space-y-1">
                      <h2 className="text-body font-semibold">{info.name}</h2>
                      <p className="text-ui text-muted">{info.summary}</p>
                    </div>
                    <Button
                      className="self-start"
                      aria-describedby={`template-${item.kind}`}
                      disabled={!online}
                      onClick={() =>
                        guardUnsaved(`použiť šablónu ${info.name}`, () => void generateInNewProject(item.prompt, item.kind))
                      }
                    >
                      Použiť šablónu
                      <span id={`template-${item.kind}`} className="sr-only">
                        {info.name}
                      </span>
                    </Button>
                  </div>
                </Card>
              </li>
            );
          })}
        </ul>

        {baseHtml && (
          <Card className="overflow-hidden">
            <div className="p-4 sm:p-5 space-y-3 border-b border-line">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                <h2 className="text-body font-semibold truncate">Kód projektu {projectTitle}</h2>
                {activeSnap && <span className="text-ui text-muted">verzia {activeSnap.v}</span>}
                {hasUnsaved && <span className="text-ui font-medium text-amber">Neuložené</span>}
                <div className="ml-auto flex flex-wrap gap-2">
                  <Button
                    variant="ghost"
                    icon={<Copy className="w-4 h-4" aria-hidden="true" />}
                    onClick={() => void duplicateProject()}
                  >
                    Duplikovať
                  </Button>
                  <Button onClick={() => guardUnsaved('otvoriť pracovisko', () => setMode('work'))}>
                    Otvoriť v pracovisku
                    <ArrowUpRight className="w-4 h-4" aria-hidden="true" />
                  </Button>
                </div>
              </div>
              {hasUnsaved && (
                <div className="flex flex-wrap items-center gap-2">
                  <Input
                    value={editNote}
                    onChange={e => setEditNote(e.target.value)}
                    placeholder="Poznámka k verzii…"
                    aria-label="Poznámka k novej verzii"
                    className="flex-1 basis-48"
                  />
                  <Button
                    variant="ghost"
                    onClick={() => {
                      setCodeDraft(null);
                      setEditNote('');
                    }}
                  >
                    Zahodiť
                  </Button>
                  <Button variant="primary" onClick={commitEdits} title="Uložiť úpravy ako novú verziu (Ctrl+S)">
                    Uložiť verziu
                  </Button>
                </div>
              )}
            </div>

            <textarea
              value={currentCode}
              onChange={e => {
                const next = e.target.value;
                setCodeDraft(next === baseHtml ? null : next);
              }}
              spellCheck={false}
              aria-label="HTML kód aktívneho projektu"
              className="block w-full h-72 p-4 bg-code text-ink font-mono text-caption resize-y focus-visible:-outline-offset-2"
            />
          </Card>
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

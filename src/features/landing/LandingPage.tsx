import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  ArrowUp,
  BarChart3,
  ChevronDown,
  Columns3,
  FileText,
  FolderOpen,
  Globe,
  Plus,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { KIND_INFO, type AppKind } from '../../lib/templates';
import { formatClockTime, formatRelativeTime } from '../../lib/utils';
import { useDailyUsage } from '../../services/dailyUsage';
import { loadAccountProjects } from '../../services/persistence/projectStore';
import { loadProjects, loadSnapshot, persistenceScope, type StoredProject } from '../../services/persistence/db';
import { clearLegacySessionDraft } from '../../services/persistence/recovery';
import { openLocalWorkspace } from '../../services/projects/workspace';
import { useOnline } from '../../services/useOnline';
import { useStore } from '../../stores/useAppStore';
import { MAX_PROMPT_LENGTH } from '../../../shared/contracts';
import { validateAttachment } from '../../services/contracts/validatedClient';
import { createTextAttachment, formatPromptWithAttachments } from '../chat/attachments';
import { PromptLengthHint } from '../chat/PromptLengthHint';

const TEMPLATE_ACTIONS: Array<{ kind: AppKind; label: string; prompt: string; icon: typeof Globe }> = [
  { kind: 'saas', label: 'Web pre štúdio', prompt: 'Web pre štúdio s ponukou služieb', icon: Globe },
  { kind: 'kanban', label: 'Kanban', prompt: 'Kanban board s 3 stĺpcami', icon: Columns3 },
  { kind: 'dashboard', label: 'CRM', prompt: 'CRM Dashboard s prehľadom', icon: BarChart3 },
  { kind: 'settings', label: 'Blog', prompt: 'Jednoduchý blog so zoznamom článkov', icon: FileText },
];

const MODEL_OPTIONS = [
  { id: 'fast', label: 'Rýchly' },
  { id: 'balanced', label: 'Vyvážený' },
  { id: 'deep', label: 'Detailný' },
] as const;

const CREATE_OPTIONS = [
  { intent: 'code', label: 'Vytvoriť', hint: 'AI rovno vytvorí aplikáciu' },
  { intent: 'plan', label: 'Najprv plán', hint: 'AI najprv navrhne plán, aplikáciu vytvorí po tvojom súhlase' },
] as const;

function projectTypeLabel(kind: string): string | null {
  switch (kind) {
    case 'saas':
      return KIND_INFO.saas.name;
    case 'kanban':
      return KIND_INFO.kanban.name;
    case 'settings':
      return KIND_INFO.settings.name;
    case 'dashboard':
      return KIND_INFO.dashboard.name;
    default:
      return null;
  }
}

export function LandingPage({
  onOpenProjects,
}: {
  onOpenProjects?: () => void;
}) {
  const generateInNewProject = useStore(s => s.generateInNewProject);
  const submitIntent = useStore(s => s.submitIntent);
  const setSubmitIntent = useStore(s => s.setSubmitIntent);
  const generationMode = useStore(s => s.generationMode);
  const setGenerationMode = useStore(s => s.setGenerationMode);
  const promptDraft = useStore(s => s.promptDraft);
  const setPromptDraft = useStore(s => s.setPromptDraft);
  const lastDraftSavedAt = useStore(s => s.lastDraftSavedAt);
  const autoRestoredDraft = useStore(s => s.autoRestoredDraft);
  const dismissAutoRestoredBanner = useStore(s => s.dismissAutoRestoredBanner);
  const busy = useStore(s => s.generating);
  const online = useOnline();
  const usage = useDailyUsage(online);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  const [projects, setProjects] = useState<StoredProject[]>([]);
  const [projectTypes, setProjectTypes] = useState<Record<string, string>>({});
  const [pendingTemplate, setPendingTemplate] = useState<{ kind: AppKind; label: string; prompt: string } | null>(null);
  const [confirmClearOpen, setConfirmClearOpen] = useState(false);
  const [modelPopoverOpen, setModelPopoverOpen] = useState(false);
  const scope = persistenceScope();

  useEffect(() => {
    if (!promptDraft.trim()) {
      setConfirmClearOpen(false);
      setPendingTemplate(null);
    }
  }, [promptDraft]);

  useEffect(() => {
    clearLegacySessionDraft();
  }, []);

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if ((e.target as HTMLElement | null)?.closest?.('[data-model-pop]')) return;
      setModelPopoverOpen(false);
    };
    document.addEventListener('click', onDocClick);
    return () => document.removeEventListener('click', onDocClick);
  }, []);

  useEffect(() => {
    let mounted = true;
    const loader =
      scope.kind === 'account' && scope.userId
        ? loadAccountProjects(scope.userId, { pageSize: 4 })
            .then(page => page.projects)
            .catch(() => loadProjects())
        : loadProjects();
    loader
      .then(async list => {
        if (!mounted) return;
        setProjects(list);
        if (scope.kind === 'account' && scope.userId) {
          setProjectTypes({});
          return;
        }
        const entries = await Promise.all(
          list.slice(0, 4).map(async project => {
            if (!project.liveSnapshotId) return null;
            try {
              const snapshot = await loadSnapshot(project.id, project.liveSnapshotId);
              if (!snapshot || snapshot.projectId !== project.id) return null;
              const label = projectTypeLabel(snapshot.kind);
              return label ? { projectId: project.id, label } : null;
            } catch {
              return null;
            }
          }),
        );
        if (!mounted) return;
        const map: Record<string, string> = {};
        for (const item of entries) {
          if (item) map[item.projectId] = item.label;
        }
        setProjectTypes(map);
      })
      .catch(() => {
        if (mounted) setProjects([]);
      });
    return () => {
      mounted = false;
    };
  }, [scope.databaseName, scope.kind, scope.userId]);

  const activeModeLabel =
    MODEL_OPTIONS.find(m => m.id === generationMode)?.label ?? 'Vyvážený';

  const submit = () => {
    const value = promptDraft.trim();
    if (!online || !value || busy) return;
    void generateInNewProject(value);
  };

  const handleOpenProject = async (projectId: string) => {
    await openLocalWorkspace(projectId);
  };

  const hasText = promptDraft.trim().length > 0;
  const fits = promptDraft.trim().length <= MAX_PROMPT_LENGTH;

  return (
    <main className="flex-1 min-h-0 flex flex-col overflow-hidden bg-[var(--bg-canvas)]">
      {/* Scrollable center stage */}
      <div className="flex-1 overflow-y-auto vk-scroll-clean px-4 sm:px-6 pt-8 sm:pt-12 pb-6">
        <div className="w-full max-w-[820px] mx-auto space-y-8">
          {/* Minimalist Hero */}
          <section className="text-center max-w-[580px] mx-auto space-y-3.5 vk-fade-slide-in">
            <h1 className="text-[32px] sm:text-[42px] font-semibold tracking-tight leading-[1.1] text-[var(--text)] text-balance">
              Čo chceš <span className="text-[var(--accent)]">postaviť</span>?
            </h1>
            <p className="text-[14.5px] sm:text-[15.5px] text-[var(--muted)] leading-relaxed">
              Opíš svoj nápad jednou vetou. Navrhnem štruktúru, kód aj živý náhľad pripravený na úpravy.
            </p>

            {/* Quick template pills */}
            <div id="homeChips" className="flex flex-wrap items-center justify-center gap-2 pt-2">
              {TEMPLATE_ACTIONS.map(item => {
                const Icon = item.icon;
                return (
                  <button
                    key={item.kind}
                    type="button"
                    data-kind={item.kind}
                    disabled={!online}
                    onClick={() => {
                      if (promptDraft.trim()) {
                        setPendingTemplate({ kind: item.kind, label: item.label, prompt: item.prompt });
                        return;
                      }
                      void generateInNewProject(item.prompt, item.kind);
                    }}
                    className="min-h-[38px] px-3.5 rounded-[999px] border border-[var(--border)] bg-[var(--surface)] hover:bg-[var(--surface-elevated)] hover:border-[var(--border-strong)] disabled:opacity-50 text-[13px] font-medium text-[var(--text)] inline-flex items-center gap-2 transition-all duration-150 active:scale-[0.97] whitespace-nowrap shrink-0"
                  >
                    <Icon className="w-3.5 h-3.5 text-[var(--accent)]" aria-hidden="true" />
                    <span>{item.label}</span>
                  </button>
                );
              })}
              <button
                type="button"
                onClick={() => {
                  useStore.getState().goEditor();
                  useStore.getState().setEdTab('blueprints');
                }}
                className="min-h-[38px] px-3 text-[13px] font-medium text-[var(--muted)] hover:text-[var(--accent)] inline-flex items-center gap-1 transition-colors whitespace-nowrap shrink-0"
              >
                <span>Všetky</span>
                <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            </div>

            {pendingTemplate && (
              <div
                role="region"
                aria-label="Ochrana rozpísaného nápadu"
                className="mt-3 rounded-[16px] border border-[var(--amber)]/35 bg-[var(--amber-soft)] px-4 py-3 text-left flex flex-col sm:flex-row sm:items-center justify-between gap-3"
              >
                <div className="flex items-start gap-2.5 min-w-0">
                  <AlertTriangle className="w-4 h-4 text-[var(--amber)] shrink-0 mt-0.5" aria-hidden="true" />
                  <span className="text-[12.5px] text-[var(--text)] leading-relaxed">
                    V poli už máš rozpísaný text. Chceš šablónu <strong>{pendingTemplate.label}</strong> spojiť alebo nahradiť?
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => setPendingTemplate(null)}
                    className="min-h-[34px] px-3 rounded-[10px] border border-[var(--border-strong)] text-[12px] text-[var(--text)] whitespace-nowrap"
                  >
                    Zrušiť
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const combined = `${pendingTemplate.prompt}\n\n${promptDraft.trim()}`;
                      const kind = pendingTemplate.kind;
                      setPendingTemplate(null);
                      void generateInNewProject(combined, kind);
                    }}
                    className="min-h-[34px] px-3 rounded-[10px] bg-[var(--accent)] text-[12px] font-semibold text-[var(--accent-ink)] whitespace-nowrap"
                  >
                    Spojiť
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const { prompt, kind } = pendingTemplate;
                      setPendingTemplate(null);
                      void generateInNewProject(prompt, kind);
                    }}
                    className="min-h-[34px] px-3 rounded-[10px] bg-[var(--amber)] text-[12px] font-semibold text-[#1a1100] whitespace-nowrap"
                  >
                    Nahradiť
                  </button>
                </div>
              </div>
            )}
          </section>

          {/* Clean overview cards: recent projects and what is left for today */}
          <section
            className={`grid grid-cols-1 gap-3.5 items-stretch ${
              usage ? 'md:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]' : ''
            }`}
            aria-label="Prehľad pracoviska"
          >
            {/* Recent projects */}
            <div className="vk-card p-4 sm:p-5 flex flex-col gap-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-[13.5px] font-semibold text-[var(--text)]">
                  <FolderOpen className="w-4 h-4 text-[var(--muted)]" aria-hidden="true" />
                  <h2>Posledné projekty</h2>
                </div>
                {onOpenProjects && (
                  <button
                    type="button"
                    onClick={onOpenProjects}
                    className="text-[12.5px] font-medium text-[var(--muted)] hover:text-[var(--accent)] whitespace-nowrap transition-colors"
                  >
                    Zobraziť všetky
                  </button>
                )}
              </div>

              {projects.length > 0 ? (
                <div className="divide-y divide-[var(--border)]">
                  {projects.slice(0, 4).map(project => (
                    <button
                      key={project.id}
                      type="button"
                      onClick={() => void handleOpenProject(project.id)}
                      className="w-full py-2.5 flex items-center justify-between gap-3 text-left group transition-colors"
                    >
                      <div className="min-w-0">
                        <div className="text-[13.5px] font-medium text-[var(--text)] group-hover:text-[var(--accent)] truncate transition-colors">
                          {project.title}
                        </div>
                        <div className="text-[12px] text-[var(--muted)] truncate">
                          {projectTypes[project.id] ? `${projectTypes[project.id]} · ` : ''}
                          {formatRelativeTime(project.updatedAt || project.createdAt)}
                        </div>
                      </div>
                      <ArrowRight
                        className="w-3.5 h-3.5 text-[var(--dim)] group-hover:text-[var(--accent)] shrink-0 transition-colors"
                        aria-hidden="true"
                      />
                    </button>
                  ))}
                </div>
              ) : (
                <p className="text-[13px] text-[var(--muted)] leading-relaxed py-2">
                  Zatiaľ tu nemáš žiadne projekty. Napíš nápad nižšie alebo si vyber šablónu.
                </p>
              )}
            </div>

            {usage && (
              <div className="vk-card p-4 sm:p-5 flex flex-col justify-between gap-4">
                <h2 className="flex items-center gap-2 text-[13.5px] font-semibold text-[var(--text)]">
                  <Sparkles className="w-4 h-4 text-[var(--muted)]" aria-hidden="true" />
                  Dnes ešte môžeš
                </h2>
                <div className="space-y-3">
                  <p className="flex items-baseline gap-2">
                    <span className="text-[30px] font-semibold font-mono tabular-nums text-[var(--text)] leading-none">
                      {usage.remaining}
                    </span>
                    <span className="text-[13px] text-[var(--muted)] tabular-nums">
                      z {usage.limit} požiadaviek na AI
                    </span>
                  </p>
                  <div
                    className="h-1.5 w-full rounded-[999px] bg-[var(--surface-elevated)] overflow-hidden"
                    role="progressbar"
                    aria-valuemin={0}
                    aria-valuemax={usage.limit}
                    aria-valuenow={usage.remaining}
                    aria-label="Zostávajúce požiadavky na AI"
                  >
                    <div
                      className="h-full bg-[var(--accent)] rounded-[999px]"
                      style={{ width: `${usage.limit > 0 ? (usage.remaining / usage.limit) * 100 : 0}%` }}
                    />
                  </div>
                  <p className="text-[12.5px] text-[var(--muted)]">
                    Obnoví sa o{' '}
                    {new Date(usage.resetsAt).toLocaleTimeString('sk-SK', { hour: 'numeric', minute: '2-digit' })}.
                  </p>
                </div>
              </div>
            )}
          </section>
        </div>
      </div>

      {/* Floating 2-row bottom composer dock (matching reference prototype) */}
      <div className="shrink-0 vk-dock-scrim px-3 sm:px-6 pt-3 pb-[max(0.9rem,env(safe-area-inset-bottom))]">
        <div className="w-full max-w-[820px] mx-auto space-y-2">
          {autoRestoredDraft && (
            <div
              role="status"
              className="vk-glass-soft rounded-[14px] px-3.5 py-2 flex items-center justify-between gap-2 text-[12px] text-[var(--text)]"
            >
              <span className="truncate">
                Obnovil som tvoj posledný rozpísaný nápad ({formatRelativeTime(autoRestoredDraft.savedAt)}).
              </span>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    setPromptDraft('');
                    dismissAutoRestoredBanner();
                  }}
                  className="min-h-[28px] px-2.5 rounded-[8px] text-[var(--danger)] hover:bg-[var(--danger-soft)] font-medium inline-flex items-center gap-1"
                >
                  <Trash2 className="w-3 h-3" aria-hidden="true" />
                  Zahodiť
                </button>
                <button
                  type="button"
                  onClick={dismissAutoRestoredBanner}
                  aria-label="Skryť oznam"
                  className="w-7 h-7 rounded-[8px] hover:bg-white/[0.08] text-[var(--muted)] hover:text-[var(--text)] flex items-center justify-center"
                >
                  <X className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              </div>
            </div>
          )}

          <div
            aria-label="Zadanie nového projektu"
            className="rounded-[22px] border border-[var(--border)] bg-[var(--surface)] focus-within:border-[var(--border-strong)] shadow-[0_10px_30px_rgba(0,0,0,0.55)] px-3.5 pt-3 pb-2.5 transition-colors"
          >
            <textarea
              id="homeInput"
              ref={inputRef}
              rows={2}
              aria-label="Tvoj nápad"
              value={promptDraft}
              onChange={e => setPromptDraft(e.target.value)}
              placeholder="Opíš, akú aplikáciu chceš vytvoriť…"
              onKeyDown={e => {
                if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                  e.preventDefault();
                  submit();
                } else if (e.key === 'Enter' && !e.shiftKey && window.innerWidth >= 768) {
                  e.preventDefault();
                  submit();
                }
              }}
              className="v0-clean-textarea w-full resize-none bg-transparent text-[15px] leading-[1.45] text-[var(--text)] placeholder:text-[var(--muted)] focus:outline-none max-h-[140px]"
            />

            <PromptLengthHint
              value={promptDraft}
              onChange={setPromptDraft}
              attachLabel="Vytvoriť zo súboru"
              onAttach={() => {
                const file = createTextAttachment(promptDraft.trim(), 1);
                const checked = validateAttachment(file);
                if (!checked.ok) {
                  useStore.getState().toast(checked.message, 'warn');
                  return;
                }
                void generateInNewProject(
                  formatPromptWithAttachments('Vytvor aplikáciu podľa priloženého zadania.', [file]),
                  undefined,
                  [file],
                );
              }}
            />

            {/* Second row: + quick action, mode pill, create or plan, adaptive send circle */}
            <div className="mt-2 flex items-center gap-2 flex-wrap">
              <button
                type="button"
                onClick={() => {
                  useStore.getState().goEditor();
                  useStore.getState().setEdTab('blueprints');
                }}
                title="Vybrať zo šablón"
                aria-label="Vybrať zo šablón"
                className="w-8 h-8 rounded-[999px] border border-[var(--border)] bg-[var(--surface-elevated)] hover:border-[var(--border-strong)] text-[var(--text)] flex items-center justify-center shrink-0 transition-colors"
              >
                <Plus className="w-4 h-4" aria-hidden="true" />
              </button>

              <div className="relative" data-model-pop>
                <button
                  type="button"
                  onClick={() => setModelPopoverOpen(v => !v)}
                  aria-expanded={modelPopoverOpen}
                  className="h-8 px-3 rounded-[999px] border border-[var(--border)] bg-[var(--surface-elevated)] hover:border-[var(--border-strong)] text-[12.5px] font-medium text-[var(--text)] inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
                >
                  <Sparkles className="w-3.5 h-3.5 text-[var(--accent)]" aria-hidden="true" />
                  <span>{activeModeLabel}</span>
                  <ChevronDown className="w-3 h-3 text-[var(--muted)]" aria-hidden="true" />
                </button>

                {modelPopoverOpen && (
                  <div
                    role="menu"
                    className="vk-glass vk-fade-slide-in absolute bottom-10 left-0 w-[190px] rounded-[16px] p-1.5 shadow-[0_18px_44px_rgba(0,0,0,0.68)] z-40 flex flex-col gap-0.5"
                  >
                    {MODEL_OPTIONS.map(option => {
                      const active = generationMode === option.id;
                      return (
                        <button
                          key={option.id}
                          type="button"
                          role="menuitemradio"
                          aria-checked={active}
                          onClick={() => {
                            setGenerationMode(option.id);
                            setModelPopoverOpen(false);
                          }}
                          className={`w-full px-3 py-2 rounded-[10px] text-[13px] font-medium flex items-center justify-between text-left transition-colors ${
                            active
                              ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                              : 'text-[var(--text)] hover:bg-white/[0.08]'
                          }`}
                        >
                          <span>{option.label}</span>
                          {active && <span className="vk-status-dot" aria-hidden="true" />}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              <div
                role="radiogroup"
                aria-label="Čo má AI spraviť"
                className="h-8 p-0.5 rounded-[999px] border border-[var(--border)] bg-[var(--surface-elevated)] inline-flex items-center"
              >
                {CREATE_OPTIONS.map(option => {
                  // „Automaticky“ is chosen in the project and starts creating right away in most cases.
                  const active = option.intent === 'plan' ? submitIntent === 'plan' : submitIntent !== 'plan';
                  return (
                    <button
                      key={option.intent}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      title={option.hint}
                      onClick={() => setSubmitIntent(option.intent)}
                      className={`h-full px-2.5 rounded-[999px] text-[12.5px] font-medium whitespace-nowrap transition-colors ${
                        active ? 'bg-[var(--accent-soft)] text-[var(--accent)]' : 'text-[var(--muted)] hover:text-[var(--text)]'
                      }`}
                    >
                      {option.label}
                    </button>
                  );
                })}
              </div>

              {hasText && lastDraftSavedAt && (
                <span className="hidden md:inline text-[11.5px] font-mono tabular-nums text-[var(--accent)]">
                  {formatClockTime(lastDraftSavedAt)}
                </span>
              )}

              <div className="ml-auto flex items-center gap-1.5">
                {hasText && (
                  confirmClearOpen ? (
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => setConfirmClearOpen(false)}
                        className="h-8 px-2.5 rounded-[999px] text-[12px] text-[var(--muted)] hover:text-[var(--text)]"
                      >
                        Nie
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setConfirmClearOpen(false);
                          setPromptDraft('');
                        }}
                        className="h-8 px-2.5 rounded-[999px] bg-[var(--danger-soft)] text-[var(--danger)] text-[12px] font-medium"
                      >
                        Zmazať
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        if (promptDraft.trim().length > 30) setConfirmClearOpen(true);
                        else setPromptDraft('');
                      }}
                      aria-label="Vyčistiť text"
                      className="h-8 px-2.5 rounded-[999px] text-[12px] text-[var(--muted)] hover:text-[var(--text)] hover:bg-white/[0.06]"
                    >
                      Vyčistiť
                    </button>
                  )
                )}

                <button
                  id="homeSend"
                  type="button"
                  disabled={!online || busy || !hasText || !fits}
                  onClick={submit}
                  aria-label="Vytvoriť projekt"
                  title="Vytvoriť projekt (Enter / Ctrl+Enter)"
                  className={`w-9 h-9 rounded-[999px] flex items-center justify-center shrink-0 transition-all duration-150 active:scale-[0.94] ${
                    hasText && fits && online && !busy
                      ? 'bg-[var(--text)] text-[var(--bg-canvas)] shadow-lg'
                      : 'bg-[var(--surface-elevated)] text-[var(--dim)]'
                  }`}
                >
                  <ArrowUp className="w-4 h-4 stroke-[2.5]" aria-hidden="true" />
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </main>
  );
}

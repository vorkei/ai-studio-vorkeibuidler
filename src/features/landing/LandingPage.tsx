import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  BarChart3,
  Columns3,
  CreditCard,
  FileText,
  FolderOpen,
  Globe,
  Link2,
  Lock,
  Send,
  ShieldCheck,
  Trash2,
  User,
  X,
} from 'lucide-react';
import { KIND_INFO, type AppKind } from '../../lib/templates';
import { formatClockTime, formatRelativeTime } from '../../lib/utils';
import type { ActiveAccountInfo, QuotaInfo } from '../../services/auth';
import { loadCloudProjects } from '../../services/persistence/cloudStore';
import { loadProjects, loadSnapshot, persistenceScope, type StoredProject } from '../../services/persistence/db';
import { clearLegacySessionDraft } from '../../services/persistence/recovery';
import { useOnline } from '../../services/useOnline';
import { isRedundantRecovery, useStore } from '../../stores/useAppStore';

const TEMPLATE_ACTIONS: Array<{ kind: AppKind; label: string; prompt: string; icon: typeof Globe }> = [
  { kind: 'saas', label: 'Web pre štúdio', prompt: 'Web pre štúdio s ponukou služieb', icon: Globe },
  { kind: 'kanban', label: 'Kanban', prompt: 'Kanban board s 3 stĺpcami', icon: Columns3 },
  { kind: 'dashboard', label: 'CRM', prompt: 'CRM Dashboard s prehľadom', icon: BarChart3 },
  { kind: 'settings', label: 'Blog', prompt: 'Jednoduchý blog so zoznamom článkov', icon: FileText },
];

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
  quota,
  accountInfo,
  onOpenProjects,
}: {
  quota?: QuotaInfo;
  accountInfo?: ActiveAccountInfo;
  onOpenProjects?: () => void;
}) {
  const generate = useStore(s => s.generate);
  const isPublic = useStore(s => s.isPublic);
  const togglePublic = useStore(s => s.togglePublic);
  const model = useStore(s => s.model);
  const promptDraft = useStore(s => s.promptDraft);
  const setPromptDraft = useStore(s => s.setPromptDraft);
  const lastDraftSavedAt = useStore(s => s.lastDraftSavedAt);
  const autoRestoredDraft = useStore(s => s.autoRestoredDraft);
  const dismissAutoRestoredBanner = useStore(s => s.dismissAutoRestoredBanner);
  const recovery = useStore(s => s.recovery);
  const projectTitle = useStore(s => s.projectTitle);
  const legacyKeyScrubbed = useStore(s => s.legacyKeyScrubbed);
  const busy = useStore(s => s.generating);
  const online = useOnline();
  const inputRef = useRef<HTMLTextAreaElement>(null);

  const [projects, setProjects] = useState<StoredProject[]>([]);
  const [projectTypes, setProjectTypes] = useState<Record<string, string>>({});
  const [pendingTemplate, setPendingTemplate] = useState<{ kind: AppKind; label: string; prompt: string } | null>(null);
  const [confirmClearOpen, setConfirmClearOpen] = useState(false);
  const scope = persistenceScope();

  const activeAccountLabel = accountInfo
    ? accountInfo.email
      ? `${accountInfo.displayName} · ${accountInfo.email}`
      : accountInfo.displayName
    : 'Aktuálny účet';

  const hasSeparateRecovery =
    !!recovery && !isRedundantRecovery(recovery, promptDraft, projectTitle);

  useEffect(() => {
    if (!promptDraft.trim()) {
      setConfirmClearOpen(false);
      setPendingTemplate(null);
    }
  }, [promptDraft]);

  // Prompt 1: always scrub legacy un-scoped sessionStorage key without reading or displaying its value.
  useEffect(() => {
    clearLegacySessionDraft();
  }, []);

  useEffect(() => {
    let mounted = true;
    const loader =
      scope.kind === 'account' && scope.userId
        ? loadCloudProjects(scope.userId).catch(() => loadProjects())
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
          list.slice(0, 3).map(async project => {
            if (!project.liveSnapshotId) return null;
            try {
              const snapshot = await loadSnapshot(project.liveSnapshotId);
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

  const creditsPercent =
    quota && quota.limit > 0
      ? Math.min(100, Math.max(0, Math.round((quota.remaining / quota.limit) * 100)))
      : 0;

  const submit = () => {
    const value = promptDraft.trim();
    if (!online || !value || busy) return;
    generate(value);
  };

  const handleOpenProject = async (projectId: string) => {
    const { openLocalWorkspace } = await import('../../services/projects/workspace');
    await openLocalWorkspace(projectId);
  };

  return (
    <main className="flex-1 overflow-y-auto px-5 py-10 lg:px-10 lg:py-12">
      <div className="w-full max-w-[960px] mx-auto space-y-10">
        {/* Hero */}
        <section className="text-center max-w-[680px] mx-auto space-y-4">
          <div className="text-[12px] font-medium text-[#A1A1AA] flex items-center justify-center gap-2">
            <ShieldCheck className="w-3.5 h-3.5 text-[#4ADE80]" aria-hidden="true" />
            <span>Izolovaný priestor</span>
            <span className="text-[#52525B]" aria-hidden="true">
              ·
            </span>
            <span className="font-mono text-[#D4D4D8]">{scope.databaseName ?? 'zamknuté'}</span>
          </div>

          <h1 className="text-[34px] sm:text-[42px] font-semibold tracking-tight leading-[1.12] text-[#FAFAFA] text-balance">
            Čo chceš <span className="text-[#4ADE80]">postaviť</span>?
          </h1>

          <p className="text-[15px] text-[#A1A1AA] leading-relaxed">
            Opíš svoj nápad. Koncept sa priebežne ukladá výlučne do aktuálneho účtu a po obnovení stránky sa automaticky vráti do poľa bez duplicitnej lišty.
          </p>

          {legacyKeyScrubbed && (
            <div
              role="status"
              className="mx-auto max-w-[620px] rounded-[10px] border border-[#16A34A]/30 bg-[#16A34A]/10 px-4 py-2.5 text-[12px] text-[#D4D4D8] flex flex-wrap items-center justify-center gap-x-2 gap-y-1"
            >
              <ShieldCheck className="w-3.5 h-3.5 text-[#4ADE80] shrink-0" aria-hidden="true" />
              <span>
                Starý zdieľaný kľúč <code className="font-mono text-[#FAFAFA]">vorkei_prompt_draft</code> bol pre účet{' '}
                <strong className="text-[#FAFAFA] font-semibold">{activeAccountLabel}</strong> bezpečne vymazaný bez prepisu dát.
              </span>
            </div>
          )}

          {/* Template actions */}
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
                    generate(item.prompt, item.kind);
                  }}
                  className="h-9 px-3.5 rounded-lg border border-white/[0.1] bg-[#1F1F22] hover:bg-[#27272B] hover:border-white/[0.18] disabled:opacity-50 text-[13px] font-medium text-[#E4E4E7] flex items-center gap-2 transition-colors duration-150 whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4ADE80]"
                >
                  <Icon className="w-3.5 h-3.5 text-[#A1A1AA]" aria-hidden="true" />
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
              className="h-9 px-3 text-[13px] font-medium text-[#A1A1AA] hover:text-[#4ADE80] flex items-center gap-1 transition-colors whitespace-nowrap shrink-0"
            >
              <span>Všetky šablóny</span>
              <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          </div>

          {pendingTemplate && (
            <div
              role="region"
              aria-label="Ochrana rozpísaného konceptu pri výbere šablóny"
              className="mx-auto max-w-[680px] rounded-[10px] border border-[#D97706]/40 bg-[#261E14] px-4 py-3 text-left flex flex-col sm:flex-row sm:items-center justify-between gap-3"
            >
              <div className="flex items-start gap-2.5 min-w-0">
                <AlertTriangle className="w-4 h-4 text-[#F59E0B] shrink-0 mt-0.5" aria-hidden="true" />
                <div className="text-[12px] text-[#FDE68A] leading-relaxed">
                  V poli už máš koncept pre účet <strong className="text-[#FAFAFA]">{accountInfo?.shortLabel ?? 'aktuálny účet'}</strong>.
                  Použitie šablóny <strong className="text-[#FAFAFA]">{pendingTemplate.label}</strong> bez spojenia by ho prepísalo.
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => setPendingTemplate(null)}
                  className="h-8 px-2.5 rounded-lg border border-white/[0.12] text-[12px] text-[#D4D4D8] hover:bg-white/[0.06] whitespace-nowrap"
                >
                  Zrušiť
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const combined = `${pendingTemplate.prompt}\n\n${promptDraft.trim()}`;
                    const kind = pendingTemplate.kind;
                    setPendingTemplate(null);
                    generate(combined, kind);
                  }}
                  className="h-8 px-3 rounded-lg bg-[#16A34A] hover:bg-[#15803D] text-[12px] font-semibold text-[#052E16] whitespace-nowrap"
                >
                  Spojiť s textom
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const { prompt, kind } = pendingTemplate;
                    setPendingTemplate(null);
                    generate(prompt, kind);
                  }}
                  className="h-8 px-3 rounded-lg bg-[#D97706] hover:bg-[#B45309] text-[12px] font-semibold text-[#171717] whitespace-nowrap"
                >
                  Nahradiť
                </button>
              </div>
            </div>
          )}
        </section>

        {/* Main composer with integrated Home draft detection & account ownership banner */}
        <section
          aria-label="Zadanie nového projektu"
          className="rounded-[14px] border border-white/[0.12] bg-[#1F1F22] focus-within:border-[#4ADE80]/60 transition-colors duration-150 overflow-hidden"
        >
          {/* Home draft detection banner */}
          {(autoRestoredDraft || promptDraft.trim().length > 0 || hasSeparateRecovery) && (
            <div
              role="status"
              aria-live="polite"
              className={`px-4 sm:px-5 py-2.5 border-b flex flex-wrap items-center justify-between gap-2 text-[12px] ${
                autoRestoredDraft
                  ? 'border-[#16A34A]/25 bg-[#16A34A]/10 text-[#DCFCE7]'
                  : hasSeparateRecovery
                    ? 'border-[#D97706]/25 bg-[#D97706]/10 text-[#FDE68A]'
                    : 'border-white/[0.07] bg-[#1A1A1D] text-[#D4D4D8]'
              }`}
            >
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 min-w-0">
                {autoRestoredDraft ? (
                  <ShieldCheck className="w-3.5 h-3.5 text-[#4ADE80] shrink-0" aria-hidden="true" />
                ) : hasSeparateRecovery ? (
                  <AlertTriangle className="w-3.5 h-3.5 text-[#F59E0B] shrink-0" aria-hidden="true" />
                ) : (
                  <User className="w-3.5 h-3.5 text-[#A1A1AA] shrink-0" aria-hidden="true" />
                )}

                <span className="font-semibold text-[#FAFAFA] whitespace-nowrap">
                  {autoRestoredDraft
                    ? 'Home koncept detegovaný a obnovený'
                    : hasSeparateRecovery
                      ? 'Oddelené ukladanie konceptu'
                      : 'Aktívny Home koncept'}
                </span>

                <span className="text-[#52525B]" aria-hidden="true">
                  ·
                </span>

                <span className="inline-flex items-center gap-1 text-[#D4D4D8] truncate max-w-[260px]">
                  <User className="w-3 h-3 text-[#A1A1AA] shrink-0" aria-hidden="true" />
                  <span className="truncate">{activeAccountLabel}</span>
                </span>

                <span className="text-[#52525B] hidden sm:inline" aria-hidden="true">
                  ·
                </span>

                <span className="text-[#A1A1AA] hidden sm:inline truncate">
                  {autoRestoredDraft
                    ? `obnovené ${formatRelativeTime(autoRestoredDraft.savedAt)} bez prepisu iných účtov`
                    : hasSeparateRecovery
                      ? 'nový text neprepíše verziu v lište obnovy vyššie'
                      : 'izolované pre tento účet'}
                </span>
              </div>

              {autoRestoredDraft && (
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => {
                      setPromptDraft('');
                      dismissAutoRestoredBanner();
                    }}
                    className="h-7 px-2.5 rounded-md border border-white/[0.12] hover:bg-white/[0.06] text-[11px] font-medium text-[#E4E4E7] flex items-center gap-1 whitespace-nowrap"
                  >
                    <Trash2 className="w-3 h-3" aria-hidden="true" />
                    Zahodiť
                  </button>
                  <button
                    type="button"
                    onClick={dismissAutoRestoredBanner}
                    aria-label="Skryť upozornenie o obnove konceptu"
                    className="h-7 w-7 rounded-md hover:bg-white/[0.08] text-[#A1A1AA] hover:text-[#FAFAFA] flex items-center justify-center shrink-0"
                  >
                    <X className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                </div>
              )}
            </div>
          )}

          <div className="p-4 sm:p-5">
          <textarea
            id="homeInput"
            ref={inputRef}
            rows={4}
            maxLength={4000}
            aria-label="Tvoj nápad"
            value={promptDraft}
            onChange={e => setPromptDraft(e.target.value)}
            placeholder="Opíš, akú aplikáciu chceš vytvoriť… (napr. web pre štúdio s ponukou služieb)"
            onKeyDown={e => {
              if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                e.preventDefault();
                submit();
              }
            }}
            className="w-full resize-none bg-transparent text-[15px] leading-relaxed text-[#FAFAFA] placeholder:text-[#71717A] focus:outline-none"
          />

          <div className="mt-4 pt-3.5 border-t border-white/[0.07] flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2 text-[12px] text-[#A1A1AA]">
              <span className="font-medium text-[#D4D4D8]">{model}</span>
              <span className="text-[#52525B]" aria-hidden="true">
                ·
              </span>
              <button
                type="button"
                onClick={togglePublic}
                aria-pressed={isPublic}
                className="flex items-center gap-1.5 text-[#A1A1AA] hover:text-[#FAFAFA] transition-colors whitespace-nowrap"
              >
                <Lock className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{isPublic ? 'Verejný projekt' : 'Súkromný projekt'}</span>
              </button>
              {promptDraft.trim() && lastDraftSavedAt && (
                <>
                  <span className="text-[#52525B]" aria-hidden="true">
                    ·
                  </span>
                  <span className="text-[#4ADE80] font-mono tabular-nums">
                    uložené {formatClockTime(lastDraftSavedAt)}
                  </span>
                </>
              )}
              {promptDraft.length > 0 && (
                <>
                  <span className="text-[#52525B]" aria-hidden="true">
                    ·
                  </span>
                  <span className="font-mono tabular-nums text-[#71717A]">
                    {promptDraft.length} / 4000
                  </span>
                </>
              )}
            </div>

            <div className="flex items-center gap-2">
              {promptDraft.trim() && (
                confirmClearOpen ? (
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setConfirmClearOpen(false)}
                      className="h-9 px-2.5 rounded-lg text-[12px] font-medium text-[#D4D4D8] hover:bg-white/[0.06] whitespace-nowrap"
                    >
                      Ponechať
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setConfirmClearOpen(false);
                        setPromptDraft('');
                      }}
                      className="h-9 px-3 rounded-lg border border-[#DC2626]/40 bg-[#DC2626]/10 text-[12px] font-semibold text-[#FCA5A5] hover:bg-[#DC2626]/20 whitespace-nowrap"
                    >
                      Potvrdiť zmazanie
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      if (promptDraft.trim().length > 30) {
                        setConfirmClearOpen(true);
                        return;
                      }
                      setPromptDraft('');
                    }}
                    className="h-9 px-3 rounded-lg text-[12px] font-medium text-[#A1A1AA] hover:text-[#FAFAFA] hover:bg-white/[0.05] transition-colors whitespace-nowrap"
                  >
                    Vyčistiť
                  </button>
                )
              )}
              <button
                id="homeSend"
                type="button"
                disabled={!online || busy || !promptDraft.trim()}
                onClick={submit}
                title="Vytvoriť projekt (Ctrl+Enter)"
                className="h-9 px-4 rounded-lg bg-[#16A34A] hover:bg-[#15803D] disabled:bg-[#27272B] disabled:text-[#71717A] text-[#052E16] text-[13px] font-semibold flex items-center gap-2 transition-colors duration-150 whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4ADE80]"
              >
                <span>{busy ? 'Vytváram…' : 'Vytvoriť'}</span>
                <Send className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            </div>
          </div>
          </div>
        </section>

        {/* Three overview panels */}
        <section
          className="grid grid-cols-1 md:grid-cols-3 gap-4 items-stretch"
          aria-label="Prehľad pracoviska"
        >
          {/* Recent projects */}
          <div className="rounded-[12px] border border-white/[0.08] bg-[#1F1F22] p-5 flex flex-col justify-between gap-4">
            <div className="space-y-4">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-[13px] font-semibold text-[#FAFAFA]">
                  <FolderOpen className="w-4 h-4 text-[#A1A1AA]" aria-hidden="true" />
                  <h2>Posledné projekty</h2>
                </div>
                {onOpenProjects && (
                  <button
                    type="button"
                    onClick={onOpenProjects}
                    className="text-[12px] text-[#A1A1AA] hover:text-[#FAFAFA] whitespace-nowrap"
                  >
                    Všetky
                  </button>
                )}
              </div>

              {projects.length > 0 ? (
                <div className="divide-y divide-white/[0.06]">
                  {projects.slice(0, 3).map(project => (
                    <button
                      key={project.id}
                      type="button"
                      onClick={() => void handleOpenProject(project.id)}
                      className="w-full py-2.5 text-left hover:text-[#4ADE80] transition-colors"
                    >
                      <div className="text-[13px] font-medium text-[#FAFAFA] truncate">{project.title}</div>
                      <div className="text-[12px] text-[#71717A] truncate">
                        {projectTypes[project.id] ? `${projectTypes[project.id]} · ` : ''}
                        {formatRelativeTime(project.updatedAt || project.createdAt)}
                      </div>
                    </button>
                  ))}
                </div>
              ) : (
                <p className="text-[13px] text-[#71717A] leading-relaxed">
                  Tento účet zatiaľ nemá uložené projekty. Zadaj nápad vyššie alebo zvoľ šablónu.
                </p>
              )}
            </div>
          </div>

          {/* Credits */}
          <div className="rounded-[12px] border border-white/[0.08] bg-[#1F1F22] p-5 flex flex-col justify-between gap-4">
            <div className="flex items-center gap-2 text-[13px] font-semibold text-[#FAFAFA]">
              <CreditCard className="w-4 h-4 text-[#A1A1AA]" aria-hidden="true" />
              <h2>Kredity</h2>
            </div>

            <div className="space-y-3">
              {quota ? (
                <>
                  <div className="flex items-baseline gap-2">
                    <span className="text-[28px] font-semibold font-mono tabular-nums text-[#FAFAFA]">
                      {quota.remaining}
                    </span>
                    <span className="text-[13px] text-[#71717A] font-mono tabular-nums">
                      / {quota.limit} kreditov
                    </span>
                  </div>
                  <div
                    className="h-1.5 w-full rounded-full bg-white/[0.08] overflow-hidden"
                    role="progressbar"
                    aria-valuemin={0}
                    aria-valuemax={quota.limit}
                    aria-valuenow={quota.remaining}
                    aria-label="Zostávajúce kredity"
                  >
                    <div
                      className="h-full bg-[#4ADE80] rounded-full transition-all duration-200"
                      style={{ width: `${creditsPercent}%` }}
                    />
                  </div>
                </>
              ) : (
                <div className="space-y-1">
                  <div className="text-[18px] font-semibold text-[#FAFAFA]">Pilot režim</div>
                  <p className="text-[12px] text-[#71717A]">
                    Lokálne overenie obnovy konceptu bez účtovania kreditov.
                  </p>
                </div>
              )}
            </div>
          </div>

          {/* Connectors */}
          <div className="rounded-[12px] border border-white/[0.08] bg-[#1F1F22] p-5 flex flex-col justify-between gap-4">
            <div className="flex items-center gap-2 text-[13px] font-semibold text-[#FAFAFA]">
              <Link2 className="w-4 h-4 text-[#A1A1AA]" aria-hidden="true" />
              <h2>Stav modulov</h2>
            </div>

            <div className="space-y-2.5 text-[13px]">
              <div className="flex items-center justify-between">
                <span className="text-[#D4D4D8]">Cloud databáza</span>
                <span className="text-[12px] text-[#4ADE80]">Firestore</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-[#D4D4D8]">Prihlásenie</span>
                <span className="text-[12px] text-[#4ADE80]">Google Auth</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-[#D4D4D8]">API kontrakt</span>
                <span className="text-[12px] text-[#4ADE80]">Zod validácia</span>
              </div>
            </div>
          </div>
        </section>
      </div>
    </main>
  );
}

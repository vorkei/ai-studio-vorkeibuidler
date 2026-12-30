import { useEffect, useState } from 'react';
import { ArrowUp, BarChart3, ChevronDown, Columns3, FileText, Globe } from 'lucide-react';
import { Button, IconButton, Menu, Notice, Segmented } from '../../components/ui';
import type { AppKind } from '../../lib/templates';
import { formatClockTime, formatRelativeTime } from '../../lib/utils';
import { useDailyUsage } from '../../services/dailyUsage';
import { clearLegacySessionDraft } from '../../services/persistence/recovery';
import { useOnline } from '../../services/useOnline';
import { useStore } from '../../stores/useAppStore';
import { MAX_PROMPT_LENGTH } from '../../../shared/contracts';
import { validateAttachment } from '../../services/contracts/validatedClient';
import { createTextAttachment, formatPromptWithAttachments } from '../chat/attachments';
import { PromptLengthHint } from '../chat/PromptLengthHint';
import { RecentProjects } from './RecentProjects';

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
  { id: 'code', label: 'Vytvoriť', hint: 'AI rovno vytvorí aplikáciu' },
  { id: 'plan', label: 'Najprv plán', hint: 'AI najprv navrhne plán, aplikáciu vytvorí po tvojom súhlase' },
] as const;

export function LandingPage({ onOpenProjects }: { onOpenProjects: () => void }) {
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

  const [pendingTemplate, setPendingTemplate] = useState<(typeof TEMPLATE_ACTIONS)[number] | null>(null);
  const [confirmClearOpen, setConfirmClearOpen] = useState(false);

  useEffect(() => {
    if (!promptDraft.trim()) {
      setConfirmClearOpen(false);
      setPendingTemplate(null);
    }
  }, [promptDraft]);

  useEffect(() => {
    clearLegacySessionDraft();
  }, []);

  const submit = () => {
    const value = promptDraft.trim();
    if (!online || !value || busy) return;
    void generateInNewProject(value);
  };

  const startTemplate = (prompt: string, kind: AppKind) => {
    setPendingTemplate(null);
    void generateInNewProject(prompt, kind);
  };

  const hasText = promptDraft.trim().length > 0;
  const fits = promptDraft.trim().length <= MAX_PROMPT_LENGTH;

  return (
    <main className="flex-1 min-h-0 overflow-y-auto vk-scroll-clean bg-canvas px-4 sm:px-6 pt-8 sm:pt-16 pb-[max(2rem,env(safe-area-inset-bottom))]">
      <div className="w-full max-w-5xl mx-auto space-y-10 sm:space-y-16">
        <div className="max-w-3xl mx-auto space-y-4">
          <h1 className="text-heading sm:text-display font-semibold tracking-tight text-center text-balance pb-2">
            Čo chceš postaviť?
          </h1>

          {autoRestoredDraft && (
            <Notice
              tone="info"
              role="status"
              onClose={dismissAutoRestoredBanner}
              closeLabel="Skryť oznam"
              actions={
                <Button
                  variant="ghost"
                  onClick={() => {
                    setPromptDraft('');
                    dismissAutoRestoredBanner();
                  }}
                >
                  Zahodiť
                </Button>
              }
            >
              Obnovil som tvoj posledný rozpísaný nápad ({formatRelativeTime(autoRestoredDraft.savedAt)}).
            </Notice>
          )}

          <div
            role="group"
            aria-label="Zadanie nového projektu"
            className="rounded-xl border border-line-strong bg-surface focus-within:border-dim p-4"
          >
            <textarea
              id="homeInput"
              rows={3}
              aria-label="Tvoj nápad"
              value={promptDraft}
              onChange={e => setPromptDraft(e.target.value)}
              placeholder="Opíš, akú aplikáciu chceš vytvoriť…"
              onKeyDown={e => {
                if (e.key !== 'Enter') return;
                if (e.ctrlKey || e.metaKey || (!e.shiftKey && window.innerWidth >= 768)) {
                  e.preventDefault();
                  submit();
                }
              }}
              className="block w-full max-h-60 resize-none field-sizing-content bg-transparent text-body text-ink focus-visible:outline-none"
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

            <div className="mt-3 flex items-center gap-2 flex-wrap">
              <Segmented
                kind="radio"
                label="Čo má AI spraviť"
                options={CREATE_OPTIONS}
                // „Automaticky“ is chosen in the project and starts creating right away in most cases.
                value={submitIntent === 'plan' ? 'plan' : 'code'}
                onChange={setSubmitIntent}
              />
              <Menu
                label="Dôkladnosť AI"
                align="start"
                items={MODEL_OPTIONS.map(option => ({
                  ...option,
                  checked: generationMode === option.id,
                  onSelect: () => setGenerationMode(option.id),
                }))}
                trigger={props => (
                  <Button variant="ghost" {...props}>
                    {MODEL_OPTIONS.find(option => option.id === generationMode)?.label ?? 'Vyvážený'}
                    <ChevronDown className="w-4 h-4" aria-hidden="true" />
                  </Button>
                )}
              />

              <div className="ml-auto flex items-center gap-2">
                {hasText && lastDraftSavedAt && !confirmClearOpen && (
                  <span className="hidden md:inline text-caption tabular-nums text-muted">
                    Uložené {formatClockTime(lastDraftSavedAt)}
                  </span>
                )}
                {hasText &&
                  (confirmClearOpen ? (
                    <>
                      <Button variant="ghost" onClick={() => setConfirmClearOpen(false)}>
                        Nechať
                      </Button>
                      <Button variant="danger" onClick={() => setPromptDraft('')}>
                        Zmazať
                      </Button>
                    </>
                  ) : (
                    <Button
                      variant="ghost"
                      onClick={() => (promptDraft.trim().length > 30 ? setConfirmClearOpen(true) : setPromptDraft(''))}
                    >
                      Vyčistiť
                    </Button>
                  ))}
                <IconButton
                  id="homeSend"
                  label="Vytvoriť projekt"
                  variant="primary"
                  disabled={!online || busy || !hasText || !fits}
                  onClick={submit}
                >
                  <ArrowUp aria-hidden="true" />
                </IconButton>
              </div>
            </div>
          </div>

          {pendingTemplate && (
            <Notice
              tone="warn"
              role="region"
              label="Ochrana rozpísaného nápadu"
              actions={
                <>
                  <Button onClick={() => setPendingTemplate(null)}>Zrušiť</Button>
                  <Button
                    onClick={() => startTemplate(`${pendingTemplate.prompt}\n\n${promptDraft.trim()}`, pendingTemplate.kind)}
                  >
                    Spojiť
                  </Button>
                  <Button onClick={() => startTemplate(pendingTemplate.prompt, pendingTemplate.kind)}>Nahradiť</Button>
                </>
              }
            >
              V poli už máš rozpísaný text. Chceš ho so šablónou <strong>{pendingTemplate.label}</strong> spojiť, alebo ňou
              nahradiť?
            </Notice>
          )}

          <div id="homeChips" className="flex flex-wrap items-center justify-center gap-2">
            {TEMPLATE_ACTIONS.map(item => (
              <Button
                key={item.kind}
                data-kind={item.kind}
                disabled={!online}
                icon={<item.icon className="w-4 h-4 text-muted" aria-hidden="true" />}
                onClick={() => (promptDraft.trim() ? setPendingTemplate(item) : startTemplate(item.prompt, item.kind))}
              >
                {item.label}
              </Button>
            ))}
            <Button
              variant="ghost"
              onClick={() => {
                useStore.getState().goEditor();
                useStore.getState().setEdTab('blueprints');
              }}
            >
              Všetky šablóny
            </Button>
          </div>

          {usage && (
            <p className="text-center text-ui text-muted tabular-nums">
              Dnes ešte <strong className="font-semibold text-ink">{usage.remaining}</strong>{' '}
              <span>z {usage.limit} požiadaviek na AI</span>
              {', obnoví sa o '}
              {new Date(usage.resetsAt).toLocaleTimeString('sk-SK', { hour: 'numeric', minute: '2-digit' })}.
            </p>
          )}
        </div>

        <RecentProjects onOpenAll={onOpenProjects} />
      </div>
    </main>
  );
}

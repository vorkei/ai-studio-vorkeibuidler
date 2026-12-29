import { useEffect, useState } from 'react';
import {
  ArrowRight,
  Check,
  CheckCircle2,
  Circle,
  Copy,
  GitBranch,
  Layers,
  MessageSquare,
} from 'lucide-react';
import { persistenceScope } from '../../services/persistence/db';
import { useStore } from '../../stores/useAppStore';
import { V0LiveChatDemo } from './demo/V0LiveChatDemo';
import { V0_PROMPT_DECK, formatAllPromptsForCopy, type PromptBlueprint } from './promptData';

const DONE_STORAGE_PREFIX = 'vorkei_v0pack_done::';

function readDoneIds(dbName: string | null): string[] {
  if (!dbName) return [];
  try {
    const raw = window.localStorage.getItem(DONE_STORAGE_PREFIX + dbName);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === 'string') : [];
  } catch {
    return [];
  }
}

function writeDoneIds(dbName: string | null, ids: string[]): void {
  if (!dbName) return;
  try {
    window.localStorage.setItem(DONE_STORAGE_PREFIX + dbName, JSON.stringify(ids));
  } catch {
    /* ignore storage quota failures */
  }
}

async function copyTextSafe(text: string): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      /* fallback below */
    }
  }
  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

export function V0PackView() {
  const toast = useStore(s => s.toast);
  const scopeName = persistenceScope().databaseName;

  const [tab, setTab] = useState<'prompts' | 'demo'>('prompts');
  const [selectedId, setSelectedId] = useState<string>(V0_PROMPT_DECK[0].id);
  const [doneIds, setDoneIds] = useState<string[]>(() => readDoneIds(scopeName));
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [copiedAll, setCopiedAll] = useState(false);

  // Re-sync completion state strictly per active account scope.
  useEffect(() => {
    setDoneIds(readDoneIds(scopeName));
  }, [scopeName]);

  const selectedPrompt: PromptBlueprint =
    V0_PROMPT_DECK.find(item => item.id === selectedId) ?? V0_PROMPT_DECK[0];

  const completedCount = V0_PROMPT_DECK.filter(item => doneIds.includes(item.id)).length;

  const toggleDone = (id: string) => {
    setDoneIds(prev => {
      const next = prev.includes(id) ? prev.filter(item => item !== id) : [...prev, id];
      writeDoneIds(scopeName, next);
      return next;
    });
  };

  const handleCopyPrompt = async (item: PromptBlueprint) => {
    const ok = await copyTextSafe(item.promptText);
    if (ok) {
      setCopiedId(item.id);
      toast(`Prompt ${item.order} bol skopírovaný do schránky`, 'ok');
      window.setTimeout(() => {
        setCopiedId(curr => (curr === item.id ? null : curr));
      }, 1800);
    } else {
      toast('Kopírovanie sa nepodarilo. Označ text manuálne.', 'warn');
    }
  };

  const handleCopyAll = async () => {
    const ok = await copyTextSafe(formatAllPromptsForCopy());
    if (ok) {
      setCopiedAll(true);
      toast('Všetkých 6 promptov bolo skopírovaných do schránky', 'ok');
      window.setTimeout(() => setCopiedAll(false), 2000);
    } else {
      toast('Kopírovanie sa nepodarilo.', 'warn');
    }
  };

  return (
    <main className="flex-1 overflow-y-auto vk-scroll-clean px-4 sm:px-6 py-5 bg-[var(--bg-canvas)]">
      <div className="max-w-[1280px] mx-auto space-y-5">
        {/* Top view header */}
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 border-b border-[var(--border)] pb-4">
          <div className="space-y-1">
            <h1 className="text-[20px] font-semibold tracking-tight text-[var(--text)]">
              v0 Balík pre VORKEI
            </h1>
            <p className="text-[13px] text-[var(--muted)] max-w-[680px]">
              6 pripravených implementačných promptov podľa architektúry v0 iOS pre web aj mobilnú PWA a živé ukážkové chat rozhranie.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <div
              className="flex items-center gap-1 p-1 rounded-[999px] bg-[var(--surface)] border border-[var(--border)]"
              role="tablist"
              aria-label="Prepínač v0 balíka"
            >
              <button
                type="button"
                role="tab"
                aria-selected={tab === 'prompts'}
                onClick={() => setTab('prompts')}
                className={`h-8 px-3.5 rounded-[999px] text-[13px] font-medium flex items-center gap-1.5 whitespace-nowrap transition-colors ${
                  tab === 'prompts'
                    ? 'bg-[var(--surface-elevated)] text-[var(--text)] shadow-sm'
                    : 'text-[var(--muted)] hover:text-[var(--text)]'
                }`}
              >
                <Layers className="w-3.5 h-3.5" aria-hidden="true" />
                6 promptov
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={tab === 'demo'}
                onClick={() => setTab('demo')}
                className={`h-8 px-3.5 rounded-[999px] text-[13px] font-medium flex items-center gap-1.5 whitespace-nowrap transition-colors ${
                  tab === 'demo'
                    ? 'bg-[var(--surface-elevated)] text-[var(--text)] shadow-sm'
                    : 'text-[var(--muted)] hover:text-[var(--text)]'
                }`}
              >
                <MessageSquare className="w-3.5 h-3.5" aria-hidden="true" />
                Živé demo chatu
              </button>
            </div>

            {tab === 'prompts' && (
              <button
                type="button"
                onClick={() => void handleCopyAll()}
                className="h-10 px-4 rounded-[999px] bg-[var(--accent)] hover:brightness-110 text-[var(--accent-ink)] text-[13px] font-semibold flex items-center gap-2 whitespace-nowrap transition"
              >
                {copiedAll ? (
                  <Check className="w-4 h-4" aria-hidden="true" />
                ) : (
                  <Copy className="w-4 h-4" aria-hidden="true" />
                )}
                {copiedAll ? 'Skopírovaných 6' : 'Kopírovať všetkých 6'}
              </button>
            )}
          </div>
        </div>

        {tab === 'prompts' ? (
          <div className="grid grid-cols-1 lg:grid-cols-[340px_minmax(0,1fr)] gap-4 items-start">
            {/* Left ordered list of 6 prompts */}
            <aside className="rounded-[18px] vk-card overflow-hidden">
              <div className="px-4 py-3 border-b border-[var(--border)] flex items-center justify-between text-[12px]">
                <span className="font-medium text-[var(--text)]">Zoznam promptov</span>
                <span className="font-mono tabular-nums text-[var(--accent)]">
                  {completedCount} / {V0_PROMPT_DECK.length} hotovo
                </span>
              </div>

              <div className="divide-y divide-[var(--border)]">
                {V0_PROMPT_DECK.map(item => {
                  const isSelected = item.id === selectedPrompt.id;
                  const isDone = doneIds.includes(item.id);
                  return (
                    <div
                      key={item.id}
                      className={`flex items-start gap-2.5 p-3 transition-colors ${
                        isSelected ? 'bg-[var(--surface-elevated)]' : 'hover:bg-white/[0.03]'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => toggleDone(item.id)}
                        aria-label={
                          isDone
                            ? `Označiť prompt ${item.order} ako nedokončený`
                            : `Označiť prompt ${item.order} ako hotový`
                        }
                        className="mt-0.5 p-1 -m-1 text-[var(--dim)] hover:text-[var(--accent)] shrink-0"
                      >
                        {isDone ? (
                          <CheckCircle2 className="w-4 h-4 text-[var(--accent)]" aria-hidden="true" />
                        ) : (
                          <Circle className="w-4 h-4" aria-hidden="true" />
                        )}
                      </button>

                      <button
                        type="button"
                        onClick={() => setSelectedId(item.id)}
                        className="flex-1 min-w-0 text-left space-y-1"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono tabular-nums text-[11px] text-[var(--muted)]">
                            PROMPT {item.order}
                          </span>
                          <span className="text-[11px] font-medium text-[var(--muted)]">
                            {item.impact} · {item.effort}
                          </span>
                        </div>
                        <div
                          className={`text-[13px] font-medium leading-snug ${
                            isDone ? 'text-[var(--muted)] line-through' : 'text-[var(--text)]'
                          }`}
                        >
                          {item.title}
                        </div>
                        <div className="text-[12px] text-[var(--muted)] line-clamp-1">
                          {item.shortSubtitle}
                        </div>
                      </button>
                    </div>
                  );
                })}
              </div>
            </aside>

            {/* Right detail inspector & copy-ready prompt */}
            <section className="rounded-[18px] vk-card overflow-hidden">
              <div className="p-5 border-b border-[var(--border)] space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                  <div className="space-y-1.5 min-w-0">
                    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[12px] text-[var(--muted)]">
                      <span className="font-mono tabular-nums text-[var(--accent)]">
                        PROMPT {selectedPrompt.order} / 6
                      </span>
                      <span className="text-[var(--dim)]" aria-hidden="true">
                        ·
                      </span>
                      <span className="inline-flex items-center gap-1 font-mono text-[var(--text)]/85">
                        <GitBranch className="w-3.5 h-3.5 text-[var(--muted)]" aria-hidden="true" />
                        {selectedPrompt.branch}
                      </span>
                    </div>
                    <h2 className="text-[18px] font-semibold tracking-tight text-[var(--text)]">
                      {selectedPrompt.title}
                    </h2>
                    <p className="text-[13px] text-[var(--muted)] leading-relaxed max-w-[740px]">
                      {selectedPrompt.summary}
                    </p>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => toggleDone(selectedPrompt.id)}
                      className={`h-9 px-3.5 rounded-[999px] border text-[12px] font-medium flex items-center gap-1.5 whitespace-nowrap transition-colors ${
                        doneIds.includes(selectedPrompt.id)
                          ? 'border-[var(--accent)]/40 bg-[var(--accent-soft)] text-[var(--accent)]'
                          : 'border-[var(--border)] text-[var(--text)] hover:bg-white/[0.06]'
                      }`}
                    >
                      {doneIds.includes(selectedPrompt.id) ? (
                        <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                      ) : (
                        <Circle className="w-3.5 h-3.5" aria-hidden="true" />
                      )}
                      {doneIds.includes(selectedPrompt.id) ? 'Hotovo' : 'Označiť hotové'}
                    </button>

                    <button
                      type="button"
                      onClick={() => void handleCopyPrompt(selectedPrompt)}
                      className="h-9 px-4 rounded-[999px] bg-[var(--accent)] hover:brightness-110 text-[var(--accent-ink)] text-[12px] font-semibold flex items-center gap-1.5 whitespace-nowrap transition"
                    >
                      {copiedId === selectedPrompt.id ? (
                        <Check className="w-3.5 h-3.5" aria-hidden="true" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                      )}
                      {copiedId === selectedPrompt.id ? 'Skopírované' : 'Kopírovať prompt'}
                    </button>
                  </div>
                </div>

                {/* v0 iOS -> VORKEI Web/PWA mapping */}
                <div className="grid grid-cols-1 md:grid-cols-[1fr_auto_1fr] gap-2.5 items-stretch text-[12px]">
                  <div className="rounded-[14px] border border-[var(--border)] bg-[var(--bg-outer)] p-3 space-y-1">
                    <div className="font-medium text-[var(--muted)]">v0 iOS princíp</div>
                    <div className="text-[var(--text)]/90 leading-relaxed">{selectedPrompt.v0Principle}</div>
                  </div>
                  <div className="hidden md:flex items-center justify-center text-[var(--dim)]">
                    <ArrowRight className="w-4 h-4" aria-hidden="true" />
                  </div>
                  <div className="rounded-[14px] border border-[var(--accent)]/25 bg-[var(--accent-soft)] p-3 space-y-1">
                    <div className="font-medium text-[var(--accent)]">VORKEI Web + mobilná PWA</div>
                    <div className="text-[var(--text)]/90 leading-relaxed">{selectedPrompt.webEquivalent}</div>
                  </div>
                </div>
              </div>

              {/* Checklist */}
              <div className="px-5 py-4 border-b border-[var(--border)] space-y-2.5">
                <h3 className="text-[13px] font-semibold text-[var(--text)]">Kontrolný zoznam</h3>
                <ul className="space-y-1.5 text-[13px] text-[var(--text)]/85">
                  {selectedPrompt.checklist.map(point => (
                    <li key={point} className="flex items-start gap-2.5">
                      <span
                        className="mt-1.5 w-1.5 h-1.5 rounded-full bg-[var(--accent)] shrink-0"
                        aria-hidden="true"
                      />
                      <span className="leading-relaxed">{point}</span>
                    </li>
                  ))}
                </ul>
              </div>

              {/* Copy-ready prompt text */}
              <div className="p-5 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-[13px] font-semibold text-[var(--text)]">
                    Pripravený text promptu (na priame vloženie)
                  </h3>
                  <button
                    type="button"
                    onClick={() => setTab('demo')}
                    className="text-[12px] font-medium text-[var(--accent)] hover:brightness-110 whitespace-nowrap"
                  >
                    Vyskúšať v živom deme
                  </button>
                </div>
                <pre className="rounded-[14px] vk-terminal p-4 text-[12.5px] leading-[1.65] font-mono text-[var(--text)]/90 whitespace-pre-wrap break-words overflow-x-auto select-text">
                  {selectedPrompt.promptText}
                </pre>
              </div>
            </section>
          </div>
        ) : (
          <V0LiveChatDemo />
        )}
      </div>
    </main>
  );
}

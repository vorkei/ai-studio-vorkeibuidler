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
    <main className="flex-1 overflow-y-auto px-4 sm:px-6 py-5 bg-[#171717]">
      <div className="max-w-[1280px] mx-auto space-y-5">
        {/* Top view header */}
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 border-b border-white/[0.08] pb-4">
          <div className="space-y-1">
            <h1 className="text-[20px] font-semibold tracking-tight text-[#FAFAFA]">
              v0 Balík pre VORKEI
            </h1>
            <p className="text-[13px] text-[#A1A1AA] max-w-[680px]">
              6 pripravených implementačných promptov podľa architektúry v0 iOS pre web aj mobilnú PWA a živé ukážkové chat rozhranie.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <div
              className="flex items-center gap-1 p-1 rounded-[10px] bg-[#1B1B1E] border border-white/[0.08]"
              role="tablist"
              aria-label="Prepínač v0 balíka"
            >
              <button
                type="button"
                role="tab"
                aria-selected={tab === 'prompts'}
                onClick={() => setTab('prompts')}
                className={`h-8 px-3 rounded-lg text-[13px] font-medium flex items-center gap-1.5 whitespace-nowrap transition-colors ${
                  tab === 'prompts'
                    ? 'bg-[#27272B] text-[#FAFAFA]'
                    : 'text-[#A1A1AA] hover:text-[#FAFAFA]'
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
                className={`h-8 px-3 rounded-lg text-[13px] font-medium flex items-center gap-1.5 whitespace-nowrap transition-colors ${
                  tab === 'demo'
                    ? 'bg-[#27272B] text-[#FAFAFA]'
                    : 'text-[#A1A1AA] hover:text-[#FAFAFA]'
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
                className="h-10 px-3.5 rounded-[10px] bg-[#16A34A] hover:bg-[#15803D] text-[#052E16] text-[13px] font-semibold flex items-center gap-2 whitespace-nowrap transition-colors"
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
            <aside className="rounded-[14px] border border-white/[0.08] bg-[#1B1B1E] overflow-hidden">
              <div className="px-4 py-3 border-b border-white/[0.07] flex items-center justify-between text-[12px]">
                <span className="font-medium text-[#D4D4D8]">Zoznam promptov</span>
                <span className="font-mono tabular-nums text-[#4ADE80]">
                  {completedCount} / {V0_PROMPT_DECK.length} hotovo
                </span>
              </div>

              <div className="divide-y divide-white/[0.06]">
                {V0_PROMPT_DECK.map(item => {
                  const isSelected = item.id === selectedPrompt.id;
                  const isDone = doneIds.includes(item.id);
                  return (
                    <div
                      key={item.id}
                      className={`flex items-start gap-2.5 p-3 transition-colors ${
                        isSelected ? 'bg-[#27272B]/80' : 'hover:bg-white/[0.03]'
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
                        className="mt-0.5 p-1 -m-1 text-[#71717A] hover:text-[#4ADE80] shrink-0"
                      >
                        {isDone ? (
                          <CheckCircle2 className="w-4 h-4 text-[#4ADE80]" aria-hidden="true" />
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
                          <span className="font-mono tabular-nums text-[11px] text-[#71717A]">
                            PROMPT {item.order}
                          </span>
                          <span className="text-[11px] font-medium text-[#A1A1AA]">
                            {item.impact} · {item.effort}
                          </span>
                        </div>
                        <div
                          className={`text-[13px] font-medium leading-snug ${
                            isDone ? 'text-[#A1A1AA] line-through' : 'text-[#FAFAFA]'
                          }`}
                        >
                          {item.title}
                        </div>
                        <div className="text-[12px] text-[#71717A] line-clamp-1">
                          {item.shortSubtitle}
                        </div>
                      </button>
                    </div>
                  );
                })}
              </div>
            </aside>

            {/* Right detail inspector & copy-ready prompt */}
            <section className="rounded-[14px] border border-white/[0.08] bg-[#1F1F22] overflow-hidden">
              <div className="p-5 border-b border-white/[0.07] space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                  <div className="space-y-1.5 min-w-0">
                    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[12px] text-[#A1A1AA]">
                      <span className="font-mono tabular-nums text-[#4ADE80]">
                        PROMPT {selectedPrompt.order} / 6
                      </span>
                      <span className="text-[#52525B]" aria-hidden="true">
                        ·
                      </span>
                      <span className="inline-flex items-center gap-1 font-mono text-[#D4D4D8]">
                        <GitBranch className="w-3.5 h-3.5 text-[#71717A]" aria-hidden="true" />
                        {selectedPrompt.branch}
                      </span>
                    </div>
                    <h2 className="text-[18px] font-semibold tracking-tight text-[#FAFAFA]">
                      {selectedPrompt.title}
                    </h2>
                    <p className="text-[13px] text-[#A1A1AA] leading-relaxed max-w-[740px]">
                      {selectedPrompt.summary}
                    </p>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => toggleDone(selectedPrompt.id)}
                      className={`h-9 px-3 rounded-lg border text-[12px] font-medium flex items-center gap-1.5 whitespace-nowrap transition-colors ${
                        doneIds.includes(selectedPrompt.id)
                          ? 'border-[#16A34A]/40 bg-[#16A34A]/15 text-[#4ADE80]'
                          : 'border-white/[0.12] text-[#D4D4D8] hover:bg-white/[0.05]'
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
                      className="h-9 px-3.5 rounded-lg bg-[#16A34A] hover:bg-[#15803D] text-[#052E16] text-[12px] font-semibold flex items-center gap-1.5 whitespace-nowrap transition-colors"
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
                  <div className="rounded-[10px] border border-white/[0.08] bg-[#171717] p-3 space-y-1">
                    <div className="font-medium text-[#71717A]">v0 iOS princíp</div>
                    <div className="text-[#E4E4E7] leading-relaxed">{selectedPrompt.v0Principle}</div>
                  </div>
                  <div className="hidden md:flex items-center justify-center text-[#52525B]">
                    <ArrowRight className="w-4 h-4" aria-hidden="true" />
                  </div>
                  <div className="rounded-[10px] border border-[#16A34A]/25 bg-[#16A34A]/[0.06] p-3 space-y-1">
                    <div className="font-medium text-[#4ADE80]">VORKEI Web + mobilná PWA</div>
                    <div className="text-[#E4E4E7] leading-relaxed">{selectedPrompt.webEquivalent}</div>
                  </div>
                </div>
              </div>

              {/* Checklist */}
              <div className="px-5 py-4 border-b border-white/[0.07] space-y-2.5">
                <h3 className="text-[13px] font-semibold text-[#FAFAFA]">Kontrolný zoznam</h3>
                <ul className="space-y-1.5 text-[13px] text-[#D4D4D8]">
                  {selectedPrompt.checklist.map(point => (
                    <li key={point} className="flex items-start gap-2.5">
                      <span
                        className="mt-1.5 w-1.5 h-1.5 rounded-full bg-[#4ADE80] shrink-0"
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
                  <h3 className="text-[13px] font-semibold text-[#FAFAFA]">
                    Pripravený text promptu (na priame vloženie)
                  </h3>
                  <button
                    type="button"
                    onClick={() => setTab('demo')}
                    className="text-[12px] font-medium text-[#4ADE80] hover:text-[#86EFAC] whitespace-nowrap"
                  >
                    Vyskúšať v živom deme
                  </button>
                </div>
                <pre className="rounded-[12px] border border-white/[0.08] bg-[#141416] p-4 text-[12.5px] leading-[1.65] font-mono text-[#E4E4E7] whitespace-pre-wrap break-words overflow-x-auto select-text">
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

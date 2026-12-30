import { memo, useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { ArrowDown, ClipboardList, Code2, Eye, ListChecks, Pencil, RotateCcw } from 'lucide-react';
import type { Message } from '../../stores/useAppStore';
import { useMessageList } from './ChatProvider';
import { useDisableFade } from './DisableFadeProvider';
import {
  useFirstMessageAnimation,
  useInitialScrollToEnd,
  useKeyboardAwareMessageList,
  useMessageBlankSize,
  useScrollWhenComposerSizeUpdates,
} from './hooks';
import { ActivityTimeline } from './ActivityTimeline';
import { StreamingMarkdown } from './StreamFadeText';

interface MessageBubbleProps {
  message: Message;
  animateEnter: boolean;
  waitForFade: boolean;
  animateFadeIn: boolean;
  isStreaming?: boolean;
  canGenerateFromPlan?: boolean;
  onGenerateFromPlan?: (planText: string) => void;
  onShown?: (id: string) => void;
  bubbleRef?: RefObject<HTMLDivElement | null>;
}

const MessageBubble = memo(
  function MessageBubble({
    message,
    animateEnter,
    waitForFade,
    animateFadeIn,
    isStreaming = false,
    canGenerateFromPlan = false,
    onGenerateFromPlan,
    onShown,
    bubbleRef,
  }: MessageBubbleProps) {
    useEffect(() => {
      if (animateFadeIn && onShown) {
        const timer = window.setTimeout(() => onShown(message.id), 340);
        return () => window.clearTimeout(timer);
      }
    }, [animateFadeIn, onShown, message.id]);

    const motionClass = animateEnter
      ? 'v0-first-user-in'
      : waitForFade
        ? 'opacity-0'
        : animateFadeIn
          ? 'v0-first-assistant-in'
          : '';

    if (message.role === 'system') {
      return (
        <p className="flex items-center gap-1.5 px-1 text-[12px] text-[var(--muted)]">
          <ListChecks className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          Rozhodnutia projektu sa zmenili
        </p>
      );
    }

    if (message.role === 'user') {
      return (
        <div ref={bubbleRef} className={`flex justify-end ${motionClass}`}>
          <div className="max-w-[85%] rounded-[18px] bg-[var(--surface-elevated)] border border-[var(--border)] px-3.5 py-2.5 text-[14px] leading-[1.45] text-[var(--text)] whitespace-pre-wrap break-words">
            {message.text}
          </div>
        </div>
      );
    }

    const showPlanCta =
      message.intent === 'plan' &&
      message.done !== false &&
      !isStreaming &&
      message.text.trim().length > 0 &&
      !!onGenerateFromPlan;

    const hasSteps = Boolean(message.steps && message.steps.length > 0);

    return (
      <div
        ref={bubbleRef}
        className={`px-1 py-0.5 text-[14px] leading-[1.52] text-[var(--text)] ${motionClass}`}
      >
        {hasSteps && (
          <ActivityTimeline
            steps={message.steps!}
            isStreaming={isStreaming}
          />
        )}
        <StreamingMarkdown
          text={message.text}
          messageId={message.id}
          isStreaming={isStreaming}
        />
        {showPlanCta && (
          <div className="mt-2.5 pt-2.5 border-t border-[var(--border)] flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-[11.5px] font-medium text-[var(--amber)]">
              <ClipboardList className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>Plán bez zmeny kódu</span>
            </span>
            <button
              type="button"
              disabled={!canGenerateFromPlan}
              onClick={() => onGenerateFromPlan?.(message.text)}
              className="min-h-[36px] px-3 rounded-[10px] bg-[var(--accent)] hover:opacity-92 disabled:opacity-45 text-[var(--accent-ink)] text-[12px] font-semibold inline-flex items-center gap-1.5 transition-opacity whitespace-nowrap"
            >
              <Code2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>Vygenerovať kód</span>
            </button>
          </div>
        )}
      </div>
    );
  },
  (prev, next) =>
    prev.message.id === next.message.id &&
    prev.message.text === next.message.text &&
    prev.message.role === next.message.role &&
    prev.message.intent === next.message.intent &&
    prev.message.done === next.message.done &&
    prev.message.steps === next.message.steps &&
    prev.animateEnter === next.animateEnter &&
    prev.waitForFade === next.waitForFade &&
    prev.animateFadeIn === next.animateFadeIn &&
    prev.isStreaming === next.isStreaming &&
    prev.canGenerateFromPlan === next.canGenerateFromPlan &&
    prev.onGenerateFromPlan === next.onGenerateFromPlan &&
    prev.bubbleRef === next.bubbleRef,
);

/** Real elapsed timer shown strictly while SSE generation is actively running. */
function ActiveStreamingIndicator({ phase }: { phase: 'idle' | 'text' | 'code' }) {
  const [elapsedSec, setElapsedSec] = useState(0);

  useEffect(() => {
    const start = Date.now();
    const timer = window.setInterval(() => {
      setElapsedSec(Math.floor((Date.now() - start) / 1000));
    }, 1000);
    return () => window.clearInterval(timer);
  }, []);

  const label = phase === 'code' ? 'Generujem kód aplikácie…' : 'Pripravujem odpoveď…';

  return (
    <div className="vk-fade-slide-in flex flex-col gap-1.5 px-1 py-1.5" role="status" aria-live="polite">
      <div className="vk-shimmer-text text-[13.5px] font-medium">{label}</div>
      <div className="flex items-center gap-2 text-[12.5px] text-[var(--muted)] tabular-nums">
        <svg className="w-4 h-4 shrink-0 text-[var(--accent)]" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
          <path
            className="vk-sparkle-main"
            d="M8 1.5L9.4 6.6L14.5 8L9.4 9.4L8 14.5L6.6 9.4L1.5 8L6.6 6.6L8 1.5Z"
          />
          <circle className="vk-sparkle-dot-1" cx="3" cy="3" r="1" />
          <circle className="vk-sparkle-dot-2" cx="13" cy="13" r="1" />
        </svg>
        <span className="font-mono">{elapsedSec}s</span>
      </div>
    </div>
  );
}

export interface EmbeddedPreviewMeta {
  title: string;
  version: number;
  time: string;
  onTry: () => void;
  onEdit: () => void;
}

export interface MessagesListProps {
  messages: Message[];
  isExistingHistory: boolean;
  generating?: boolean;
  streamingPhase?: 'idle' | 'text' | 'code';
  emptyText?: string;
  previewCard?: EmbeddedPreviewMeta | null;
  onGenerateFromPlan?: (planText: string) => void;
  onRetry?: () => void;
}


export function MessagesList({
  messages,
  isExistingHistory,
  generating = false,
  streamingPhase = 'idle',
  emptyText = 'Zatiaľ žiadne správy. Opíš, čo chceš vytvoriť alebo upraviť.',
  previewCard = null,
  onGenerateFromPlan,
  onRetry,
}: MessagesListProps) {
  const { listRef, handleScroll, scrollToEnd } = useMessageList();
  const { markManySeen } = useDisableFade();

  const lastUserRef = useRef<HTMLDivElement | null>(null);
  const lastAssistantRef = useRef<HTMLDivElement | null>(null);

  const messageMeta = useMemo(() => {
    const firstUser = messages.find(m => m.role === 'user');
    const firstAssistant = messages.find(m => m.role === 'assistant');

    let lastUserIndex = -1;
    let lastAssistantIndex = -1;
    for (let i = messages.length - 1; i >= 0; i--) {
      if (lastUserIndex === -1 && messages[i].role === 'user') lastUserIndex = i;
      if (lastAssistantIndex === -1 && messages[i].role === 'assistant') lastAssistantIndex = i;
      if (lastUserIndex !== -1 && lastAssistantIndex !== -1) break;
    }

    const lastUser = lastUserIndex >= 0 ? messages[lastUserIndex] : undefined;
    const lastAssistant = lastAssistantIndex >= 0 ? messages[lastAssistantIndex] : undefined;
    const hasTrailingAssistant = lastAssistantIndex > lastUserIndex && lastAssistantIndex !== -1;

    return {
      firstUser,
      firstAssistant,
      lastUser,
      lastAssistant,
      hasTrailingAssistant,
    };
  }, [messages]);

  const { isSettled } = useInitialScrollToEnd({
    enabled: isExistingHistory && messages.length > 0,
  });

  const {
    shouldAnimateFirstUser,
    shouldWaitForAssistantFade,
    shouldAnimateFirstAssistant,
    markMessageSeen,
  } = useFirstMessageAnimation({
    disabled: isExistingHistory,
    firstUserMessageId: messageMeta.firstUser?.id,
    firstAssistantMessageId: messageMeta.firstAssistant?.id,
  });

  useMessageBlankSize({
    lastUserMessageId: messageMeta.lastUser?.id,
    lastAssistantMessageId: messageMeta.lastAssistant?.id,
    isExistingHistory,
    hasTrailingAssistant: messageMeta.hasTrailingAssistant,
    lastUserRef,
    lastAssistantRef,
  });

  const { bottomInsetPx, composerHeight } = useKeyboardAwareMessageList(18);
  useScrollWhenComposerSizeUpdates(48);

  useEffect(() => {
    if (isExistingHistory && messages.length > 0) {
      markManySeen(messages.map(m => m.id));
    }
  }, [isExistingHistory, messages, markManySeen]);

  const prevGeneratingRef = useRef<boolean>(generating);
  useEffect(() => {
    if (prevGeneratingRef.current && !generating && messages.length > 0) {
      markManySeen(messages.map(m => m.id));
    }
    prevGeneratingRef.current = generating;
  }, [generating, messages, markManySeen]);

  const lastMessage = messages.findLast(m => m.role !== 'system');
  const unanswered = !generating && (lastMessage?.role === 'user' || Boolean(lastMessage?.failed));

  // The end of the last answer, not the end of the list: below it is only empty space.
  const endRef = useRef<HTMLDivElement | null>(null);
  const [endBelow, setEndBelow] = useState(false);
  useEffect(() => {
    const list = listRef.current;
    const end = endRef.current;
    if (!list || !end) return;
    const observer = new IntersectionObserver(
      ([entry]) => setEndBelow(entry.boundingClientRect.top >= (entry.rootBounds?.bottom ?? Infinity)),
      { root: list, rootMargin: `0px 0px -${Math.round(composerHeight)}px 0px` },
    );
    observer.observe(end);
    return () => observer.disconnect();
  }, [listRef, composerHeight]);
  const showJumpToEnd = messages.length > 0 && endBelow;

  return (
    <div className="relative flex-1 min-h-0 flex flex-col">
      <div
        ref={listRef}
        onScroll={handleScroll}
        className="flex-1 overflow-y-auto vk-scroll-clean px-3.5 pt-3.5 space-y-3 transition-opacity duration-150"
        style={{
          paddingBottom: `${bottomInsetPx}px`,
          opacity: isSettled ? 1 : 0,
        }}
      >
        {messages.length === 0 ? (
          <p className="text-[13.5px] text-[var(--muted)] leading-relaxed px-1">{emptyText}</p>
        ) : (
          messages.map(msg => {
            const isFirstUser = msg.id === messageMeta.firstUser?.id;
            const isFirstAssistant = msg.id === messageMeta.firstAssistant?.id;
            const isLastUser = msg.id === messageMeta.lastUser?.id;
            const isLastAssistant =
              messageMeta.hasTrailingAssistant && msg.id === messageMeta.lastAssistant?.id;

            return (
              <MessageBubble
                key={msg.id}
                message={msg}
                bubbleRef={isLastUser ? lastUserRef : isLastAssistant ? lastAssistantRef : undefined}
                animateEnter={isFirstUser && shouldAnimateFirstUser}
                waitForFade={isFirstAssistant && shouldWaitForAssistantFade}
                animateFadeIn={isFirstAssistant && shouldAnimateFirstAssistant}
                isStreaming={generating && isLastAssistant}
                canGenerateFromPlan={!generating}
                onGenerateFromPlan={onGenerateFromPlan}
                onShown={markMessageSeen}
              />
            );
          })
        )}

        <div ref={endRef} className="h-px" aria-hidden="true" />

        {unanswered && onRetry && (
          <div className="flex flex-wrap items-center gap-2.5 px-1">
            {lastMessage?.role === 'user' && (
              <span className="text-[12.5px] text-[var(--muted)]">Na toto zadanie ešte neprišla odpoveď.</span>
            )}
            <button
              type="button"
              onClick={onRetry}
              className="min-h-[44px] px-4 rounded-[999px] border border-[var(--border-strong)] bg-[var(--surface-elevated)] text-[13px] font-semibold text-[var(--text)] inline-flex items-center gap-2 whitespace-nowrap"
            >
              <RotateCcw className="w-4 h-4 text-[var(--accent)]" aria-hidden="true" />
              Skúsiť znova
            </button>
          </div>
        )}

        {/* Embedded preview card matching reference prototype when a version is ready */}
        {!generating && previewCard && (
          <div className="vk-card vk-fade-slide-in p-3.5 space-y-3 border-[var(--accent)]/35 shadow-[0_8px_28px_rgba(48,209,88,0.08)]">
            <div className="flex items-center justify-between gap-2 text-[12px]">
              <span className="inline-flex items-center gap-1.5 text-[var(--muted)] font-medium">
                <span className="vk-status-dot" aria-hidden="true" />
                Živý náhľad
              </span>
              <span className="font-mono tabular-nums text-[var(--accent)] font-semibold">
                v{previewCard.version} · {previewCard.time}
              </span>
            </div>
            <div className="rounded-[12px] border border-[var(--border)] bg-[var(--bg-terminal)] px-3 py-2.5 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="text-[13.5px] font-semibold text-[var(--text)] truncate">
                  {previewCard.title}
                </div>
                <div className="text-[11.5px] text-[var(--muted)]">Appka je pripravená</div>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={previewCard.onTry}
                  className="min-h-[34px] px-3 rounded-[10px] bg-[var(--accent)] hover:opacity-92 text-[var(--accent-ink)] text-[12px] font-semibold inline-flex items-center gap-1 whitespace-nowrap"
                >
                  <Eye className="w-3.5 h-3.5" aria-hidden="true" />
                  Vyskúšať
                </button>
                <button
                  type="button"
                  onClick={previewCard.onEdit}
                  className="min-h-[34px] px-3 rounded-[10px] bg-[var(--surface-elevated)] border border-[var(--border-strong)] text-[var(--text)] text-[12px] font-medium inline-flex items-center gap-1 whitespace-nowrap"
                >
                  <Pencil className="w-3 h-3" aria-hidden="true" />
                  Upraviť
                </button>
              </div>
            </div>
          </div>
        )}

        {generating &&
          (!messageMeta.hasTrailingAssistant ||
            (!messageMeta.lastAssistant?.steps?.length &&
              (!messageMeta.lastAssistant?.text.trim() || streamingPhase === 'code'))) && (
            <ActiveStreamingIndicator phase={streamingPhase} />
          )}
      </div>

      {showJumpToEnd && (
        <button
          type="button"
          onClick={() => scrollToEnd(true)}
          style={{ bottom: `${composerHeight + 12}px` }}
          className="vk-glass absolute left-1/2 -translate-x-1/2 z-10 h-8 px-3.5 rounded-[999px] text-[12px] font-medium text-[var(--text)] shadow-xl flex items-center gap-1.5 hover:bg-white/[0.1] whitespace-nowrap transition-colors"
        >
          <ArrowDown className="w-3.5 h-3.5 text-[var(--accent)]" aria-hidden="true" />
          Skočiť na koniec
        </button>
      )}
    </div>
  );
}

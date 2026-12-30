import { memo, useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { ArrowDown, ClipboardList, Eye, ListChecks, RotateCcw } from 'lucide-react';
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
import { Button, Card } from '../../components/ui';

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
      ? 'animate-rise'
      : waitForFade
        ? 'opacity-0'
        : animateFadeIn
          ? 'animate-fade'
          : '';

    if (message.role === 'system') {
      return (
        <p className="flex items-center gap-2 px-1 text-caption text-muted">
          <ListChecks className="w-4 h-4 shrink-0" aria-hidden="true" />
          Rozhodnutia projektu sa zmenili
        </p>
      );
    }

    if (message.role === 'user') {
      return (
        <div ref={bubbleRef} className={`flex justify-end ${motionClass}`}>
          <div className="max-w-[85%] rounded-lg bg-raised px-4 py-3 text-ui text-ink whitespace-pre-wrap break-words">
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
        className={`px-1 py-1 text-ui text-ink ${motionClass}`}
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
          <div className="mt-3 pt-3 border-t border-line flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center gap-2 text-ui text-muted">
              <ClipboardList className="w-4 h-4 shrink-0" aria-hidden="true" />
              Plán bez zmeny kódu
            </span>
            <Button variant="primary" disabled={!canGenerateFromPlan} onClick={() => onGenerateFromPlan?.(message.text)}>
              Vygenerovať kód
            </Button>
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
    <p className="animate-rise px-1 py-2 text-ui text-muted" role="status">
      <span className="font-medium text-ink animate-breathe">{label}</span>{' '}
      <span className="tabular-nums" aria-hidden="true">
        {elapsedSec} s
      </span>
    </p>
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
        className="flex-1 overflow-y-auto vk-scroll-clean px-4 pt-4 space-y-3 transition-opacity"
        style={{
          paddingBottom: `${bottomInsetPx}px`,
          opacity: isSettled ? 1 : 0,
        }}
      >
        {messages.length === 0 ? (
          <p className="text-ui text-muted leading-relaxed px-1">{emptyText}</p>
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
          <div className="flex flex-wrap items-center gap-2 px-1">
            {lastMessage?.role === 'user' && (
              <span className="text-ui text-muted">Na toto zadanie ešte neprišla odpoveď.</span>
            )}
            <Button icon={<RotateCcw className="w-4 h-4" aria-hidden="true" />} onClick={onRetry}>
              Skúsiť znova
            </Button>
          </div>
        )}

        {!generating && previewCard && (
          <Card className="animate-rise p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0 flex-1 basis-32">
              <div className="text-ui font-semibold truncate">{previewCard.title}</div>
              <div className="text-caption text-muted tabular-nums">
                Verzia {previewCard.version} · {previewCard.time}
              </div>
            </div>
            <div className="flex items-center gap-2">
              <Button variant="ghost" onClick={previewCard.onEdit}>
                Upraviť
              </Button>
              <Button variant="primary" icon={<Eye className="w-4 h-4" aria-hidden="true" />} onClick={previewCard.onTry}>
                Vyskúšať
              </Button>
            </div>
          </Card>
        )}

        {generating &&
          (!messageMeta.hasTrailingAssistant ||
            (!messageMeta.lastAssistant?.steps?.length &&
              (!messageMeta.lastAssistant?.text.trim() || streamingPhase === 'code'))) && (
            <ActiveStreamingIndicator phase={streamingPhase} />
          )}
      </div>

      {showJumpToEnd && (
        <div style={{ bottom: `${composerHeight + 12}px` }} className="absolute inset-x-0 z-10 flex justify-center pointer-events-none">
          <Button
            className="pointer-events-auto shadow-pop"
            icon={<ArrowDown className="w-4 h-4" aria-hidden="true" />}
            onClick={() => scrollToEnd(true)}
          >
            Skočiť na koniec
          </Button>
        </div>
      )}
    </div>
  );
}

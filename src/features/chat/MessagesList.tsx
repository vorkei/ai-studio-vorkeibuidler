import { memo, useEffect, useMemo, useRef, type RefObject } from 'react';
import { ArrowDown } from 'lucide-react';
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
import { StreamingMarkdown } from './StreamFadeText';

interface MessageBubbleProps {
  message: Message;
  animateEnter: boolean;
  waitForFade: boolean;
  animateFadeIn: boolean;
  isStreaming?: boolean;
  onShown?: (id: string) => void;
  bubbleRef?: RefObject<HTMLDivElement | null>;
}

/**
 * Memoized message item so typing in ChatComposer or unrelated store changes
 * never force older messages in the list to re-render.
 */
const MessageBubble = memo(
  function MessageBubble({
    message,
    animateEnter,
    waitForFade,
    animateFadeIn,
    isStreaming = false,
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

    return (
      <div
        ref={bubbleRef}
        className={`rounded-[10px] px-3.5 py-2.5 text-[13px] leading-relaxed ${
          message.role === 'user'
            ? 'bg-[#27272B] text-[#FAFAFA]'
            : 'bg-[#171717] border border-white/[0.07] text-[#D4D4D8]'
        } ${motionClass}`}
      >
        <div className="text-[11px] font-medium text-[#71717A] mb-1">
          {message.role === 'user' ? 'Ty' : 'VORKEI'}
        </div>
        {message.role === 'assistant' ? (
          <StreamingMarkdown
            text={message.text}
            messageId={message.id}
            isStreaming={isStreaming}
          />
        ) : (
          <div className="whitespace-pre-wrap break-words">{message.text}</div>
        )}
      </div>
    );
  },
  (prev, next) =>
    prev.message.id === next.message.id &&
    prev.message.text === next.message.text &&
    prev.message.role === next.message.role &&
    prev.animateEnter === next.animateEnter &&
    prev.waitForFade === next.waitForFade &&
    prev.animateFadeIn === next.animateFadeIn &&
    prev.isStreaming === next.isStreaming &&
    prev.bubbleRef === next.bubbleRef,
);

export interface MessagesListProps {
  messages: Message[];
  isExistingHistory: boolean;
  generating?: boolean;
  emptyText?: string;
}

const JUMP_TO_END_THRESHOLD_PX = 80;

/**
 * Composable MessagesList powered by v0 iOS blankSize smart scrolling
 * (no inverted/column-reverse list, no forced autoscroll during streaming).
 */
export function MessagesList({
  messages,
  isExistingHistory,
  generating = false,
  emptyText = 'Zatiaľ žiadne správy. Odošli úpravu alebo sa vráť na domovskú obrazovku.',
}: MessagesListProps) {
  const { listRef, distanceFromEnd, handleScroll, scrollToEnd } = useMessageList();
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

  // Plugin hook 1: safe initial scroll to end for existing history chats (opacity 0 -> 1).
  const { isSettled } = useInitialScrollToEnd({
    enabled: isExistingHistory && messages.length > 0,
  });

  // Plugin hook 2: first user message entrance + didUserMessageAnimate handoff.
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

  // Plugin hook 3: v0 blankSize measurement + top-anchor on newly sent user message.
  useMessageBlankSize({
    lastUserMessageId: messageMeta.lastUser?.id,
    lastAssistantMessageId: messageMeta.lastAssistant?.id,
    isExistingHistory,
    hasTrailingAssistant: messageMeta.hasTrailingAssistant,
    lastUserRef,
    lastAssistantRef,
  });

  // Plugin hook 4: bottom padding = blankSize + composerHeight + keyboardHeight (+ small cushion).
  const { bottomInsetPx, composerHeight } = useKeyboardAwareMessageList(16);

  // Plugin hook 5: follow composer growth ONLY when distanceFromEnd < 48px.
  useScrollWhenComposerSizeUpdates(48);

  // Persist already-loaded history message IDs into DisableFadeProvider so switching away and back never replays fades.
  useEffect(() => {
    if (isExistingHistory && messages.length > 0) {
      markManySeen(messages.map(m => m.id));
    }
  }, [isExistingHistory, messages, markManySeen]);

  // Also persist message IDs as soon as a live streaming turn completes.
  const prevGeneratingRef = useRef<boolean>(generating);
  useEffect(() => {
    if (prevGeneratingRef.current && !generating && messages.length > 0) {
      markManySeen(messages.map(m => m.id));
    }
    prevGeneratingRef.current = generating;
  }, [generating, messages, markManySeen]);

  const showJumpToEnd = messages.length > 0 && distanceFromEnd > JUMP_TO_END_THRESHOLD_PX;

  const handleJumpToEnd = () => {
    scrollToEnd(true);
  };

  return (
    <div className="relative flex-1 min-h-0 flex flex-col">
      <div
        ref={listRef}
        onScroll={handleScroll}
        className="flex-1 overflow-y-auto px-4 pt-4 space-y-3 transition-opacity duration-150"
        style={{
          paddingBottom: `${bottomInsetPx}px`,
          opacity: isSettled ? 1 : 0,
        }}
      >
        {messages.length === 0 ? (
          <p className="text-[13px] text-[#71717A] leading-relaxed">{emptyText}</p>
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
                onShown={markMessageSeen}
              />
            );
          })
        )}

        {generating && (
          <div className="rounded-[10px] border border-white/[0.06] bg-[#171717]/80 px-3.5 py-2.5 text-[12px] text-[#A1A1AA]">
            Pripravujem návrh…
          </div>
        )}
      </div>

      {showJumpToEnd && (
        <button
          type="button"
          onClick={handleJumpToEnd}
          style={{ bottom: `${composerHeight + 12}px` }}
          className="absolute left-1/2 -translate-x-1/2 z-10 h-8 px-3 rounded-full border border-white/[0.14] bg-[#1F1F22]/90 backdrop-blur-md text-[12px] font-medium text-[#FAFAFA] shadow-lg flex items-center gap-1.5 hover:bg-[#27272B] whitespace-nowrap transition-colors"
        >
          <ArrowDown className="w-3.5 h-3.5 text-[#4ADE80]" aria-hidden="true" />
          Skočiť na koniec
        </button>
      )}
    </div>
  );
}

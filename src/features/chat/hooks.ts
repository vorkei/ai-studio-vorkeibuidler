import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import {
  useComposerHeight,
  useKeyboardState,
  useMessageList,
  useNewMessageAnimation,
} from './ChatProvider';

function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/* ==========================================================================
   1. useFirstMessageAnimation({ disabled })
   Animates the first user message in a brand-new chat (transform + opacity
   only, respecting prefers-reduced-motion) and fires didUserMessageAnimate
   once the entrance settles so the first assistant reply can fade in.
   Strictly skipped when disabled or when the message ID is already seen.
   ========================================================================== */

export interface FirstMessageAnimationOptions {
  disabled: boolean;
  firstUserMessageId?: string;
  firstAssistantMessageId?: string;
  entranceDurationMs?: number;
}

export function useFirstMessageAnimation({
  disabled,
  firstUserMessageId,
  firstAssistantMessageId,
  entranceDurationMs = 360,
}: FirstMessageAnimationOptions) {
  const {
    isMessageSendAnimating,
    setIsMessageSendAnimating,
    didUserMessageAnimate,
    setDidUserMessageAnimate,
    hasSeenMessage,
    markMessageSeen,
  } = useNewMessageAnimation();

  const startedForIdRef = useRef<string | null>(null);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    if (disabled || !firstUserMessageId) {
      if (firstUserMessageId) markMessageSeen(firstUserMessageId);
      if (firstAssistantMessageId) markMessageSeen(firstAssistantMessageId);
      setIsMessageSendAnimating(false);
      setDidUserMessageAnimate(true);
      return;
    }

    if (hasSeenMessage(firstUserMessageId)) {
      setIsMessageSendAnimating(false);
      setDidUserMessageAnimate(true);
      return;
    }

    if (startedForIdRef.current === firstUserMessageId) return;
    startedForIdRef.current = firstUserMessageId;

    if (prefersReducedMotion()) {
      markMessageSeen(firstUserMessageId);
      setIsMessageSendAnimating(false);
      setDidUserMessageAnimate(true);
      return;
    }

    setIsMessageSendAnimating(true);
    setDidUserMessageAnimate(false);

    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      markMessageSeen(firstUserMessageId);
      setIsMessageSendAnimating(false);
      setDidUserMessageAnimate(true);
    }, entranceDurationMs);

    return () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };
  }, [
    disabled,
    firstUserMessageId,
    firstAssistantMessageId,
    entranceDurationMs,
    hasSeenMessage,
    markMessageSeen,
    setIsMessageSendAnimating,
    setDidUserMessageAnimate,
  ]);

  const shouldAnimateFirstUser =
    !disabled &&
    !!firstUserMessageId &&
    isMessageSendAnimating &&
    !hasSeenMessage(firstUserMessageId);

  const shouldWaitForAssistantFade =
    !disabled &&
    !!firstAssistantMessageId &&
    !didUserMessageAnimate &&
    !hasSeenMessage(firstAssistantMessageId);

  const shouldAnimateFirstAssistant =
    !disabled &&
    !!firstAssistantMessageId &&
    didUserMessageAnimate &&
    !hasSeenMessage(firstAssistantMessageId);

  return {
    isMessageSendAnimating,
    didUserMessageAnimate,
    shouldAnimateFirstUser,
    shouldWaitForAssistantFade,
    shouldAnimateFirstAssistant,
    markMessageSeen,
  };
}

/* ==========================================================================
   2. useMessageBlankSize()
   v0 iOS Blank-Size Smart Scroll (no inverted/column-reverse list!):
     blankSize = max(0, containerH - lastUserH - lastAssistantH - composerH - keyboardH - 32)
   - On a newly sent user prompt, computes blankSize immediately and anchors
     the user bubble neatly at the top edge of the reading viewport.
   - As the assistant response streams/grows, ResizeObserver shrinks blankSize
     smoothly toward 0 without shaking the viewport or forcing autoscroll.
   - Existing loaded history stays at blankSize = 0 so initial open lands
     directly on the true bottom with zero artificial gap.
   ========================================================================== */

export interface MessageBlankSizeOptions {
  lastUserMessageId?: string;
  lastAssistantMessageId?: string;
  isExistingHistory: boolean;
  hasTrailingAssistant: boolean;
  lastUserRef: RefObject<HTMLDivElement | null>;
  lastAssistantRef: RefObject<HTMLDivElement | null>;
}

const BLANK_SIZE_GUTTER_PX = 32;
const TOP_ANCHOR_PADDING_PX = 16;

export function useMessageBlankSize({
  lastUserMessageId,
  lastAssistantMessageId,
  isExistingHistory,
  hasTrailingAssistant,
  lastUserRef,
  lastAssistantRef,
}: MessageBlankSizeOptions) {
  const { listRef, blankSize, blankSizeRef, setBlankSize, handleScroll } = useMessageList();
  const { composerHeight, composerHeightRef, subscribeComposerHeight } = useComposerHeight();
  const { keyboardHeight, keyboardHeightRef } = useKeyboardState();

  // Baseline user message ID at mount for an existing history chat so we never
  // create artificial blank space on historical reload.
  const initialUserIdRef = useRef<string | undefined>(isExistingHistory ? lastUserMessageId : undefined);
  const [activeTurnUserId, setActiveTurnUserId] = useState<string | undefined>(() =>
    !isExistingHistory && lastUserMessageId ? lastUserMessageId : undefined,
  );
  const anchoredTurnIdRef = useRef<string | undefined>(undefined);

  // Detect any newly sent user prompt after mount (including inside existing chats).
  useEffect(() => {
    if (!lastUserMessageId) return;
    if (lastUserMessageId !== initialUserIdRef.current && lastUserMessageId !== activeTurnUserId) {
      setActiveTurnUserId(lastUserMessageId);
    }
  }, [lastUserMessageId, activeTurnUserId]);

  const recomputeBlankSize = useCallback(() => {
    if (!activeTurnUserId || activeTurnUserId !== lastUserMessageId) {
      if (blankSizeRef.current !== 0) setBlankSize(0);
      return 0;
    }

    const container = listRef.current;
    const userEl = lastUserRef.current;
    if (!container || !userEl) return blankSizeRef.current;

    const containerH = container.clientHeight;
    const lastUserH = userEl.getBoundingClientRect().height;
    const lastAssistantH =
      hasTrailingAssistant && lastAssistantRef.current
        ? lastAssistantRef.current.getBoundingClientRect().height
        : 0;
    const composerH = composerHeightRef.current;
    const keyboardH = keyboardHeightRef.current;

    const nextBlank = Math.max(
      0,
      Math.round(containerH - lastUserH - lastAssistantH - composerH - keyboardH - BLANK_SIZE_GUTTER_PX),
    );
    setBlankSize(nextBlank);
    return nextBlank;
  }, [
    activeTurnUserId,
    lastUserMessageId,
    hasTrailingAssistant,
    listRef,
    lastUserRef,
    lastAssistantRef,
    composerHeightRef,
    keyboardHeightRef,
    blankSizeRef,
    setBlankSize,
  ]);

  // Measure container, last user bubble, and trailing assistant bubble live.
  useLayoutEffect(() => {
    if (!activeTurnUserId) return;
    recomputeBlankSize();

    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => {
      recomputeBlankSize();
    });
    if (listRef.current) ro.observe(listRef.current);
    if (lastUserRef.current) ro.observe(lastUserRef.current);
    if (hasTrailingAssistant && lastAssistantRef.current) {
      ro.observe(lastAssistantRef.current);
    }
    return () => ro.disconnect();
  }, [
    activeTurnUserId,
    lastUserMessageId,
    lastAssistantMessageId,
    hasTrailingAssistant,
    composerHeight,
    keyboardHeight,
    listRef,
    lastUserRef,
    lastAssistantRef,
    recomputeBlankSize,
  ]);

  // Also react immediately when composer height changes via ResizeObserver.
  useEffect(() => {
    return subscribeComposerHeight(() => {
      if (activeTurnUserId) recomputeBlankSize();
    });
  }, [subscribeComposerHeight, activeTurnUserId, recomputeBlankSize]);

  // When a new user message is sent, compute initial blankSize and immediately
  // position that user bubble at the top edge of the reading viewport.
  useLayoutEffect(() => {
    if (!activeTurnUserId || activeTurnUserId !== lastUserMessageId) return;
    if (anchoredTurnIdRef.current === activeTurnUserId) return;

    const container = listRef.current;
    const userEl = lastUserRef.current;
    if (!container || !userEl) return;

    anchoredTurnIdRef.current = activeTurnUserId;
    recomputeBlankSize();

    const scrollUserToTop = () => {
      const el = listRef.current;
      const target = lastUserRef.current;
      if (!el || !target) return;
      const targetTop = Math.max(0, target.offsetTop - TOP_ANCHOR_PADDING_PX);
      el.scrollTo({ top: targetTop, behavior: 'auto' });
      handleScroll();
    };

    // Wait one frame for updated paddingBottom = blankSize + composerH + keyboardH to commit.
    const raf1 = requestAnimationFrame(() => {
      scrollUserToTop();
      requestAnimationFrame(scrollUserToTop);
    });
    return () => cancelAnimationFrame(raf1);
  }, [activeTurnUserId, lastUserMessageId, listRef, lastUserRef, recomputeBlankSize, handleScroll]);

  return {
    blankSize,
    activeTurnUserId,
    bottomInsetPx: blankSize + composerHeight + keyboardHeight,
    composerHeight,
    keyboardHeight,
  };
}

/* ==========================================================================
   3. useKeyboardAwareMessageList()
   Connects visualViewport keyboard height to the message list bottom space.
   Explicitly handles all 3 mobile PWA keyboard-open states:
     a) At end & blankSize >= keyboardHeight -> 'shrink-blank' (content stays put)
     b) At end & blankSize < keyboardHeight  -> 'follow-keyboard' (smooth scroll above keyboard)
     c) Reading far above                    -> 'preserve-reading' (never shifts scroll)
   ========================================================================== */

export type KeyboardScrollMode = 'idle' | 'shrink-blank' | 'follow-keyboard' | 'preserve-reading';

export function useKeyboardAwareMessageList(extraBottomPadding = 16) {
  const { keyboardHeight, isKeyboardOpen } = useKeyboardState();
  const { blankSize, blankSizeRef, distanceFromEndRef, scrollToEnd } = useMessageList();
  const { composerHeight } = useComposerHeight();
  const prevKeyboardRef = useRef<number>(keyboardHeight);
  const [scrollMode, setScrollMode] = useState<KeyboardScrollMode>('idle');

  useEffect(() => {
    const prev = prevKeyboardRef.current;
    prevKeyboardRef.current = keyboardHeight;
    if (keyboardHeight === prev) return;

    if (keyboardHeight === 0) {
      setScrollMode('idle');
      return;
    }

    if (keyboardHeight > prev) {
      const atBottom = distanceFromEndRef.current < 48;
      if (!atBottom) {
        // State c: reading older messages far above -> leave viewport untouched.
        setScrollMode('preserve-reading');
        return;
      }
      if (blankSizeRef.current >= keyboardHeight) {
        // State a: enough blankSize to absorb keyboard -> content stays in place.
        setScrollMode('shrink-blank');
        return;
      }
      // State b: blankSize smaller than keyboard -> glide smoothly right above keyboard.
      setScrollMode('follow-keyboard');
      const raf1 = requestAnimationFrame(() => {
        requestAnimationFrame(() => scrollToEnd(true));
      });
      return () => cancelAnimationFrame(raf1);
    }
  }, [keyboardHeight, blankSizeRef, distanceFromEndRef, scrollToEnd]);

  const bottomInsetPx = blankSize + composerHeight + keyboardHeight + extraBottomPadding;

  return {
    keyboardHeight,
    isKeyboardOpen,
    composerHeight,
    blankSize,
    bottomInsetPx,
    scrollMode,
  };
}

/* ==========================================================================
   4. useScrollWhenComposerSizeUpdates()
   Subscribes directly to composer height changes (ResizeObserver) and scrolls
   the list ONLY when the composer grows AND distanceFromEnd < 48px.
   Never forces scroll when reading older messages, and never re-renders items.
   ========================================================================== */

export function useScrollWhenComposerSizeUpdates(thresholdPx = 48) {
  const { subscribeComposerHeight } = useComposerHeight();
  const { distanceFromEndRef, scrollToEnd } = useMessageList();

  useEffect(() => {
    let raf1 = 0;
    let raf2 = 0;
    const unsubscribe = subscribeComposerHeight((nextHeight, prevHeight) => {
      if (nextHeight > prevHeight && distanceFromEndRef.current < thresholdPx) {
        if (raf1) cancelAnimationFrame(raf1);
        if (raf2) cancelAnimationFrame(raf2);
        // Double rAF guarantees the updated paddingBottom on MessagesList is committed before scrolling.
        raf1 = requestAnimationFrame(() => {
          raf1 = 0;
          raf2 = requestAnimationFrame(() => {
            raf2 = 0;
            scrollToEnd(false);
          });
        });
      }
    });
    return () => {
      unsubscribe();
      if (raf1) cancelAnimationFrame(raf1);
      if (raf2) cancelAnimationFrame(raf2);
    };
  }, [subscribeComposerHeight, distanceFromEndRef, scrollToEnd, thresholdPx]);
}

/* ==========================================================================
   5. useInitialScrollToEnd()
   Safely settles an existing chat at the bottom using a multi-step sequence:
   immediate scroll + requestAnimationFrame + 16ms settle before revealing
   the list (opacity 0 -> 1) without jitter or mid-history flash.
   ========================================================================== */

export function useInitialScrollToEnd({
  enabled,
  onSettled,
}: {
  enabled: boolean;
  onSettled?: () => void;
}) {
  const { scrollToEnd, handleScroll } = useMessageList();
  const [isSettled, setIsSettled] = useState(!enabled);
  const ranRef = useRef(false);

  useEffect(() => {
    if (!enabled) {
      setIsSettled(true);
      return;
    }
    if (ranRef.current) return;
    ranRef.current = true;

    let settleTimer: number | undefined;
    scrollToEnd(false);
    const rafId = requestAnimationFrame(() => {
      scrollToEnd(false);
      settleTimer = window.setTimeout(() => {
        scrollToEnd(false);
        handleScroll();
        setIsSettled(true);
        onSettled?.();
      }, 16);
    });

    return () => {
      cancelAnimationFrame(rafId);
      if (settleTimer !== undefined) window.clearTimeout(settleTimer);
    };
  }, [enabled, scrollToEnd, handleScroll, onSettled]);

  return { isSettled };
}

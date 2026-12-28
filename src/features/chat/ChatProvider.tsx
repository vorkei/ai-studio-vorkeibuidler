import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from 'react';
import { DisableFadeProvider } from './DisableFadeProvider';
import { useKeyboardViewport } from './useKeyboardViewport';

/* ==========================================================================
   1. ComposerHeightProvider
   Tracks the floating/pinned composer height live via ResizeObserver.
   Uses a ref + listener subscription so high-frequency pixel changes never
   force unrelated message bubbles to re-render.
   ========================================================================== */

type HeightListener = (nextHeight: number, prevHeight: number) => void;

interface ComposerHeightCtx {
  composerRef: RefObject<HTMLElement | null>;
  composerHeight: number;
  composerHeightRef: RefObject<number>;
  setComposerHeight: (height: number) => void;
  subscribeComposerHeight: (listener: HeightListener) => () => void;
}

const ComposerHeightContext = createContext<ComposerHeightCtx | null>(null);

export function ComposerHeightProvider({
  initialHeight = 64,
  children,
}: {
  initialHeight?: number;
  children: ReactNode;
}) {
  const composerRef = useRef<HTMLElement | null>(null);
  const composerHeightRef = useRef<number>(initialHeight);
  const listenersRef = useRef<Set<HeightListener>>(new Set());
  const [composerHeight, setComposerHeightState] = useState<number>(initialHeight);

  const setComposerHeight = useCallback((next: number) => {
    const rounded = Math.max(0, Math.round(next));
    const prev = composerHeightRef.current;
    if (Math.abs(prev - rounded) <= 1) return;
    composerHeightRef.current = rounded;
    // Notify subscribers immediately without waiting for React render cycle.
    listenersRef.current.forEach(listener => listener(rounded, prev));
    setComposerHeightState(rounded);
  }, []);

  const subscribeComposerHeight = useCallback((listener: HeightListener) => {
    listenersRef.current.add(listener);
    return () => {
      listenersRef.current.delete(listener);
    };
  }, []);

  // Automatically observe composerRef with ResizeObserver whenever mounted.
  useEffect(() => {
    const el = composerRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    setComposerHeight(el.getBoundingClientRect().height);
    const ro = new ResizeObserver(entries => {
      const entry = entries[0];
      const next = entry?.borderBoxSize?.[0]?.blockSize ?? entry?.contentRect.height;
      if (typeof next === 'number' && next > 0) {
        setComposerHeight(next);
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [setComposerHeight]);

  const value = useMemo<ComposerHeightCtx>(
    () => ({
      composerRef,
      composerHeight,
      composerHeightRef,
      setComposerHeight,
      subscribeComposerHeight,
    }),
    [composerHeight, setComposerHeight, subscribeComposerHeight],
  );

  return (
    <ComposerHeightContext.Provider value={value}>{children}</ComposerHeightContext.Provider>
  );
}

export function useComposerHeight() {
  const ctx = useContext(ComposerHeightContext);
  if (!ctx) throw new Error('useComposerHeight musí byť použitý vo vnútri ChatProvider.');
  return ctx;
}

/* ==========================================================================
   2. MessageListProvider
   Holds the scroll container ref, distanceFromEnd, blankSize, and scrollToEnd.
   Ref mirrors avoid stale closures inside observers and scroll listeners.
   ========================================================================== */

interface MessageListCtx {
  listRef: RefObject<HTMLDivElement | null>;
  blankSize: number;
  blankSizeRef: RefObject<number>;
  setBlankSize: (size: number) => void;
  distanceFromEnd: number;
  distanceFromEndRef: RefObject<number>;
  isNearBottom: boolean;
  isNearBottomRef: RefObject<boolean>;
  handleScroll: () => void;
  scrollToEnd: (smooth?: boolean) => void;
}

const COMPOSER_FOLLOW_THRESHOLD = 48;
const JUMP_BUTTON_THRESHOLD = 80;
const NEAR_BOTTOM_THRESHOLD = 72;
const MessageListContext = createContext<MessageListCtx | null>(null);

export function MessageListProvider({ children }: { children: ReactNode }) {
  const listRef = useRef<HTMLDivElement | null>(null);
  const blankSizeRef = useRef<number>(0);
  const distanceFromEndRef = useRef<number>(0);
  const isNearBottomRef = useRef<boolean>(true);

  const [blankSize, setBlankSizeState] = useState<number>(0);
  const [distanceFromEnd, setDistanceState] = useState<number>(0);

  const setBlankSize = useCallback((next: number) => {
    const clamped = Math.max(0, Math.round(next));
    blankSizeRef.current = clamped;
    setBlankSizeState(prev => (Math.abs(prev - clamped) > 1 ? clamped : prev));
  }, []);

  const handleScroll = useCallback(() => {
    const el = listRef.current;
    if (!el) return;
    const dist = Math.max(0, Math.round(el.scrollHeight - el.scrollTop - el.clientHeight));
    distanceFromEndRef.current = dist;
    isNearBottomRef.current = dist < COMPOSER_FOLLOW_THRESHOLD;
    // Update React state on threshold crossings (48px, 80px) or meaningful movement.
    setDistanceState(prev => {
      const crossedFollow =
        (prev < COMPOSER_FOLLOW_THRESHOLD) !== (dist < COMPOSER_FOLLOW_THRESHOLD);
      const crossedJump =
        (prev > JUMP_BUTTON_THRESHOLD) !== (dist > JUMP_BUTTON_THRESHOLD);
      if (crossedFollow || crossedJump) return dist;
      return Math.abs(prev - dist) > 16 ? dist : prev;
    });
  }, []);

  const scrollToEnd = useCallback((smooth = false) => {
    const el = listRef.current;
    if (!el) return;
    el.scrollTo({
      top: el.scrollHeight,
      behavior: smooth ? 'smooth' : 'auto',
    });
    if (!smooth) {
      distanceFromEndRef.current = 0;
      isNearBottomRef.current = true;
      setDistanceState(0);
    }
  }, []);

  const value = useMemo<MessageListCtx>(
    () => ({
      listRef,
      blankSize,
      blankSizeRef,
      setBlankSize,
      distanceFromEnd,
      distanceFromEndRef,
      isNearBottom: distanceFromEnd < NEAR_BOTTOM_THRESHOLD,
      isNearBottomRef,
      handleScroll,
      scrollToEnd,
    }),
    [blankSize, setBlankSize, distanceFromEnd, handleScroll, scrollToEnd],
  );

  return <MessageListContext.Provider value={value}>{children}</MessageListContext.Provider>;
}

export function useMessageList() {
  const ctx = useContext(MessageListContext);
  if (!ctx) throw new Error('useMessageList musí byť použitý vo vnútri ChatProvider.');
  return ctx;
}

/* ==========================================================================
   3. NewMessageAnimationProvider
   Tracks first-message send animation, the didUserMessageAnimate handoff
   signal for the first assistant reply, and per-session seenMessageIds Set.
   Automatically reset on unmount when accountScope:projectId key changes.
   ========================================================================== */

interface NewMessageAnimationCtx {
  isMessageSendAnimating: boolean;
  setIsMessageSendAnimating: (active: boolean) => void;
  didUserMessageAnimate: boolean;
  setDidUserMessageAnimate: (done: boolean) => void;
  seenMessageIds: Set<string>;
  hasSeenMessage: (id: string) => boolean;
  markMessageSeen: (id: string) => void;
}

const NewMessageAnimationContext = createContext<NewMessageAnimationCtx | null>(null);

export function NewMessageAnimationProvider({
  initialSeenMessageIds,
  children,
}: {
  initialSeenMessageIds?: string[];
  children: ReactNode;
}) {
  const [isMessageSendAnimating, setIsMessageSendAnimating] = useState(false);
  const [didUserMessageAnimate, setDidUserMessageAnimate] = useState(
    () => (initialSeenMessageIds?.length ?? 0) > 0,
  );
  const seenRef = useRef<Set<string>>(new Set(initialSeenMessageIds ?? []));

  const hasSeenMessage = useCallback((id: string) => seenRef.current.has(id), []);

  const markMessageSeen = useCallback((id: string) => {
    seenRef.current.add(id);
  }, []);

  const value = useMemo<NewMessageAnimationCtx>(
    () => ({
      isMessageSendAnimating,
      setIsMessageSendAnimating,
      didUserMessageAnimate,
      setDidUserMessageAnimate,
      seenMessageIds: seenRef.current,
      hasSeenMessage,
      markMessageSeen,
    }),
    [isMessageSendAnimating, didUserMessageAnimate, hasSeenMessage, markMessageSeen],
  );

  return (
    <NewMessageAnimationContext.Provider value={value}>
      {children}
    </NewMessageAnimationContext.Provider>
  );
}

export function useNewMessageAnimation() {
  const ctx = useContext(NewMessageAnimationContext);
  if (!ctx) {
    throw new Error('useNewMessageAnimation musí byť použitý vo vnútri ChatProvider.');
  }
  return ctx;
}

/* ==========================================================================
   4. KeyboardStateProvider
   Tracks window.visualViewport for mobile PWA virtual keyboards with event
   deduplication (avoids redundant recalculations after background resume).
   ========================================================================== */

interface KeyboardStateCtx {
  keyboardHeight: number;
  keyboardHeightRef: RefObject<number>;
  viewportHeight: number;
  keyboardOffsetTop: number;
  isKeyboardOpen: boolean;
  simulatedKeyboard: number;
  setSimulatedKeyboard: (height: number) => void;
}

const KeyboardStateContext = createContext<KeyboardStateCtx | null>(null);

export function KeyboardStateProvider({ children }: { children: ReactNode }) {
  const viewport = useKeyboardViewport();
  const [simulatedKeyboard, setSimulatedKeyboard] = useState<number>(0);
  const keyboardHeightRef = useRef<number>(0);

  const keyboardHeight = Math.max(viewport.keyboardHeight, simulatedKeyboard);
  keyboardHeightRef.current = keyboardHeight;

  const value = useMemo<KeyboardStateCtx>(
    () => ({
      keyboardHeight,
      keyboardHeightRef,
      viewportHeight: viewport.viewportHeight,
      keyboardOffsetTop: viewport.keyboardOffsetTop,
      isKeyboardOpen: keyboardHeight > 0,
      simulatedKeyboard,
      setSimulatedKeyboard,
    }),
    [keyboardHeight, viewport.viewportHeight, viewport.keyboardOffsetTop, simulatedKeyboard],
  );

  return <KeyboardStateContext.Provider value={value}>{children}</KeyboardStateContext.Provider>;
}

export function useKeyboardState() {
  const ctx = useContext(KeyboardStateContext);
  if (!ctx) throw new Error('useKeyboardState musí byť použitý vo vnútri ChatProvider.');
  return ctx;
}

/* ==========================================================================
   Composite ChatProvider
   Enforces strict per-account & per-project isolation via internal keyed
   remounting (accountScope + ':' + projectId). Switching account or project
   drops all old animation flags and seenMessageIds immediately.
   ========================================================================== */

export interface ChatProviderProps {
  accountScope: string;
  projectId: string;
  initialSeenMessageIds?: string[];
  initialComposerHeight?: number;
  children: ReactNode;
}

export function ChatProvider({
  accountScope,
  projectId,
  initialSeenMessageIds,
  initialComposerHeight,
  children,
}: ChatProviderProps) {
  const isolationKey = `${accountScope}:${projectId}`;

  return (
    <ComposerHeightProvider key={`ch:${isolationKey}`} initialHeight={initialComposerHeight}>
      <MessageListProvider key={`ml:${isolationKey}`}>
        <NewMessageAnimationProvider
          key={`na:${isolationKey}`}
          initialSeenMessageIds={initialSeenMessageIds}
        >
          <DisableFadeProvider
            key={`df:${isolationKey}`}
            accountScope={accountScope}
            projectId={projectId}
            initialSeenIds={initialSeenMessageIds}
          >
            <KeyboardStateProvider key={`kb:${isolationKey}`}>{children}</KeyboardStateProvider>
          </DisableFadeProvider>
        </NewMessageAnimationProvider>
      </MessageListProvider>
    </ComposerHeightProvider>
  );
}

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';

/**
 * In-memory per-account & per-project registry of seen message/block IDs.
 * Survives switching between projects within the same session so revisiting a
 * completed or already-read chat never dims and re-animates content.
 * Strictly keyed by `${accountScope}:${projectId}` so accounts never leak data.
 */
const sessionSeenRegistry = new Map<string, Set<string>>();

function getScopeSet(scopeKey: string): Set<string> {
  let set = sessionSeenRegistry.get(scopeKey);
  if (!set) {
    set = new Set<string>();
    sessionSeenRegistry.set(scopeKey, set);
  }
  return set;
}

interface DisableFadeCtx {
  hasSeen: (key: string) => boolean;
  markSeen: (key: string) => void;
  markManySeen: (keys: readonly string[]) => void;
  shouldAnimate: (key: string, isStreaming: boolean) => boolean;
}

const DisableFadeContext = createContext<DisableFadeCtx | null>(null);

function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = useState<boolean>(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  });

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const onChange = (event: MediaQueryListEvent) => setReduced(event.matches);
    setReduced(mq.matches);
    mq.addEventListener?.('change', onChange);
    return () => mq.removeEventListener?.('change', onChange);
  }, []);

  return reduced;
}

export interface DisableFadeProviderProps {
  accountScope: string;
  projectId: string;
  initialSeenIds?: readonly string[];
  children: ReactNode;
}

export function DisableFadeProvider({
  accountScope,
  projectId,
  initialSeenIds,
  children,
}: DisableFadeProviderProps) {
  const scopeKey = `${accountScope}:${projectId}`;
  const reducedMotion = usePrefersReducedMotion();

  const seenSetRef = useRef<Set<string>>(getScopeSet(scopeKey));
  // Sync ref and seed initial seen IDs synchronously when accountScope:projectId changes.
  if (seenSetRef.current !== getScopeSet(scopeKey)) {
    seenSetRef.current = getScopeSet(scopeKey);
  }
  if (initialSeenIds && initialSeenIds.length > 0) {
    const set = seenSetRef.current;
    for (const id of initialSeenIds) {
      set.add(id);
    }
  }

  const hasSeen = useCallback((key: string) => seenSetRef.current.has(key), []);

  const markSeen = useCallback((key: string) => {
    seenSetRef.current.add(key);
  }, []);

  const markManySeen = useCallback((keys: readonly string[]) => {
    const set = seenSetRef.current;
    for (const key of keys) set.add(key);
  }, []);

  const shouldAnimate = useCallback(
    (key: string, isStreaming: boolean) => {
      if (reducedMotion || !isStreaming) return false;
      return !seenSetRef.current.has(key);
    },
    [reducedMotion],
  );

  const value = useMemo<DisableFadeCtx>(
    () => ({
      hasSeen,
      markSeen,
      markManySeen,
      shouldAnimate,
    }),
    [hasSeen, markSeen, markManySeen, shouldAnimate],
  );

  return <DisableFadeContext.Provider value={value}>{children}</DisableFadeContext.Provider>;
}

export function useDisableFade(): DisableFadeCtx {
  const ctx = useContext(DisableFadeContext);
  if (!ctx) {
    return {
      hasSeen: () => false,
      markSeen: () => {},
      markManySeen: () => {},
      shouldAnimate: (_key, isStreaming) => isStreaming,
    };
  }
  return ctx;
}

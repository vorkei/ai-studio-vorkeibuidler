import { useCallback, useEffect, useRef, useState } from 'react';
import { useStore } from '../../stores/useAppStore';
import { checkPreview, type PreviewCheckResult } from './previewCheck';

/** The check of the layout: the one the person starts and what the automatic one found. */
export function useLayoutCheck(isolationKey: string, html: string | null) {
  const checkup = useStore(s => s.checkup);
  const liveId = useStore(s => s.liveId);
  const viewing = useStore(s => s.viewing);
  const [checkingLayout, setCheckingLayout] = useState(false);
  const [checkResult, setCheckResult] = useState<PreviewCheckResult | null>(null);
  const checkAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    checkAbortRef.current?.abort();
    checkAbortRef.current = null;
    setCheckingLayout(false);
    setCheckResult(null);
  }, [isolationKey]);

  useEffect(() => {
    setCheckResult(null);
  }, [html]);

  // After the effect above, so the faults of the version that has just opened stay on the screen.
  useEffect(() => {
    if (checkup && checkup.snapshotId === liveId && !viewing) {
      setCheckResult({ status: 'issues', issues: checkup.issues });
    }
  }, [checkup, liveId, viewing, html]);

  useEffect(() => {
    return () => {
      checkAbortRef.current?.abort();
    };
  }, []);

  const runLayoutCheck = useCallback(async () => {
    if (!html) return;
    checkAbortRef.current?.abort();
    const controller = new AbortController();
    checkAbortRef.current = controller;
    setCheckingLayout(true);
    setCheckResult(null);
    try {
      const result = await checkPreview(html, { signal: controller.signal });
      if (!controller.signal.aborted) {
        setCheckResult(result);
      }
    } finally {
      if (checkAbortRef.current === controller) {
        checkAbortRef.current = null;
        setCheckingLayout(false);
      }
    }
  }, [html]);

  const cancelLayoutCheck = useCallback(() => {
    checkAbortRef.current?.abort();
    checkAbortRef.current = null;
    setCheckingLayout(false);
  }, []);

  return { checkingLayout, checkResult, setCheckResult, runLayoutCheck, cancelLayoutCheck };
}

export type LayoutCheck = ReturnType<typeof useLayoutCheck>;

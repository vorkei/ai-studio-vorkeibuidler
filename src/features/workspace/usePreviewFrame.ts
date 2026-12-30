import { useEffect, useMemo, useRef, useState } from 'react';
import {
  INSPECTOR_SET_MODE_TYPE,
  formatInspectorPrompt,
  injectInspectorBridge,
  parseInspectorMessage,
} from './inspectorBridge';
import { keepFormsInPreview } from './previewDocument';
import { injectPreviewStorage, parsePreviewStorage, rememberPreviewStorage } from './previewStorage';
import {
  RUNTIME_CRASH_MESSAGE_TYPE,
  formatRuntimeRepairPrompt,
  injectRuntimeBoundary,
  parseRuntimeCrashMessage,
  type RuntimeCrashPayload,
} from './runtimeBoundary';

function createBridgeToken(): string {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID();
    }
  } catch {
    /* fallback below */
  }
  return `vk-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

/** The document of the preview and the messages between it and the workspace. */
export function usePreviewFrame({
  isolationKey,
  html,
  editMode,
  setEditMode,
  queuePrefill,
  showDiff,
  tab,
  mobilePane,
}: {
  isolationKey: string;
  html: string | null;
  editMode: boolean;
  setEditMode: (on: boolean) => void;
  queuePrefill: (text: string) => void;
  /** These three put the frame on the screen or take it away. */
  showDiff: boolean;
  tab: string;
  mobilePane: string;
}) {
  // A fresh token for every account and project, so an old preview can never talk to a new one.
  const { bridgeToken } = useMemo(
    () => ({ isolationKey, bridgeToken: createBridgeToken() }),
    [isolationKey],
  );
  const [runtimeError, setRuntimeError] = useState<RuntimeCrashPayload | null>(null);
  const iframeRef = useRef<HTMLIFrameElement>(null);

  useEffect(() => {
    setRuntimeError(null);
  }, [isolationKey, html]);

  useEffect(() => {
    const win = iframeRef.current?.contentWindow;
    if (!win) return;
    try {
      win.postMessage(
        {
          vorkeiToken: bridgeToken,
          type: INSPECTOR_SET_MODE_TYPE,
          enabled: editMode,
        },
        '*',
      );
    } catch {
      /* iframe may not be ready yet */
    }
  }, [editMode, bridgeToken, html, showDiff, tab, mobilePane]);

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      const source = iframeRef.current?.contentWindow ?? null;
      const stored = parsePreviewStorage(event, source, bridgeToken);
      if (stored) {
        rememberPreviewStorage(isolationKey, stored);
        return;
      }
      const crash = parseRuntimeCrashMessage(event, source, bridgeToken);
      if (crash) {
        setRuntimeError(crash);
        if (crash.type === RUNTIME_CRASH_MESSAGE_TYPE) {
          queuePrefill(formatRuntimeRepairPrompt(crash));
        }
        return;
      }
      const inspected = parseInspectorMessage(event, source, bridgeToken);
      if (!inspected) return;
      if (inspected.kind === 'exit') {
        setEditMode(false);
        return;
      }
      queuePrefill(formatInspectorPrompt(inspected));
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [bridgeToken, isolationKey, queuePrefill, setEditMode]);

  const previewDoc = useMemo(() => {
    if (!html) return '';
    const watched = injectInspectorBridge(injectRuntimeBoundary(html, bridgeToken), bridgeToken, editMode);
    return injectPreviewStorage(keepFormsInPreview(watched), isolationKey, bridgeToken);
    // `showDiff` and `tab` remove the frame, so the next one has to start with the newest data.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [html, bridgeToken, isolationKey, showDiff, tab]);

  return { iframeRef, previewDoc, runtimeError, setRuntimeError };
}

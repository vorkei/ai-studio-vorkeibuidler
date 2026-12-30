import {
  MAX_ACTIVITY_STEPS_PER_MESSAGE,
  MAX_CURRENT_HTML_BYTES,
  type ActivityStep,
  type GenerationMode,
} from '../../shared/contracts';
import { healthOf, improveVersion, REPAIRS_BY_MODE, type AppHealth } from '../features/workspace/autoRepair';
import { describeLostParts } from '../features/workspace/lostParts';
import { checkPreview, repairPrompt, type PreviewIssue } from '../features/workspace/previewCheck';
import { errorKind } from '../../shared/errorKind';
import { fetchWithIdToken } from '../services/auth';
import { readGenerateStream } from '../services/generateStream';
import type { Snapshot, useStore } from './useAppStore';

type Store = Pick<typeof useStore, 'getState' | 'setState'>;

export interface CheckupHooks {
  /** False once the person moved on: another project, version, account, or their own change of the code. */
  isCurrent: () => boolean;
  /** The paid part. While it runs, the person sees that AI works and can stop it. */
  setBusy: (controller: AbortController | null) => void;
  signal: AbortController;
}

const countProblems = (count: number) =>
  count === 1 ? '1 problém' : count < 5 ? `${count} problémy` : `${count} problémov`;

/** A tab in the background does not draw, so the check would fail there through no fault of the app. */
function whenVisible(signal: AbortSignal): Promise<void> {
  if (!document.hidden || signal.aborted) return Promise.resolve();
  return new Promise(resolve => {
    const go = () => {
      if (document.hidden && !signal.aborted) return;
      document.removeEventListener('visibilitychange', go);
      signal.removeEventListener('abort', go);
      resolve();
    };
    document.addEventListener('visibilitychange', go);
    signal.addEventListener('abort', go);
  });
}

async function checkHealth(html: string, signal: AbortSignal): Promise<AppHealth> {
  await whenVisible(signal);
  let hidden = false;
  const notice = () => (hidden ||= document.hidden);
  document.addEventListener('visibilitychange', notice);
  try {
    const health = healthOf(await checkPreview(html, { signal }));
    return hidden ? { issues: [], score: 0, known: false } : health;
  } finally {
    document.removeEventListener('visibilitychange', notice);
  }
}

/** Asks AI to repair the listed faults. The server counts it like any other request. */
async function requestRepair(
  store: Store,
  html: string,
  issues: PreviewIssue[],
  mode: GenerationMode,
  signal: AbortSignal,
): Promise<string | null> {
  if (html.length > MAX_CURRENT_HTML_BYTES) return null;
  const { projectId, projectTitle } = store.getState();
  const response = await fetchWithIdToken('/api/generate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      projectId,
      projectTitle,
      prompt: repairPrompt(issues),
      mode,
      intent: 'code',
      autoRepair: true,
      currentHtml: html,
    }),
    signal,
  });
  if (!response.ok || !response.body) return null;
  let page: string | null = null;
  for await (const event of readGenerateStream(response.body)) {
    if (event.type === 'html') page = event.html;
    else if (event.type === 'error') return null;
    // A repair that throws a part of the app away is no repair.
    else if (event.type === 'done') return event.lost && describeLostParts(event.lost) ? null : page;
  }
  return null;
}

/** Runs after every new version from AI, without holding anything up. */
export async function checkNewVersion(
  store: Store,
  snapshot: Snapshot,
  messageId: string,
  mode: GenerationMode,
  { isCurrent, setBusy, signal: controller }: CheckupHooks,
): Promise<void> {
  const { signal } = controller;
  const setStep = (id: string, title: string, status: ActivityStep['status'], detail?: string) => {
    const at = Date.now();
    store.setState(state => ({
      messages: state.messages.map(message => {
        if (message.id !== messageId) return message;
        const steps = message.steps ?? [];
        const old = steps.find(step => step.id === id);
        const step: ActivityStep = {
          id,
          kind: 'status',
          title,
          status,
          startedAt: old?.startedAt ?? at,
          ...(detail ? { detail } : {}),
          ...(status === 'running' ? {} : { endedAt: at }),
        };
        if (old) return { ...message, steps: steps.map(item => (item.id === id ? step : item)) };
        return steps.length < MAX_ACTIVITY_STEPS_PER_MESSAGE ? { ...message, steps: [...steps, step] } : message;
      }),
    }));
  };

  let repairing = 0;
  setStep('checkup', 'Kontrola appky', 'running');
  try {
    const { html, health, attempts } = await improveVersion(snapshot.html, REPAIRS_BY_MODE[mode], {
      check: async page => {
        const found = await checkHealth(page, signal);
        if (!isCurrent()) throw new DOMException('Už netreba.', 'AbortError');
        return found;
      },
      repair: (page, issues, attempt) =>
        requestRepair(store, page, issues, attempt > 1 ? 'deep' : 'balanced', signal),
      onRepair: (attempt, { issues }) => {
        repairing = attempt;
        setStep('checkup', 'Kontrola appky', 'done', `Našla ${countProblems(issues.length)}.`);
        setStep(`repair_${attempt}`, 'Automatická oprava', 'running');
        setBusy(controller);
      },
    });
    if (!isCurrent()) return;

    let current = snapshot;
    if (html !== snapshot.html) {
      current = store.getState().createSnapshot(snapshot.kind, 'Automatická oprava', html);
      store.getState().showVersion(current);
      const { id } = current;
      store.setState(({ lostParts }) =>
        lostParts?.snapshotId === snapshot.id ? { lostParts: { ...lostParts, snapshotId: id } } : {},
      );
    }
    if (attempts === 0) {
      const detail = !health.known
        ? 'Kontrola sa nedala dokončiť.'
        : health.score === 0
          ? 'Bez chyby na telefóne, tablete aj počítači.'
          : `Našla ${countProblems(health.issues.length)}.`;
      setStep('checkup', 'Kontrola appky', 'done', detail);
    } else {
      const left = health.score === 0 ? 'Chyby sú opravené.' : `Ostáva ${countProblems(health.issues.length)}.`;
      setStep(
        `repair_${attempts}`,
        'Automatická oprava',
        'done',
        current === snapshot ? 'Oprava nepomohla, ostáva pôvodná verzia.' : `Nová verzia v${current.v}. ${left}`,
      );
    }
    store.setState({
      checkup: health.score > 0 ? { snapshotId: current.id, issues: health.issues } : null,
    });
    if (current !== snapshot) void store.getState().persistNow();
  } catch (err) {
    if (!signal.aborted && !(err instanceof DOMException && err.name === 'AbortError')) {
      console.warn('Automatická kontrola sa nedokončila:', errorKind(err));
    }
    const [id, title] = repairing > 0 ? [`repair_${repairing}`, 'Automatická oprava'] : ['checkup', 'Kontrola appky'];
    setStep(id, title, 'done', 'Zastavená, verzia ostáva bez zmeny.');
  } finally {
    setBusy(null);
  }
}

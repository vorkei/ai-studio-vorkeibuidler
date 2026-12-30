import type { SubmitIntent } from '../../../shared/contracts';

export const SUBMIT_INTENT_STORAGE_KEY = 'vorkei_submit_intent';

export const SUBMIT_INTENT_LABELS: Record<SubmitIntent, string> = {
  plan: 'Plánovať',
  code: 'Generovať kód',
  auto: 'Automaticky',
};

export function readSavedSubmitIntent(): SubmitIntent {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return 'code';
    const raw = window.localStorage.getItem(SUBMIT_INTENT_STORAGE_KEY);
    if (raw === 'plan' || raw === 'code' || raw === 'auto') return raw;
  } catch {
    /* ignore storage access errors */
  }
  return 'code';
}

export function writeSavedSubmitIntent(intent: SubmitIntent): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    window.localStorage.setItem(SUBMIT_INTENT_STORAGE_KEY, intent);
  } catch {
    /* ignore storage access errors */
  }
}

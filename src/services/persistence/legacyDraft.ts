/** Old versions kept the idea under a key shared by all accounts. */
const LEGACY_PROMPT_DRAFT_KEY = 'vorkei_prompt_draft';

export function clearLegacySessionDraft(): boolean {
  try {
    if (typeof window === 'undefined' || !window.sessionStorage) return false;
    const existed = window.sessionStorage.getItem(LEGACY_PROMPT_DRAFT_KEY) !== null;
    window.sessionStorage.removeItem(LEGACY_PROMPT_DRAFT_KEY);
    return existed;
  } catch {
    return false;
  }
}

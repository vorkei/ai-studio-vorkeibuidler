import { findRecovery, type Recovery } from '../../services/persistence/recovery';
import type { Message, Snapshot } from './types';

export function isPureHomePromptDraft(rec: Recovery | null): rec is Recovery {
  return (
    !!rec &&
    !!rec.promptDraft.trim() &&
    !rec.changes?.snapshots?.length &&
    !rec.changes?.messages?.length &&
    rec.projectTitle === 'Nový projekt'
  );
}

export function isRedundantRecovery(
  recovery: Recovery | null,
  promptDraft: string,
  projectTitle: string,
): boolean {
  return (
    !!recovery &&
    recovery.promptDraft === promptDraft &&
    !recovery.changes?.snapshots?.length &&
    !recovery.changes?.messages?.length &&
    recovery.projectTitle === projectTitle
  );
}

export interface RecoveryOverwriteInfo {
  wouldOverwrite: boolean;
  hasPromptConflict: boolean;
  hasProjectConflict: boolean;
  currentPromptPreview: string;
  currentProjectTitle: string;
  currentSnapshotsCount: number;
}

export function getRecoveryOverwriteInfo(state: {
  recovery: Recovery | null;
  promptDraft: string;
  projectTitle: string;
  snapshots: Snapshot[];
  messages: Message[];
  projectId: string;
}): RecoveryOverwriteInfo {
  const rec = state.recovery;
  if (!rec) {
    return {
      wouldOverwrite: false,
      hasPromptConflict: false,
      hasProjectConflict: false,
      currentPromptPreview: '',
      currentProjectTitle: state.projectTitle,
      currentSnapshotsCount: state.snapshots.length,
    };
  }
  const currentPrompt = state.promptDraft.trim();
  const hasPromptConflict = currentPrompt.length > 0 && currentPrompt !== rec.promptDraft.trim();
  const hasProjectWork = state.snapshots.length > 0 || state.messages.length > 0 || state.projectTitle !== 'Nový projekt';
  const hasProjectConflict = hasProjectWork && rec.projectId !== state.projectId;
  return {
    wouldOverwrite: hasPromptConflict || hasProjectConflict,
    hasPromptConflict,
    hasProjectConflict,
    currentPromptPreview:
      currentPrompt.length > 100 ? currentPrompt.slice(0, 100) + '…' : currentPrompt,
    currentProjectTitle: state.projectTitle,
    currentSnapshotsCount: state.snapshots.length,
  };
}

/** Offers the recovery journal only when it holds something the restored project does not. */
export function unsavedRecovery(
  projectId: string,
  snapshots: Array<{ id: string }>,
  messages: Array<{ id: string }>,
): Recovery | null {
  const recovery = findRecovery(projectId);
  if (!recovery || recovery.projectId !== projectId) return null;
  const known = new Set([...snapshots, ...messages].map(item => item.id));
  const extra = [...(recovery.changes?.snapshots ?? []), ...(recovery.changes?.messages ?? [])].some(
    item => !known.has(item.id),
  );
  return extra || recovery.promptDraft.trim() ? recovery : null;
}

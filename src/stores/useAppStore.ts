import { create } from 'zustand';
import { persistenceScope } from '../services/persistence/db';
import { saveCloudHomeDraft } from '../services/persistence/cloudStore';
import { finishDeletions, syncOtherPendingProjects } from './app/backgroundSync';
import { createGenerationSlice } from './app/generationSlice';
import { createInterfaceSlice } from './app/interfaceSlice';
import { createProjectSlice } from './app/projectSlice';
import { createRecoverySlice } from './app/recoverySlice';
import { createRestoreSlice } from './app/restoreSlice';
import { createSaveSlice } from './app/saveSlice';
import { cancelCloudDraftTimer } from './app/session';
import type { AppState } from './app/types';
import { createVersionsSlice } from './app/versionsSlice';

export type { Message, Snapshot, ToastItem } from './app/types';
export { finishDeletions } from './app/backgroundSync';
export { withLoadedBody } from './app/content';
export { BUILD_PLAN_PROMPT } from './app/generationSlice';
export { getRecoveryOverwriteInfo, isRedundantRecovery } from './app/recoveryRules';
export { hasPendingCloudSync } from './app/session';

export const useStore = create<AppState>((...api) => ({
  ...createInterfaceSlice(...api),
  ...createProjectSlice(...api),
  ...createGenerationSlice(...api),
  ...createVersionsSlice(...api),
  ...createRestoreSlice(...api),
  ...createSaveSlice(...api),
  ...createRecoverySlice(...api),
}));

/** Sends to the cloud everything that can still be sent, for example before signing out. */
export async function sendRemainingWork(): Promise<void> {
  const { kind, userId, epoch } = persistenceScope();
  if (kind !== 'account' || !userId) return;
  useStore.getState().saveOpenEditor?.();
  const { projectId, projectTitle, promptDraft, snapshots, messages, saveStatus, persistNow } = useStore.getState();
  if (snapshots.length > 0 || messages.length > 0) {
    if (saveStatus !== 'server') await persistNow();
  } else if (promptDraft.trim()) {
    cancelCloudDraftTimer();
    await saveCloudHomeDraft(userId, { projectId, projectTitle, promptDraft }).catch(() => {});
  }
  await finishDeletions();
  if (persistenceScope().epoch === epoch) await syncOtherPendingProjects(useStore, userId, epoch, projectId);
}

if (typeof import.meta.env !== 'undefined' && import.meta.env.VITE_E2E === '1') {
  Object.assign(window, { __store: useStore });
}

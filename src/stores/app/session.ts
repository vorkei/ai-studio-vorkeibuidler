import type { FirestoreCursor } from '../../services/persistence/cloudStore';
import type { AppKind } from '../../lib/templates';
import type { SubmitIntent } from '../../../shared/contracts';
import type { ComposerAttachment } from '../../features/chat/attachments';

/** What the store needs between its actions but no screen shows. Lives as long as the page. */
export const session = {
  activeGenerationAbort: null as AbortController | null,
  activeCheckup: null as AbortController | null,
  /** Parts of the last question that are not in the conversation; needed to send it again. */
  lastRequest: null as {
    messageId: string;
    kind?: AppKind;
    intent: SubmitIntent;
    attachments: ComposerAttachment[];
    approvedPlan?: string;
  } | null,
  cloudDraftTimer: null as number | null,
  cloudMessagesCursor: null as FirestoreCursor | null,
  cloudSnapshotsCursor: null as FirestoreCursor | null,
  clearHomeDraftOnNextSave: false,
  checkpointFailureWarned: false,
  lastCloudProblem: '',
  copyInProgress: false,
};

export const pendingWrites = new Map<string, Promise<boolean>>();
/** Local part of the latest save; the next save waits for this, never for the network. */
export const localWrites = new Map<string, Promise<void>>();
export const cloudSyncPendingProjects = new Set<string>();
/** Projects deleted on another device; their copy here is not sent to the cloud. */
export const deletedElsewhereProjects = new Set<string>();

export function hasPendingCloudSync(projectId?: string): boolean {
  if (projectId) return cloudSyncPendingProjects.has(projectId);
  return cloudSyncPendingProjects.size > 0;
}

export function resetCloudCursors(): void {
  session.cloudMessagesCursor = null;
  session.cloudSnapshotsCursor = null;
  session.clearHomeDraftOnNextSave = false;
  session.checkpointFailureWarned = false;
  cloudSyncPendingProjects.clear();
}

export function cancelCloudDraftTimer(): void {
  if (session.cloudDraftTimer !== null) {
    window.clearTimeout(session.cloudDraftTimer);
    session.cloudDraftTimer = null;
  }
}

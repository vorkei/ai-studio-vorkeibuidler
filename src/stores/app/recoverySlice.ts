import { attachCachedActivity } from '../../services/persistence/activityCache';
import {
  checkpoint,
  discardOwnJournal,
  forget,
  isRecoveryOwnedByCurrentScope,
} from '../../services/persistence/recovery';
import { persistenceScope } from '../../services/persistence/db';
import { nextRevision, persistProjectState } from '../../services/persistence/projectStore';
import { saveCloudHomeDraft } from '../../services/persistence/cloudStore';
import { versionFiles } from '../../services/persistence/versionBody';
import { uid } from '../../lib/utils';
import { buildVfs, finishedMessages } from './content';
import { getRecoveryOverwriteInfo } from './recoveryRules';
import { cancelCloudDraftTimer } from './session';
import type { RecoverySlice, Slice } from './types';

export const createRecoverySlice: Slice<RecoverySlice> = (set, get) => ({
  recovery: null,
  autoRestoredDraft: null,

  dismissRecovery: () => {
    const s = get();
    const draft = s.recovery;
    if (draft) forget(draft.key);

    const sameDraftInInput =
      !!draft &&
      s.promptDraft === draft.promptDraft &&
      !s.snapshots.length &&
      !s.messages.length;

    if (sameDraftInInput) {
      cancelCloudDraftTimer();
      discardOwnJournal(s.projectId);
      const scope = persistenceScope();
      if (scope.kind === 'account' && scope.userId) {
        void saveCloudHomeDraft(scope.userId, {
          projectId: s.projectId,
          projectTitle: s.projectTitle,
          promptDraft: '',
        }).catch(() => {});
      }
      set({
        recovery: null,
        autoRestoredDraft: null,
        promptDraft: '',
        lastDraftSavedAt: null,
        saveStatus: 'local',
      });
      get().toast('Koncept bol zahodený', 'ok');
      return;
    }

    if (draft && !s.snapshots.length && !s.messages.length) {
      discardOwnJournal(draft.projectId);
    }
    set({ recovery: null });
    get().toast('Koncept bol zahodený', 'ok');
  },

  dismissAutoRestoredBanner: () => {
    set({ autoRestoredDraft: null });
  },

  recoverDraft: options => {
    const current = get();
    const draft = current.recovery;
    if (!draft) return { ok: false, reason: 'none' };

    // Defense-in-depth: refuse any record not strictly belonging to the active account scope.
    if (!isRecoveryOwnedByCurrentScope(draft)) {
      set({ recovery: null });
      get().toast('Návrh obnovy nepatrí aktuálnemu účtu a bol zablokovaný.', 'err');
      return { ok: false, reason: 'foreign_scope' };
    }

    const overwrite = getRecoveryOverwriteInfo(current);
    if (overwrite.wouldOverwrite && !options?.force) {
      return { ok: false, reason: 'would_overwrite' };
    }

    if (options?.preserveCurrentAsCopy && current.snapshots.length > 0) {
      const backupId = 'prj_' + uid();
      const backupTime = Date.now();
      const backupIds = new Map(current.snapshots.map(snap => [snap.id, uid()]));
      const backupSnaps = current.snapshots.map(snap => ({
        ...snap,
        id: backupIds.get(snap.id)!,
        projectId: backupId,
        parentId: snap.parentId ? (backupIds.get(snap.parentId) ?? null) : snap.parentId,
        pinned: !!snap.pinned,
      }));
      const liveBackup = current.snapshots.find(item => item.id === current.liveId);
      const backupFiles = liveBackup ? (current.vfs[liveBackup.id] ?? versionFiles(liveBackup)) : [];
      void persistProjectState({
        expectedVersion: null,
        project: {
          id: backupId,
          title: `${current.projectTitle} (záloha)`,
          createdAt: backupTime,
          updatedAt: backupTime,
          liveSnapshotId: current.liveId ? (backupIds.get(current.liveId) ?? null) : null,
          publishedUrl: null,
          isPublic: false,
          conversation: finishedMessages(current.messages).map(m => ({ role: m.role, content: m.text, seq: m.seq })),
        },
        snapshots: backupSnaps,
        files: backupFiles.map(f => ({
          projectId: backupId,
          path: f.name,
          content: f.content,
          updatedAt: backupTime,
          revision: nextRevision(),
        })),
      });
    }

    if (draft.changes) {
      if (draft.projectId !== get().projectId) get().newProject();
      set({
        projectId: draft.projectId,
        projectTitle: draft.projectTitle,
        snapshots: draft.changes.snapshots ?? [],
        messages: attachCachedActivity(draft.projectId, draft.changes.messages ?? []),
        liveId: draft.changes.liveId ?? null,
        liveHtml: draft.changes.liveHtml ?? null,
        isPublic: draft.changes.isPublic ?? get().isPublic,
        // The person chose this version, so its save must not stop at a conflict with the stored one.
        localVersion: null,
        vfs: buildVfs(draft.changes.snapshots ?? []),
        saveStatus: 'dirty',
        viewing: null,
      });
      if (draft.changes.liveId) {
        get().setMode('work');
      } else if (!(draft.changes.snapshots?.length) && !(draft.changes.messages?.length)) {
        get().setMode('home');
      }
    }

    if (draft.partial && draft.first && draft.projectId !== get().projectId) {
      get().newProject();
      set({ projectId: draft.projectId });
    }
    if (draft.partial && draft.projectId === get().projectId) {
      set({ projectTitle: draft.projectTitle, saveStatus: 'dirty' });
    }

    set({
      promptDraft: draft.promptDraft,
      lastDraftSavedAt: draft.savedAt ?? Date.now(),
      recovery: null,
      autoRestoredDraft: null,
    });
    if (checkpoint(get(), !!draft.changes || !!draft.partial)) {
      forget(draft.key, get().projectId);
    }
    if (draft.changes || draft.partial) {
      void get().persistNow();
    }
    get().toast('Rozpracovaná verzia bola obnovená', 'ok');
    return { ok: true };
  },
});

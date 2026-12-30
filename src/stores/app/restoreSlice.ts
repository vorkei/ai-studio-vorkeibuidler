import { errorKind } from '../../../shared/errorKind';
import { attachCachedActivity } from '../../services/persistence/activityCache';
import { checkpoint, findRecovery, forget } from '../../services/persistence/recovery';
import { persistenceScope } from '../../services/persistence/db';
import {
  listPendingLocalProjects,
  loadAccountProjects,
  markCloudSynced,
  readLocalWorkspace,
  restoreWorkspace,
} from '../../services/persistence/projectStore';
import {
  loadCloudHomeDraft,
  loadCloudProjectBundle,
  loadCloudSnapshotBody,
  loadCompleteCloudProject,
  loadOlderCloudMessages,
  loadOlderCloudSnapshots,
  toCloudMeta,
} from '../../services/persistence/cloudStore';
import { mergeWorkspaces } from '../../services/persistence/reconcile';
import { sortMessages } from '../../services/persistence/messageOrder';
import { uid } from '../../lib/utils';
import { finishDeletions, syncOtherPendingProjects } from './backgroundSync';
import { buildVfs } from './content';
import { isPureHomePromptDraft, unsavedRecovery } from './recoveryRules';
import { session, resetCloudCursors } from './session';
import type { Message, Snapshot, RestoreSlice, Slice } from './types';

export const createRestoreSlice: Slice<RestoreSlice> = (set, get, store) => ({
  hasMoreMessages: false,
  hasMoreSnapshots: false,
  loadingOlderMessages: false,
  loadingOlderSnapshots: false,

  restoreFromDb: async (requestedId, startup = false) => {
    const scope = persistenceScope();
    const epoch = scope.epoch;
    const projectId = get().projectId;

    // 1) Try Firebase Firestore cloud persistence first when signed into an account.
    if (scope.kind === 'account' && scope.userId) {
      const uidForRead = scope.userId;
      try {
        let targetProjectId = requestedId ?? null;
        let cloudDraft = null;

        // Work this device has not synced yet must win over an older cloud copy.
        const pendingLocal = await listPendingLocalProjects();
        void finishDeletions();
        if (!targetProjectId) {
          // Only read 1 latest project metadata doc on startup instead of 30.
          const [cloudPage, fetchedDraft] = await Promise.all([
            loadAccountProjects(uidForRead, { pageSize: 1 }),
            loadCloudHomeDraft(uidForRead),
          ]);
          if (persistenceScope().epoch !== epoch || get().projectId !== projectId) return;
          cloudDraft = fetchedDraft;
          const latestCloud = cloudPage.projects[0] ?? null;
          const latestPending = pendingLocal[0] ?? null;
          targetProjectId =
            latestPending && (!latestCloud || latestPending.updatedAt >= latestCloud.updatedAt)
              ? latestPending.id
              : (latestCloud?.id ?? null);
        }

        if (pendingLocal.length > 0) {
          void syncOtherPendingProjects(store, uidForRead, epoch, targetProjectId);
        }

        if (targetProjectId && pendingLocal.some(p => p.id === targetProjectId)) {
          const [local, cloud] = await Promise.all([
            readLocalWorkspace(targetProjectId),
            loadCompleteCloudProject(uidForRead, targetProjectId),
          ]);
          if (persistenceScope().epoch !== epoch || get().projectId !== projectId) return;
          if (local) {
            const merged = cloud.project
              ? mergeWorkspaces(local, { ...cloud, project: cloud.project })
              : null;
            const snaps: Snapshot[] = (merged?.snapshots ?? local.snapshots).map(s => ({ ...s }));
            const meta = merged?.meta ?? local.project;
            const live = snaps.find(s => s.id === meta.liveSnapshotId) ?? snaps[snaps.length - 1];
            if (live && !live.html) {
              Object.assign(live, await loadCloudSnapshotBody(uidForRead, targetProjectId, live.id));
              if (persistenceScope().epoch !== epoch || get().projectId !== projectId) return;
            }
            const vfs = buildVfs(snaps);
            if (live && live.id === local.project.liveSnapshotId && local.files.length) {
              vfs[live.id] = local.files.map(f => ({ name: f.path, content: f.content, modified: false }));
            }
            resetCloudCursors();
            const needsPush = !merged || merged.needsPush;
            set({
              localVersion: Math.max(cloud.project?.updatedAt ?? 0, local.project.updatedAt),
              lastSavedAt: local.project.updatedAt,
              lastDraftSavedAt: null,
              saveStatus: needsPush ? 'dirty' : 'server',
              recovery: unsavedRecovery(targetProjectId, snaps, merged?.messages ?? []),
              autoRestoredDraft: null,
              hasMoreMessages: false,
              hasMoreSnapshots: false,
              loadingOlderMessages: false,
              loadingOlderSnapshots: false,
              loadingSnapshotBodyId: null,
              promptDraft: requestedId === projectId ? get().promptDraft : '',
              messages: attachCachedActivity(
                targetProjectId,
                merged?.messages ??
                  (local.project.conversation ?? []).map(turn => ({
                    id: turn.id || uid(),
                    role: turn.role,
                    text: turn.content,
                    done: true,
                    ...(turn.seq !== undefined ? { seq: turn.seq } : {}),
                    ...(turn.intent ? { intent: turn.intent } : {}),
                  })),
              ),
              workspaceEpoch: epoch,
              snapshots: snaps,
              liveId: live?.id ?? null,
              liveHtml: live?.html ?? null,
              viewing: null,
              projectTitle: meta.title,
              isPublic: meta.isPublic,
              vfs,
              projectId: targetProjectId,
            });
            get().setMode(live || get().messages.length > 0 ? 'work' : 'home');
            if (merged?.remoteChanged) {
              get().toast('Spojil som zmeny z dvoch zariadení. Všetky verzie sú v histórii.', 'ok');
            }
            if (needsPush) {
              void get().persistNow();
            } else {
              await markCloudSynced(targetProjectId, toCloudMeta(meta.title, meta.isPublic, meta.liveSnapshotId), null);
            }
            return;
          }
        }

        if (targetProjectId) {
          const [bundle, stored] = await Promise.all([
            loadCloudProjectBundle(uidForRead, targetProjectId),
            readLocalWorkspace(targetProjectId),
          ]);
          if (persistenceScope().epoch !== epoch || get().projectId !== projectId) return;

          if (bundle.project) {
            session.cloudMessagesCursor = bundle.messagesCursor;
            session.cloudSnapshotsCursor = bundle.snapshotsCursor;
            const reload = requestedId === projectId && bundle.project.id === projectId;
            const promptDraft = reload ? get().promptDraft : '';
            const recovery = requestedId && !startup ? null : (findRecovery(bundle.project.id) ?? findRecovery());
            const snaps: Snapshot[] = bundle.snapshots.map(s => ({ ...s }));
            const live =
              snaps.find(s => s.id === bundle.project?.liveSnapshotId) ?? snaps[snaps.length - 1];
            const restoredVfs = buildVfs(snaps);
            const restoredMessages: Message[] = attachCachedActivity(
              bundle.project.id,
              bundle.messages.map(m => ({
                id: m.id,
                role: m.role,
                text: m.text,
                done: m.done,
                seq: m.seq,
              })),
            );
            const autoRestorePureHomeDraft =
              !reload &&
              !live &&
              snaps.length === 0 &&
              restoredMessages.length === 0 &&
              bundle.project.title === 'Nový projekt' &&
              isPureHomePromptDraft(recovery);

            set({
              // A local copy may be newer than the server time; taking the later one avoids a false conflict.
              localVersion: Math.max(bundle.project.updatedAt, stored?.project.updatedAt ?? 0),
              lastSavedAt: bundle.project.updatedAt,
              lastDraftSavedAt: autoRestorePureHomeDraft
                ? recovery.savedAt
                : cloudDraft?.savedAt ?? null,
              saveStatus: 'server',
              recovery: autoRestorePureHomeDraft ? null : recovery,
              autoRestoredDraft: autoRestorePureHomeDraft
                ? {
                    scopeName: 'Firebase Cloud',
                    savedAt: recovery.savedAt ?? Date.now(),
                    length: recovery.promptDraft.trim().length,
                  }
                : null,
              hasMoreMessages: bundle.hasMoreMessages,
              hasMoreSnapshots: bundle.hasMoreSnapshots,
              loadingOlderMessages: false,
              loadingOlderSnapshots: false,
              loadingSnapshotBodyId: null,
              promptDraft: autoRestorePureHomeDraft ? recovery.promptDraft : promptDraft,
              messages: restoredMessages,
              workspaceEpoch: epoch,
              snapshots: snaps,
              liveId: live?.id ?? null,
              liveHtml: live?.html ?? null,
              viewing: null,
              projectTitle: bundle.project.title,
              isPublic: autoRestorePureHomeDraft
                ? (recovery.changes?.isPublic ?? bundle.project.isPublic)
                : bundle.project.isPublic,
              vfs: restoredVfs,
              projectId: autoRestorePureHomeDraft ? recovery.projectId : bundle.project.id,
            });
            if (autoRestorePureHomeDraft) {
              forget(recovery.key, recovery.projectId);
              checkpoint(get(), true, false);
            }
            if (reload) checkpoint(get());
            get().setMode(live || get().messages.length > 0 ? 'work' : 'home');
            return;
          }
        } else if (cloudDraft && cloudDraft.promptDraft.trim()) {
          resetCloudCursors();
          set({
            projectId: cloudDraft.projectId,
            projectTitle: cloudDraft.projectTitle || 'Nový projekt',
            promptDraft: cloudDraft.promptDraft,
            lastDraftSavedAt: cloudDraft.savedAt,
            saveStatus: 'server',
            recovery: null,
            hasMoreMessages: false,
            hasMoreSnapshots: false,
            autoRestoredDraft: {
              scopeName: 'Firebase Cloud',
              savedAt: cloudDraft.savedAt,
              length: cloudDraft.promptDraft.trim().length,
            },
          });
          checkpoint(get(), false, false);
          get().setMode('home');
          return;
        }
      } catch (err) {
        console.warn('Cloud obnova zlyhala, prepínam na lokálny záložný režim:', errorKind(err));
      }
    }

    // 2) Local recovery / IndexedDB fallback (also serves offline mode & non-account scopes).
    try {
      const restored = await restoreWorkspace(requestedId);
      if (persistenceScope().epoch !== epoch || get().projectId !== projectId) return;

      if (!restored.project) {
        const rec = requestedId ? null : findRecovery();
        if (isPureHomePromptDraft(rec)) {
          const savedAt = rec.savedAt ?? Date.now();
          set({
            projectId: rec.projectId,
            promptDraft: rec.promptDraft,
            isPublic: rec.changes?.isPublic ?? get().isPublic,
            lastDraftSavedAt: savedAt,
            saveStatus: 'local',
            recovery: null,
            autoRestoredDraft: {
              scopeName: persistenceScope().databaseName ?? 'lokálne',
              savedAt,
              length: rec.promptDraft.trim().length,
            },
          });
          forget(rec.key, rec.projectId);
          checkpoint(get(), true, false);
          return;
        }
        set({
          recovery: rec,
          autoRestoredDraft: null,
          lastSavedAt: null,
          saveStatus: rec ? 'dirty' : 'local',
        });
        return;
      }

      const reload = requestedId === projectId && restored.project.id === projectId;
      const promptDraft = reload ? get().promptDraft : '';
      const recovery = requestedId && !startup ? null : (findRecovery(restored.project.id) ?? findRecovery());
      const snaps: Snapshot[] = restored.snapshots.map(s => ({ ...s }));
      const live = snaps.find(s => s.id === restored.project?.liveSnapshotId) ?? snaps[snaps.length - 1];
      const restoredVfs = buildVfs(snaps);
      if (live && restored.files.length) {
        restoredVfs[live.id] = restored.files.map(file => ({
          name: file.path,
          content: file.content,
          modified: false,
        }));
      }

      const restoredMessages: Message[] = attachCachedActivity(
        restored.project.id,
        (restored.project.conversation ?? []).map(turn => ({
          id: turn.id || uid(),
          role: turn.role,
          text: turn.content,
          done: true,
          ...(turn.seq !== undefined ? { seq: turn.seq } : {}),
          ...(turn.intent ? { intent: turn.intent } : {}),
        })),
      );

      const autoRestorePureHomeDraft =
        !reload &&
        !live &&
        snaps.length === 0 &&
        restoredMessages.length === 0 &&
        restored.project.title === 'Nový projekt' &&
        isPureHomePromptDraft(recovery);

      set({
        localVersion: restored.project.updatedAt,
        lastSavedAt: restored.project.updatedAt,
        lastDraftSavedAt: autoRestorePureHomeDraft ? recovery.savedAt : null,
        saveStatus: 'local',
        recovery: autoRestorePureHomeDraft ? null : recovery,
        autoRestoredDraft: autoRestorePureHomeDraft
          ? {
              scopeName: persistenceScope().databaseName ?? 'lokálne',
              savedAt: recovery.savedAt ?? Date.now(),
              length: recovery.promptDraft.trim().length,
            }
          : null,
        promptDraft: autoRestorePureHomeDraft ? recovery.promptDraft : promptDraft,
        messages: restoredMessages,
        workspaceEpoch: epoch,
        snapshots: snaps,
        liveId: live?.id ?? null,
        liveHtml: live?.html ?? null,
        viewing: null,
        projectTitle: restored.project.title,
        isPublic: autoRestorePureHomeDraft
          ? (recovery.changes?.isPublic ?? restored.project.isPublic)
          : restored.project.isPublic,
        vfs: restoredVfs,
        projectId: autoRestorePureHomeDraft ? recovery.projectId : restored.project.id,
      });

      if (autoRestorePureHomeDraft) {
        forget(recovery.key, recovery.projectId);
        checkpoint(get(), true, false);
      }
      if (reload) checkpoint(get());
      get().setMode(live || restoredMessages.length > 0 ? 'work' : 'home');
    } catch {
      if (persistenceScope().epoch === epoch && get().projectId === projectId) {
        const rec = requestedId ? null : findRecovery();
        if (isPureHomePromptDraft(rec)) {
          const savedAt = rec.savedAt ?? Date.now();
          set({
            projectId: rec.projectId,
            promptDraft: rec.promptDraft,
            isPublic: rec.changes?.isPublic ?? get().isPublic,
            lastDraftSavedAt: savedAt,
            recovery: null,
            autoRestoredDraft: {
              scopeName: persistenceScope().databaseName ?? 'lokálne',
              savedAt,
              length: rec.promptDraft.trim().length,
            },
          });
          forget(rec.key, rec.projectId);
          checkpoint(get(), true, false);
        } else {
          set({ recovery: rec, saveStatus: 'error' });
        }
      }
    }
  },

  loadOlderMessages: async () => {
    const scope = persistenceScope();
    const { hasMoreMessages, loadingOlderMessages, projectId } = get();
    if (scope.kind !== 'account' || !scope.userId || !hasMoreMessages || loadingOlderMessages || !session.cloudMessagesCursor) {
      return;
    }
    const epoch = scope.epoch;
    set({ loadingOlderMessages: true });
    try {
      const page = await loadOlderCloudMessages(scope.userId, projectId, session.cloudMessagesCursor);
      if (persistenceScope().epoch !== epoch || get().projectId !== projectId) return;
      session.cloudMessagesCursor = page.lastDoc;
      const hydratedOlder = attachCachedActivity(
        projectId,
        page.messages.map(m => ({
          id: m.id,
          role: m.role,
          text: m.text,
          done: m.done,
          seq: m.seq,
        })),
      );
      set(state => {
        const existingIds = new Set(state.messages.map(m => m.id));
        const older = hydratedOlder.filter(m => !existingIds.has(m.id));
        return {
          messages: sortMessages([...older, ...state.messages]),
          hasMoreMessages: page.hasMore,
          loadingOlderMessages: false,
        };
      });
    } catch (err) {
      console.warn('Načítanie starších správ zlyhalo:', errorKind(err));
      set({ loadingOlderMessages: false });
      get().toast('Staršie správy sa nepodarilo načítať.', 'warn');
    }
  },

  loadOlderSnapshots: async () => {
    const scope = persistenceScope();
    const { hasMoreSnapshots, loadingOlderSnapshots, projectId } = get();
    if (scope.kind !== 'account' || !scope.userId || !hasMoreSnapshots || loadingOlderSnapshots || !session.cloudSnapshotsCursor) {
      return;
    }
    const epoch = scope.epoch;
    set({ loadingOlderSnapshots: true });
    try {
      const page = await loadOlderCloudSnapshots(scope.userId, projectId, session.cloudSnapshotsCursor);
      if (persistenceScope().epoch !== epoch || get().projectId !== projectId) return;
      session.cloudSnapshotsCursor = page.lastDoc;
      set(state => {
        const existingIds = new Set(state.snapshots.map(s => s.id));
        const older = page.snapshots.filter(s => !existingIds.has(s.id));
        return {
          snapshots: [...older, ...state.snapshots],
          hasMoreSnapshots: page.hasMore,
          loadingOlderSnapshots: false,
        };
      });
    } catch (err) {
      console.warn('Načítanie starších verzií zlyhalo:', errorKind(err));
      set({ loadingOlderSnapshots: false });
      get().toast('Staršie verzie sa nepodarilo načítať.', 'warn');
    }
  },
});

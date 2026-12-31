import { errorKind } from '../../../shared/errorKind';
import { checkpoint } from '../../services/persistence/recovery';
import { persistenceScope } from '../../services/persistence/db';
import { markCloudSynced, nextRevision, persistProjectState } from '../../services/persistence/projectStore';
import { toCloudMeta } from '../../services/persistence/cloudStore';
import { versionFiles } from '../../services/persistence/versionBody';
import { rememberDeletedElsewhere } from './backgroundSync';
import { CloudDeferredError, saveToCloud } from './cloudSave';
import { finishedMessages } from './content';
import {
  session,
  pendingWrites,
  localWrites,
  cloudSyncPendingProjects,
  deletedElsewhereProjects,
} from './session';
import type { SaveSlice, Slice } from './types';

export const createSaveSlice: Slice<SaveSlice> = (set, get, store) => ({
  localVersion: null,
  lastSavedAt: null,
  lastDraftSavedAt: null,
  saveStatus: 'local',

  persistNow: async () => {
    const st = get();
    if (st.snapshots.length === 0 && st.messages.length === 0) {
      // Pure Home drafts live solely in the per-account recovery journal.
      const ok = checkpoint(st, st.saveStatus !== 'local' && st.saveStatus !== 'server', true);
      set({
        saveStatus: ok ? 'local' : 'error',
        lastDraftSavedAt: ok && st.promptDraft.trim() ? Date.now() : st.lastDraftSavedAt,
      });
      return ok;
    }

    const active = () => get().projectId === st.projectId && persistenceScope().epoch === st.workspaceEpoch;
    if (!active()) return false;

    const previousLocal = localWrites.get(st.projectId);
    let localDone = () => {};
    const localWrite = new Promise<void>(resolve => {
      localDone = resolve;
    });
    localWrites.set(st.projectId, localWrite);
    set({ saveStatus: 'saving' });
    const initialCheckpointOk = checkpoint(st, true);
    if (!initialCheckpointOk && !session.checkpointFailureWarned) {
      session.checkpointFailureWarned = true;
      get().toast(
        'Lokálne úložisko prehliadača je plné — bod obnovy sa nepodarilo uložiť.',
        'warn',
      );
    }

    const write = async (): Promise<boolean> => {
      if (previousLocal) await previousLocal;
      if (!active()) return false;

      // Always read fresh state after waiting so concurrent edits never get overwritten by a stale closure.
      const current = get();
      const expectedVersion = current.localVersion;
      const live = current.snapshots.find(item => item.id === current.liveId);
      const files = live ? (current.vfs[live.id] ?? versionFiles(live)) : [];
      const savedAt = Math.max(Date.now(), (expectedVersion ?? 0) + 1);

      const err = await persistProjectState({
        expectedVersion,
        project: {
          id: current.projectId,
          title: current.projectTitle,
          createdAt: savedAt,
          updatedAt: savedAt,
          liveSnapshotId: current.liveId,
          publishedUrl: null,
          isPublic: current.isPublic,
          conversation: finishedMessages(current.messages).map(m => ({
            id: m.id,
            role: m.role,
            content: m.text,
            ...(m.seq !== undefined ? { seq: m.seq } : {}),
            ...(m.intent ? { intent: m.intent } : {}),
          })),
        },
        snapshots: current.snapshots.map(s => ({ ...s, projectId: current.projectId, pinned: !!s.pinned })),
        files: files.map(f => ({
          projectId: current.projectId,
          path: f.name,
          content: f.content,
          updatedAt: savedAt,
          revision: nextRevision(),
        })),
      });

      if (!active()) return false;
      // Asked again after every wait: a newer save may start while this one is on its way to the cloud.
      const latest = () => pendingWrites.get(st.projectId) === task;

      // A full browser storage must not stop the cloud save of a signed-in account.
      const currentScope = persistenceScope();
      const cloudUserId = currentScope.kind === 'account' ? currentScope.userId : undefined;
      if (err && (err.kind !== 'quota' || !cloudUserId)) {
        if (latest()) {
          set({ saveStatus: err.kind === 'conflict' ? 'conflict' : 'error' });
          get().toast(err.message, err.kind === 'conflict' ? 'warn' : 'err');
        }
        return false;
      }

      if (!err) set({ localVersion: savedAt, lastSavedAt: savedAt });
      localDone();

      // Sync project, messages & snapshots to Firebase Firestore when signed in.
      if (cloudUserId && !deletedElsewhereProjects.has(current.projectId)) {
        const cloudMeta = toCloudMeta(current.projectTitle, current.isPublic, current.liveId);
        const shouldClearDraft = session.clearHomeDraftOnNextSave;
        try {
          const cloudResult = await saveToCloud(cloudUserId, {
            projectId: current.projectId,
            title: current.projectTitle,
            isPublic: current.isPublic,
            liveSnapshotId: current.liveId,
            clearHomeDraft: shouldClearDraft,
            messages: finishedMessages(current.messages).map(m => ({
              id: m.id,
              role: m.role,
              text: m.text,
              done: true,
              seq: m.seq,
            })),
            snapshots: current.snapshots.map(s => ({ ...s, projectId: current.projectId, pinned: !!s.pinned })),
          }, () => {
            if (persistenceScope().epoch !== st.workspaceEpoch) return;
            void markCloudSynced(current.projectId, cloudMeta, err ? null : savedAt);
            // A running generation saves on its own when it ends.
            if (!active() || get().generating) return;
            // Settles the status, or uploads whatever was added while the slow save was running.
            void get().persistNow();
          });
          if (cloudResult.ok && persistenceScope().epoch === st.workspaceEpoch) {
            await markCloudSynced(current.projectId, cloudMeta, err ? null : savedAt);
          }
          if (!active()) return false;
          if (cloudResult.ok) {
            if (shouldClearDraft) {
              session.clearHomeDraftOnNextSave = false;
            }
            cloudSyncPendingProjects.delete(current.projectId);
            if (latest() && get().saveStatus === 'saving') {
              set({ saveStatus: 'server', lastSavedAt: savedAt });
              const ok = checkpoint(get());
              if (!ok && !session.checkpointFailureWarned) {
                session.checkpointFailureWarned = true;
                get().toast('Lokálne úložisko prehliadača je plné — bod obnovy sa neuložil.', 'warn');
              }
            }
            return true;
          }
          if (cloudResult.deleted) {
            await rememberDeletedElsewhere(store, current.projectId, current.projectTitle);
          } else {
            cloudSyncPendingProjects.add(current.projectId);
          }
          if (latest()) {
            set({ saveStatus: err ? 'error' : 'local' });
            // The same problem comes back with every save; saying it once is enough.
            if (!cloudResult.deleted && cloudResult.message !== session.lastCloudProblem) {
              session.lastCloudProblem = cloudResult.message;
              get().toast(cloudResult.message, 'warn');
            }
          }
          return !err;
        } catch (cloudErr) {
          cloudSyncPendingProjects.add(current.projectId);
          console.warn('Cloud uloženie zlyhalo, kópia zostáva uložená lokálne:', errorKind(cloudErr));
          if (active() && latest()) {
            set({ saveStatus: err ? 'error' : 'local' });
            get().toast(
              err
                ? 'Projekt sa neuložil: prehliadač je plný a cloud neodpovedá. Stránku nezatváraj.'
                : cloudErr instanceof CloudDeferredError
                  ? 'Uložené v zariadení. Do cloudu to pošlem po obnovení spojenia.'
                  : 'Uložené lokálne — cloudová synchronizácia momentálne zlyhala.',
              err ? 'err' : 'warn',
            );
          }
          return !err;
        }
      }

      if (!err && latest() && get().saveStatus === 'saving') {
        set({ saveStatus: 'local' });
        const ok = checkpoint(get());
        if (!ok && !session.checkpointFailureWarned) {
          session.checkpointFailureWarned = true;
          get().toast('Lokálne úložisko prehliadača je plné — bod obnovy sa neuložil.', 'warn');
        }
      } else if (!err) {
        const ok = checkpoint(get(), true);
        if (!ok && !session.checkpointFailureWarned) {
          session.checkpointFailureWarned = true;
          get().toast('Lokálne úložisko prehliadača je plné — bod obnovy sa neuložil.', 'warn');
        }
      }
      return !err;
    };

    const task = write();
    pendingWrites.set(st.projectId, task);
    try {
      return await task;
    } finally {
      localDone();
      if (localWrites.get(st.projectId) === localWrite) localWrites.delete(st.projectId);
      if (pendingWrites.get(st.projectId) === task) pendingWrites.delete(st.projectId);
    }
  },
});

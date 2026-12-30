import { errorKind } from '../../../shared/errorKind';
import { checkpoint, discardOwnJournal } from '../../services/persistence/recovery';
import { persistenceScope } from '../../services/persistence/db';
import {
  listDeletedHere,
  markDeletedHere,
  removeLocalProject,
} from '../../services/persistence/projectStore';
import { saveCloudHomeDraft } from '../../services/persistence/cloudStore';
import { settleWithin } from '../../services/persistence/reconcile';
import { decisionsMessage } from '../../features/chat/projectContext';
import { nextSeq } from '../../services/persistence/messageOrder';
import { uid } from '../../lib/utils';
import { finishDeletions } from './backgroundSync';
import { CLOUD_SAVE_TIMEOUT_MS } from './cloudSave';
import { copyCurrentProject } from './copyProject';
import { session, resetCloudCursors, cancelCloudDraftTimer } from './session';
import type { Message, ProjectSlice, Slice } from './types';

export const createProjectSlice: Slice<ProjectSlice> = (set, get) => ({
  isPublic: false,
  projectId: 'prj_' + uid(),
  projectTitle: 'Nový projekt',
  promptDraft: '',
  workspaceEpoch: persistenceScope().epoch,
  messages: [],
  saveOpenEditor: null,

  togglePublic: () => {
    set(state => ({ isPublic: !state.isPublic }));
    const s = get();
    checkpoint(s, s.saveStatus !== 'local' && s.saveStatus !== 'server', true);
  },

  setTitle: title => {
    set({ projectTitle: title, saveStatus: 'dirty' });
    const saved = checkpoint(get(), true, true);
    if (saved) set({ lastDraftSavedAt: Date.now() });
  },

  setPromptDraft: promptDraft => {
    set({
      promptDraft,
      ...(promptDraft.trim() ? {} : { autoRestoredDraft: null }),
    });
    const s = get();
    const ok = checkpoint(s, s.saveStatus !== 'local' && s.saveStatus !== 'server', true);
    if (ok) {
      set({ lastDraftSavedAt: promptDraft.trim() ? Date.now() : null });
    }
    const scope = persistenceScope();
    if (scope.kind === 'account' && scope.userId && s.snapshots.length === 0 && s.messages.length === 0) {
      const uidForWrite = scope.userId;
      const epochForWrite = scope.epoch;
      const draftProjectId = s.projectId;
      const draftProjectTitle = s.projectTitle;
      cancelCloudDraftTimer();
      const delayMs = promptDraft.trim() ? 1500 : 400;
      session.cloudDraftTimer = window.setTimeout(() => {
        session.cloudDraftTimer = null;
        const currentScope = persistenceScope();
        if (currentScope.epoch !== epochForWrite || currentScope.userId !== uidForWrite) return;
        void saveCloudHomeDraft(uidForWrite, {
          projectId: draftProjectId,
          projectTitle: draftProjectTitle,
          promptDraft,
        }).catch(err => {
          console.warn('Synchronizácia Home konceptu do cloudu zlyhala:', errorKind(err));
        });
      }, delayMs);
    }
  },

  setSaveOpenEditor: saveOpenEditor => set({ saveOpenEditor }),

  newProject: () => {
    cancelCloudDraftTimer();
    resetCloudCursors();
    session.activeCheckup?.abort();
    if (session.activeGenerationAbort) {
      session.activeGenerationAbort.abort();
      session.activeGenerationAbort = null;
    }
    set({
      checkup: null,
      lostParts: null,
      localVersion: null,
      lastSavedAt: null,
      lastDraftSavedAt: null,
      saveStatus: 'local',
      recovery: null,
      autoRestoredDraft: null,
      hasMoreMessages: false,
      hasMoreSnapshots: false,
      loadingOlderMessages: false,
      loadingOlderSnapshots: false,
      loadingSnapshotBodyId: null,
      workspaceEpoch: persistenceScope().epoch,
      messages: [],
      snapshots: [],
      vfs: {},
      liveHtml: null,
      liveId: null,
      viewing: null,
      projectTitle: 'Nový projekt',
      projectId: 'prj_' + uid(),
      promptDraft: '',
      generating: false,
      streamingPhase: 'idle',
      titleEditing: false,
      saveOpenEditor: null,
      tab: 'preview',
      edTab: 'preview',
    });
  },

  addMsg: (role, text, extra) => {
    const msg: Message = { id: uid(), role, text, done: true, seq: nextSeq(get().messages), ...extra };
    set(state => ({ messages: [...state.messages, msg] }));
    return msg;
  },

  saveDecisions: list => {
    get().addMsg('system', decisionsMessage(list));
    void get().persistNow();
  },

  deleteProject: async id => {
    const { kind, userId } = persistenceScope();
    if (kind !== 'account' || !userId) {
      await removeLocalProject(id);
    } else if (!(await markDeletedHere(id))) {
      get().toast('Projekt sa nepodarilo vymazať, prehliadač nedovolil zápis. Skús to znova.', 'err');
      return false;
    }
    if (get().projectId === id) {
      get().newProject();
      get().goHome();
    }
    // A cloud that does not answer must not hold the window; the mark finishes the job later.
    await settleWithin(finishDeletions(), CLOUD_SAVE_TIMEOUT_MS);
    const waiting = (await listDeletedHere()).includes(id);
    get().toast(
      waiting ? 'Projekt je vymazaný. Z cloudu zmizne po obnovení spojenia.' : 'Projekt bol vymazaný',
      waiting ? 'warn' : 'ok',
    );
    return true;
  },

  saveLocalCopy: async () => {
    const source = get().projectId;
    const ok = await copyCurrentProject(get, set, ' (kópia)');
    if (ok) {
      discardOwnJournal(source);
      get().toast('Kópia projektu bola uložená', 'ok');
    }
    return ok;
  },

  duplicateProject: async () => {
    const s = get();
    if (s.snapshots.length === 0 && !s.liveHtml) {
      get().toast('Najprv vytvor projekt, ktorý chceš duplikovať.', 'warn');
      return false;
    }
    const ok = await copyCurrentProject(get, set, ' (duplikát)');
    if (ok) get().toast('Projekt bol duplikovaný', 'ok');
    return ok;
  },
});

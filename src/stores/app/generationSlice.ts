import { errorKind } from '../../../shared/errorKind';
import {
  applyThoughtDeltaToSteps,
  finalizeRunningSteps,
  saveProjectActivityMap,
} from '../../services/persistence/activityCache';
import { discardOwnJournal } from '../../services/persistence/recovery';
import { persistenceScope } from '../../services/persistence/db';
import { describeLostParts } from '../../features/workspace/lostParts';
import { checkNewVersion } from '../versionCheckup';
import { readGenerateStream } from '../../services/generateStream';
import { fetchWithIdToken } from '../../services/auth';
import { detectKind, KIND_INFO } from '../../lib/templates';
import {
  ApiErrorResponseSchema,
  MAX_ACTIVITY_STEPS_PER_MESSAGE,
  MAX_CURRENT_HTML_BYTES,
  MAX_MESSAGE_CONTENT_LENGTH,
  MAX_PROMPT_LENGTH,
  type ActivityStep,
  type AttachmentContract,
  type GenerationMode,
  type SubmitIntent,
} from '../../../shared/contracts';
import { fileToBase64 } from '../../features/chat/attachments';
import { addWishes, conversationFor, decisionsOf } from '../../features/chat/projectContext';
import { formatCount } from '../../lib/utils';
import { finishedMessages } from './content';
import { session, localWrites, cancelCloudDraftTimer } from './session';
import { SUBMIT_INTENT_LABELS, readSavedSubmitIntent, writeSavedSubmitIntent } from './submitIntent';
import type { Snapshot, GenerationSlice, Store, Slice } from './types';

const GENERATION_MODE_LABELS: Record<GenerationMode, string> = {
  fast: 'Rýchly návrh',
  balanced: 'Vyvážený',
  deep: 'Detailný návrh',
};

/** The question shown when the person approves a plan; the plan itself travels separately. */
export const BUILD_PLAN_PROMPT = 'Vytvor aplikáciu podľa schváleného plánu.';

function promptTooLong(prompt: string): string | null {
  const { length } = prompt.trim();
  return length > MAX_PROMPT_LENGTH
    ? `Zadanie má ${formatCount(length)} znakov, najviac môže mať ${formatCount(MAX_PROMPT_LENGTH)}. Skráť ho alebo ho prilož ako súbor.`
    : null;
}

export const createGenerationSlice: Slice<GenerationSlice> = (set, get, store) => ({
  model: GENERATION_MODE_LABELS.balanced,
  generating: false,
  streamingPhase: 'idle',
  generationMode: 'balanced',
  submitIntent: readSavedSubmitIntent(),
  checkup: null,

  setModel: model => set({ model }),

  setGenerationMode: mode => set({ generationMode: mode, model: GENERATION_MODE_LABELS[mode] }),

  setSubmitIntent: intent => {
    writeSavedSubmitIntent(intent);
    set({ submitIntent: intent });
  },

  cancelGeneration: () => {
    if (session.activeGenerationAbort) {
      session.activeGenerationAbort.abort();
    }
  },

  retryGeneration: () => {
    const { messages, generating } = get();
    const question = messages.findLast(m => m.role === 'user');
    if (!question || generating) return;
    const known = session.lastRequest?.messageId === question.id ? session.lastRequest : null;
    if (!known && question.text.includes('[Príloha ')) {
      get().toast('Prílohy sa po obnovení stránky nezachovali. Pošli zadanie s nimi ešte raz.', 'warn');
      return;
    }
    const previous = messages.slice(0, messages.indexOf(question)).findLast(m => m.role !== 'system');
    get().generate(question.text, known?.kind, known?.attachments, known?.intent, {
      retry: true,
      approvedPlan:
        known?.approvedPlan ??
        (question.text === BUILD_PLAN_PROMPT && previous?.role === 'assistant' ? previous.text : undefined),
    });
  },

  generateInNewProject: async (prompt, kind, attachments = []) => {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      get().toast('Bez pripojenia je generovanie vypnuté.', 'warn');
      return;
    }
    const { generating, messages, snapshots, projectId, saveOpenEditor, submitIntent } = get();
    if (generating || !prompt.trim()) return;
    const tooLong = promptTooLong(prompt);
    if (tooLong) {
      get().toast(tooLong, 'warn');
      return;
    }
    if (messages.length > 0 || snapshots.length > 0) {
      if (saveOpenEditor && !saveOpenEditor()) return;
      if (get().saveStatus !== 'server' && get().saveStatus !== 'local') void get().persistNow();
      // The local part is enough; the cloud part finishes on its own.
      await localWrites.get(projectId);
      if (get().projectId !== projectId) return;
      if (get().saveStatus === 'error' || get().saveStatus === 'conflict') return;
      get().newProject();
    }
    // A template has no plan to approve, the person expects the app itself.
    get().generate(prompt, kind, attachments, kind && submitIntent === 'plan' ? 'code' : undefined);
  },

  generate: (prompt, kindOverride, attachments = [], intentOverride, options = {}) => {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      get().toast('Bez pripojenia je generovanie vypnuté.', 'warn');
      return false;
    }
    const text = prompt.trim();
    if (!text || get().generating) return false;
    // Nothing is shortened behind the person's back: what does not fit is not sent.
    const tooLong =
      promptTooLong(text) ??
      ((options.approvedPlan?.length ?? 0) > MAX_MESSAGE_CONTENT_LENGTH
        ? 'Plán je príliš dlhý. Požiadaj AI o stručnejší.'
        : null);
    if (tooLong) {
      get().toast(tooLong, 'warn');
      return false;
    }
    // Text typed in the editor becomes a version first, and AI continues from that version.
    const saveOpenEditor = get().saveOpenEditor;
    if (saveOpenEditor && !saveOpenEditor()) return false;
    if ((get().liveHtml?.length ?? 0) > MAX_CURRENT_HTML_BYTES) {
      get().toast('Aplikácia má viac ako 500 000 znakov, AI ju už nevie upraviť. Uprav ju v editore kódu.', 'warn');
      return false;
    }

    const kind =
      kindOverride && KIND_INFO[kindOverride]
        ? { kind: kindOverride, ...KIND_INFO[kindOverride] }
        : detectKind(text);

    if (options.retry) {
      set(state => ({ messages: finishedMessages(state.messages) }));
    }
    const question = options.retry ? get().messages.findLast(m => m.role === 'user') : undefined;
    const stateBefore = get();
    const projectId = stateBefore.projectId;
    const projectTitle = stateBefore.projectTitle;
    const generationMode = stateBefore.generationMode;
    const activeIntent: SubmitIntent = intentOverride ?? stateBefore.submitIntent;
    const currentHtml = stateBefore.liveHtml;
    const history = conversationFor(
      stateBefore.messages.filter(m => m !== question && !m.failed && m.done !== false && m.text.trim().length > 0),
      Boolean(currentHtml),
      BUILD_PLAN_PROMPT,
    );
    const longerList = options.retry ? null : addWishes(decisionsOf(stateBefore.messages), text);
    if (longerList) get().addMsg('system', longerList);
    const decisions = longerList ?? decisionsOf(stateBefore.messages);

    cancelCloudDraftTimer();
    discardOwnJournal(projectId);

    const scope = persistenceScope();
    const epoch = scope.epoch;
    if (scope.kind === 'account' && scope.userId && stateBefore.snapshots.length === 0) {
      session.clearHomeDraftOnNextSave = true;
    }

    session.activeCheckup?.abort();
    if (session.activeGenerationAbort) {
      session.activeGenerationAbort.abort();
    }
    const controller = new AbortController();
    session.activeGenerationAbort = controller;

    const { id: questionId } = question ?? get().addMsg('user', text);
    session.lastRequest = {
      messageId: questionId,
      kind: kindOverride,
      intent: activeIntent,
      attachments,
      approvedPlan: options.approvedPlan,
    };
    const startTs = Date.now();
    const liveSnap = stateBefore.liveId
      ? stateBefore.snapshots.find(s => s.id === stateBefore.liveId)
      : undefined;
    const contextParts: string[] = [`Režim ${SUBMIT_INTENT_LABELS[activeIntent]}`];
    if (liveSnap) contextParts.push(`aktuálny náhľad v${liveSnap.v}`);
    if (attachments.length > 0) {
      contextParts.push(
        attachments.length === 1 ? '1 príloha' : `${attachments.length} prílohy`,
      );
    }
    const initialSteps: ActivityStep[] = [
      {
        id: 'context_init',
        kind: 'context',
        title: 'Kontext projektu',
        detail: contextParts.join(' · '),
        status: 'done',
        startedAt: startTs,
        endedAt: startTs,
      },
      {
        id: 'phase_text',
        kind: 'phase',
        title: activeIntent === 'plan' ? 'Príprava plánu' : 'Príprava odpovede',
        status: 'running',
        startedAt: startTs,
      },
    ];
    const assistantMsg = get().addMsg('assistant', '', {
      done: false,
      intent: activeIntent,
      steps: initialSteps,
    });
    const assistantMsgId = assistantMsg.id;

    set({
      generating: true,
      streamingPhase: 'text',
      mode: 'work',
      promptDraft: '',
      autoRestoredDraft: null,
    });
    if (typeof document !== 'undefined') document.body.dataset.mode = 'work';
    // The question is saved right away, so closing the page before the answer does not lose it.
    void get().persistNow();
    get().log(
      activeIntent === 'plan'
        ? `Pripravujem plán bez zmeny kódu (${GENERATION_MODE_LABELS[generationMode]})…`
        : currentHtml
          ? `Spúšťam iteratívnu úpravu (${SUBMIT_INTENT_LABELS[activeIntent]}, ${GENERATION_MODE_LABELS[generationMode]})…`
          : `Spúšťam generovanie: ${kind.name} (${SUBMIT_INTENT_LABELS[activeIntent]}, ${GENERATION_MODE_LABELS[generationMode]})…`,
      'info',
    );

    const isStillActive = () =>
      !controller.signal.aborted &&
      persistenceScope().epoch === epoch &&
      get().projectId === projectId;

    const updateAssistant = (updater: (prev: string) => string, done = false, failed = false) => {
      set(state => ({
        messages: state.messages.map(m =>
          m.id === assistantMsgId ? { ...m, text: updater(m.text), done, ...(failed ? { failed } : {}) } : m,
        ),
      }));
    };

    const updateAssistantSteps = (updater: (prev: ActivityStep[]) => ActivityStep[]) => {
      set(state => ({
        messages: state.messages.map(m =>
          m.id === assistantMsgId ? { ...m, steps: updater(m.steps ?? []) } : m,
        ),
      }));
    };

    const persistActivityForProject = () => {
      saveProjectActivityMap(projectId, get().messages);
    };

    const failGeneration = (message: string) => {
      if (persistenceScope().epoch !== epoch || get().projectId !== projectId) return;
      const errTs = Date.now();
      updateAssistantSteps(prev => {
        const closed = finalizeRunningSteps(prev, 'error', errTs);
        if (closed.length < MAX_ACTIVITY_STEPS_PER_MESSAGE) {
          closed.push({
            id: `status_err_${errTs}`,
            kind: 'status',
            title: 'Generovanie zlyhalo',
            detail: message.slice(0, 280),
            status: 'error',
            startedAt: errTs,
            endedAt: errTs,
          });
        }
        return closed;
      });
      updateAssistant(prev => (prev.trim() ? `${prev.trim()}\n\n${message}` : message), true, true);
      set({ generating: false, streamingPhase: 'idle' });
      persistActivityForProject();
      get().log(message, 'err');
      get().toast(message, 'err');
    };

    void (async () => {
      try {
        // Prepare attachment payloads (encode image bytes lazily right before fetch).
        const payloadAttachments: AttachmentContract[] = [];
        for (const att of attachments) {
          if (att.kind === 'image') {
            const base64 = att.dataBase64 ?? (att.rawFile ? await fileToBase64(att.rawFile) : undefined);
            payloadAttachments.push({
              id: att.id,
              kind: 'image',
              name: att.name,
              mimeType: att.mimeType,
              sizeBytes: att.sizeBytes,
              ...(base64 ? { dataBase64: base64 } : {}),
            });
          } else {
            payloadAttachments.push({
              id: att.id,
              kind: 'text',
              name: att.name,
              mimeType: att.mimeType,
              sizeBytes: att.sizeBytes,
              ...(att.textContent ? { textContent: att.textContent } : {}),
            });
          }
        }

        const response = await fetchWithIdToken('/api/generate', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            projectId,
            projectTitle,
            prompt: text,
            ...(options.approvedPlan ? { approvedPlan: options.approvedPlan } : {}),
            mode: generationMode,
            intent: activeIntent,
            currentHtml: currentHtml ?? null,
            history,
            ...(decisions ? { decisions } : {}),
            attachments: payloadAttachments,
          }),
          signal: controller.signal,
        });

        if (!isStillActive()) return;

        if (!response.ok) {
          let errMsg = `Generovanie zlyhalo (HTTP ${response.status}).`;
          try {
            const raw: unknown = await response.json();
            const parsedErr = ApiErrorResponseSchema.safeParse(raw);
            if (parsedErr.success) {
              errMsg = parsedErr.data.message;
            }
          } catch {
            /* keep default message */
          }
          failGeneration(errMsg);
          return;
        }

        if (!response.body) {
          failGeneration('Server neposlal streamovaciu odpoveď.');
          return;
        }

        let finished = false;
        let receivedError = false;
        // The page becomes a version only after the server confirms the whole answer.
        let page: { html: string; suggestedTitle?: string } | null = null;

        for await (const event of readGenerateStream(response.body)) {
          if (!isStillActive()) return;
          if (event.type === 'phase') {
            const phaseTs = Date.now();
            set({ streamingPhase: event.phase });
            if (event.phase === 'code') {
              updateAssistantSteps(prev => {
                const closed = finalizeRunningSteps(prev, 'done', phaseTs);
                if (closed.some(s => s.id === 'phase_code') || closed.length >= MAX_ACTIVITY_STEPS_PER_MESSAGE) {
                  return closed;
                }
                return [
                  ...closed,
                  {
                    id: 'phase_code',
                    kind: 'phase',
                    title: 'Generovanie kódu',
                    detail: currentHtml ? 'Zapisujem zmeny do aplikácie…' : 'Tvorím kompletný HTML dokument…',
                    status: 'running',
                    startedAt: phaseTs,
                  },
                ];
              });
              persistActivityForProject();
            }
          } else if (event.type === 'thought') {
            updateAssistantSteps(prev =>
              applyThoughtDeltaToSteps(prev, event.stepId, event.delta, Boolean(event.done)),
            );
            if (event.done) {
              persistActivityForProject();
            }
          } else if (event.type === 'text') {
            if (event.delta) {
              updateAssistant(prev => prev + event.delta, false);
            }
          } else if (event.type === 'html') {
            if (activeIntent === 'plan') {
              // Defense in depth: never mutate preview or snapshots during plan mode.
              continue;
            }
            page = { html: event.html, suggestedTitle: event.suggestedTitle };
          } else if (event.type === 'done') {
            if (event.hasHtml && !page && activeIntent !== 'plan') break;
            finished = true;
            const doneTs = Date.now();
            const createdSnap = page ? get().createSnapshot(kind.kind, text, page.html) : null;
            updateAssistantSteps(prev => {
              const closed = finalizeRunningSteps(prev, 'done', doneTs);
              if (!createdSnap || closed.length >= MAX_ACTIVITY_STEPS_PER_MESSAGE) return closed;
              return [
                ...closed,
                {
                  id: `artifact_${createdSnap.id}`,
                  kind: 'artifact',
                  title: `Nová verzia v${createdSnap.v}`,
                  detail: 'Uložené do histórie a otvorené v náhľade',
                  status: 'done',
                  startedAt: doneTs,
                  endedAt: doneTs,
                },
              ];
            });
            if (createdSnap) {
              const suggestedTitle = page?.suggestedTitle?.trim();
              get().showVersion(createdSnap);
              const sentence = event.lost && stateBefore.liveId ? describeLostParts(event.lost) : null;
              set({
                lostParts:
                  sentence && stateBefore.liveId
                    ? { snapshotId: createdSnap.id, previousId: stateBefore.liveId, sentence }
                    : null,
              });
              set(state => ({
                projectTitle:
                  state.projectTitle === 'Nový projekt' ? suggestedTitle || kind.name : state.projectTitle,
              }));
            }
            updateAssistant(prev => (prev.trim() ? prev : event.summary), true);
            set({ generating: false, streamingPhase: 'idle' });
            persistActivityForProject();
            if (createdSnap) {
              get().log(`Hotovo — uložená verzia v${createdSnap.v}.`, 'ok');
              get().toast(`Verzia v${createdSnap.v} pripravená`, 'ok');
            }
            void get().persistNow();
            if (createdSnap) startCheckup(store, createdSnap, assistantMsgId, generationMode);
          } else if (event.type === 'error') {
            receivedError = true;
            failGeneration(event.error.message);
          }
        }

        if (!finished && !receivedError && isStillActive()) {
          failGeneration('Odpoveď neprišla celá. Posledná verzia ostala bez zmeny.');
        }
      } catch (err) {
        if (controller.signal.aborted || (err instanceof DOMException && err.name === 'AbortError')) {
          if (persistenceScope().epoch === epoch && get().projectId === projectId) {
            const stopTs = Date.now();
            updateAssistantSteps(prev => {
              const closed = finalizeRunningSteps(prev, 'done', stopTs);
              if (closed.length < MAX_ACTIVITY_STEPS_PER_MESSAGE) {
                closed.push({
                  id: `status_stop_${stopTs}`,
                  kind: 'status',
                  title: 'Generovanie zastavené',
                  status: 'done',
                  startedAt: stopTs,
                  endedAt: stopTs,
                });
              }
              return closed;
            });
            updateAssistant(
              prev => (prev.trim() ? prev : 'Generovanie bolo zastavené.'),
              true,
              true,
            );
            set({ generating: false, streamingPhase: 'idle' });
            persistActivityForProject();
            get().toast('Generovanie bolo zastavené', 'warn');
          }
          return;
        }
        console.error('Chyba pri streamovaní /api/generate:', errorKind(err));
        const offlineHint =
          typeof navigator !== 'undefined' && navigator.onLine === false
            ? 'Stratilo sa internetové pripojenie. Skontroluj sieť a skús to znova.'
            : 'Spojenie so serverom sa prerušilo. Skús to o chvíľu znova.';
        failGeneration(offlineHint);
      } finally {
        if (session.activeGenerationAbort === controller) {
          session.activeGenerationAbort = null;
        }
      }
    })();
    return true;
  },
});

/** Checks the new version in the background and lets AI repair what the check finds. */
function startCheckup(store: Store, snapshot: Snapshot, messageId: string, mode: GenerationMode): void {
  session.activeCheckup?.abort();
  const controller = new AbortController();
  session.activeCheckup = controller;
  const { epoch } = persistenceScope();
  const { projectId } = store.getState();
  void checkNewVersion(store, snapshot, messageId, mode, {
    signal: controller,
    isCurrent: () => {
      const s = store.getState();
      return (
        !controller.signal.aborted &&
        persistenceScope().epoch === epoch &&
        s.projectId === projectId &&
        s.liveId === snapshot.id &&
        !s.saveOpenEditor
      );
    },
    setBusy: busy => {
      if (busy) {
        session.activeGenerationAbort = busy;
        store.setState({ generating: true, streamingPhase: 'code' });
      } else if (session.activeGenerationAbort === controller) {
        session.activeGenerationAbort = null;
        store.setState({ generating: false, streamingPhase: 'idle' });
      }
    },
  }).finally(() => {
    const s = store.getState();
    if (persistenceScope().epoch === epoch && s.projectId === projectId) saveProjectActivityMap(projectId, s.messages);
  });
}

import { useCallback, useMemo, type ComponentProps } from 'react';
import { Button } from '../../components/ui';
import { BUILD_PLAN_PROMPT, useStore } from '../../stores/useAppStore';
import {
  ChatComposer,
  ChatProvider,
  MessagesList,
  type ComposerAttachment,
  type ComposerPrefill,
} from '../chat';
import { DecisionsPanel } from '../chat/DecisionsPanel';
import { decisionsOf } from '../chat/projectContext';

export function ChatPane({
  isolationKey,
  accountScope,
  previewCard,
  prefill,
  onPrefillConsumed,
}: {
  isolationKey: string;
  accountScope: string;
  previewCard: ComponentProps<typeof MessagesList>['previewCard'];
  prefill: ComposerPrefill | null;
  onPrefillConsumed: () => void;
}) {
  const projectId = useStore(s => s.projectId);
  const messages = useStore(s => s.messages);
  const liveId = useStore(s => s.liveId);
  const generating = useStore(s => s.generating);
  const streamingPhase = useStore(s => s.streamingPhase);
  const decisions = useStore(s => decisionsOf(s.messages));
  const saveDecisions = useStore(s => s.saveDecisions);
  const cancelGeneration = useStore(s => s.cancelGeneration);
  const retryGeneration = useStore(s => s.retryGeneration);
  const hasMoreMessages = useStore(s => s.hasMoreMessages);
  const loadingOlderMessages = useStore(s => s.loadingOlderMessages);
  const loadOlderMessages = useStore(s => s.loadOlderMessages);
  const generate = useStore(s => s.generate);

  const initialChatMeta = useMemo(() => {
    const state = useStore.getState();
    const isFreshFirstPrompt =
      state.generating && state.messages.length === 1 && state.snapshots.length === 0;
    const isExistingHistory = !isFreshFirstPrompt && state.messages.length > 0;
    return {
      isExistingHistory,
      initialSeenMessageIds: isExistingHistory ? state.messages.map(m => m.id) : [],
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isolationKey]);

  const handleFollowUp = useCallback(
    (text: string, attachments?: ComposerAttachment[]) => {
      return generate(text, undefined, attachments);
    },
    [generate],
  );

  const handleGenerateFromPlan = useCallback(
    (planText: string) => {
      const trimmed = planText.trim();
      if (!trimmed || generating) return;
      generate(BUILD_PLAN_PROMPT, undefined, [], 'code', { approvedPlan: trimmed });
    },
    [generate, generating],
  );
  return (
    <ChatProvider
      key={isolationKey}
      accountScope={accountScope}
      projectId={projectId}
      initialSeenMessageIds={initialChatMeta.initialSeenMessageIds}
    >
      <div className="relative flex-1 min-h-0 flex flex-col overflow-hidden">
        {(liveId || decisions) && <DecisionsPanel list={decisions} onSave={saveDecisions} />}
        {hasMoreMessages && (
          <Button
            variant="ghost"
            className="mt-2 self-center"
            busy={loadingOlderMessages}
            disabled={loadingOlderMessages}
            onClick={() => void loadOlderMessages()}
          >
            {loadingOlderMessages ? 'Načítavam…' : 'Načítať staršie správy'}
          </Button>
        )}
        <MessagesList
          messages={messages}
          isExistingHistory={initialChatMeta.isExistingHistory}
          generating={generating}
          streamingPhase={streamingPhase}
          previewCard={previewCard}
          onGenerateFromPlan={handleGenerateFromPlan}
          onRetry={retryGeneration}
        />
        <ChatComposer
          projectId={projectId}
          onSend={handleFollowUp}
          disabled={generating}
          generating={generating}
          onStop={cancelGeneration}
          prefill={prefill}
          onPrefillConsumed={onPrefillConsumed}
        />
      </div>
    </ChatProvider>
  );
}

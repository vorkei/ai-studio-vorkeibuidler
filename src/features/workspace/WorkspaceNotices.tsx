import { Button, Notice } from '../../components/ui';
import { useStore } from '../../stores/useAppStore';
import { describeIssue, repairPrompt } from './previewCheck';
import { formatRuntimeRepairPrompt, type RuntimeCrashPayload } from './runtimeBoundary';
import type { CodeEdits } from './useCodeEdits';
import type { LayoutCheck } from './useLayoutCheck';

/** What the person should know about the open version, above it. */
export function WorkspaceNotices({
  edits: { pendingAction, setPendingAction, discardCodeEdits, commitCodeEdits, guardUnsaved },
  check: { checkResult, setCheckResult },
  runtimeError,
  onHideRuntimeError,
  repairInChat,
  onCompare,
}: {
  edits: CodeEdits;
  check: LayoutCheck;
  runtimeError: RuntimeCrashPayload | null;
  onHideRuntimeError: () => void;
  repairInChat: (prompt: string) => void;
  onCompare: () => void;
}) {
  const liveId = useStore(s => s.liveId);
  const viewing = useStore(s => s.viewing);
  const lostParts = useStore(s => s.lostParts);
  const dismissLostParts = useStore(s => s.dismissLostParts);
  const restoreSnapshot = useStore(s => s.restoreSnapshot);

  return (
    <>
      {runtimeError && (
        <Notice
          tone="error"
          role="alert"
          onClose={onHideRuntimeError}
          closeLabel="Skryť upozornenie na chybu"
          actions={
            <Button onClick={() => repairInChat(formatRuntimeRepairPrompt(runtimeError))}>Opraviť v chate</Button>
          }
        >
          V aplikácii nastala chyba: <span className="font-mono text-caption">{runtimeError.message}</span>
        </Notice>
      )}

      {lostParts && lostParts.snapshotId === liveId && !viewing && (
        <Notice
          tone="warn"
          role="status"
          onClose={dismissLostParts}
          closeLabel="Zavrieť upozornenie na chýbajúce časti"
          actions={
            <>
              <Button onClick={onCompare}>Porovnať</Button>
              <Button
                variant="primary"
                onClick={() => guardUnsaved('obnoviť verziu', () => restoreSnapshot(lostParts.previousId))}
              >
                Vrátiť predošlú
              </Button>
            </>
          }
        >
          <span>{lostParts.sentence} Ak si to nechcel, vráť predošlú verziu.</span>
        </Notice>
      )}

      {checkResult && (
        <Notice
          tone={checkResult.status === 'ok' ? 'ok' : checkResult.status === 'issues' ? 'warn' : 'info'}
          role="status"
          onClose={() => setCheckResult(null)}
          closeLabel="Zavrieť výsledok kontroly"
          actions={
            checkResult.status === 'issues' && (
              <Button onClick={() => repairInChat(repairPrompt(checkResult.issues))}>Opraviť v chate</Button>
            )
          }
        >
          {checkResult.status === 'ok' ? (
            <span>Rozloženie prešlo kontrolou na mobile, tablete aj desktope.</span>
          ) : checkResult.status === 'issues' ? (
            <>
              <span>
                Kontrola našla {checkResult.issues.length} {checkResult.issues.length === 1 ? 'problém' : 'problémov'}.
              </span>
              <ul className="pl-4 list-disc text-muted">
                {checkResult.issues.slice(0, 6).map((issue, idx) => (
                  <li key={idx}>{describeIssue(issue)}</li>
                ))}
              </ul>
            </>
          ) : (
            <span>Kontrolu sa nepodarilo dokončiť.</span>
          )}
        </Notice>
      )}

      {pendingAction && (
        <Notice
          tone="warn"
          role="alert"
          actions={
            <>
              <Button onClick={() => setPendingAction(null)}>Zrušiť</Button>
              <Button
                variant="danger"
                onClick={() => {
                  const run = pendingAction.run;
                  discardCodeEdits();
                  run();
                }}
              >
                Zahodiť
              </Button>
              <Button
                variant="primary"
                onClick={() => {
                  const run = pendingAction.run;
                  if (commitCodeEdits()) run();
                }}
              >
                Uložiť verziu
              </Button>
            </>
          }
        >
          Máš neuložené úpravy. Uložiť ich pred akciou „{pendingAction.label}“?
        </Notice>
      )}
    </>
  );
}

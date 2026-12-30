import { RefreshCw } from 'lucide-react';
import { applyUpdate, hideUpdate, useUnfinishedWork, useUpdateReady } from '../services/appUpdate';
import { Button, Notice } from './ui';

/** Says that a new version is ready. While something is being made or is not saved, it only waits. */
export function UpdateNotice({ busy = false }: { busy?: boolean }) {
  const ready = useUpdateReady();
  const unfinished = useUnfinishedWork() || busy;
  if (!ready) return null;

  return (
    <Notice
      tone="info"
      role="status"
      className="pointer-events-auto w-full max-w-md shadow-pop animate-rise"
      onClose={hideUpdate}
      closeLabel="Zavrieť upozornenie o aktualizácii"
      actions={
        <Button
          variant="primary"
          aria-label="Obnoviť na novú verziu"
          disabled={unfinished}
          icon={<RefreshCw className="w-4 h-4" aria-hidden="true" />}
          onClick={applyUpdate}
        >
          Obnoviť
        </Button>
      }
    >
      <strong className="font-semibold">Nová verzia je pripravená.</strong>
      {unfinished && ' Obnoviť sa dá, keď bude tvoja práca hotová a uložená.'}
    </Notice>
  );
}

import { errorKind } from '../../shared/errorKind';
import { RefreshCw } from 'lucide-react';
import { useRegisterSW } from 'virtual:pwa-register/react';
import { Button, Notice } from './ui';

/**
 * Says that a new version is ready. The page never reloads by itself, only when the person presses
 * "Aktualizovať".
 */
export function SWUpdateToast() {
  const {
    needRefresh: [needRefresh, setNeedRefresh],
    updateServiceWorker,
  } = useRegisterSW({
    onRegisterError(error) {
      console.warn('Registrácia Service Workera zlyhala:', errorKind(error));
    },
  });

  if (!needRefresh) return null;

  return (
    <Notice
      tone="info"
      role="status"
      className="pointer-events-auto w-full max-w-md shadow-pop animate-rise"
      onClose={() => setNeedRefresh(false)}
      closeLabel="Zavrieť upozornenie o aktualizácii"
      actions={
        <Button
          variant="primary"
          icon={<RefreshCw className="w-4 h-4" aria-hidden="true" />}
          onClick={() => void updateServiceWorker(true)}
        >
          Aktualizovať
        </Button>
      }
    >
      <strong className="font-semibold">Nová verzia VORKEI</strong> je pripravená.
    </Notice>
  );
}

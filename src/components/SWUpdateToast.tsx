import { errorKind } from '../../shared/errorKind';
import { RefreshCw, X } from 'lucide-react';
import { useRegisterSW } from 'virtual:pwa-register/react';

/**
 * Non-intrusive toast notifying users when a new Service Worker version is ready.
 * Never forces an unexpected reload — users explicitly click "Aktualizovať".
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
    <div
      role="status"
      aria-live="polite"
      style={{ bottom: 'max(1.25rem, env(safe-area-inset-bottom))' }}
      className="fixed left-4 right-4 sm:left-auto sm:right-5 sm:max-w-[390px] z-[65] vk-glass rounded-[18px] border-[var(--accent)]/35 px-4 py-3 flex items-center justify-between gap-3"
    >
      <div className="min-w-0 text-[12.5px] leading-snug">
        <div className="font-semibold text-[var(--text)]">Nová verzia VORKEI</div>
        <div className="text-[var(--muted)] text-[11.5px]">Obnov pre načítanie aktualizácií.</div>
      </div>
      <div className="flex items-center gap-1.5 shrink-0">
        <button
          type="button"
          onClick={() => void updateServiceWorker(true)}
          className="min-h-[44px] sm:min-h-[36px] px-3.5 rounded-[999px] bg-[var(--accent)] hover:brightness-110 text-[var(--accent-ink)] text-[12px] font-semibold inline-flex items-center gap-1.5 whitespace-nowrap transition"
        >
          <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
          Aktualizovať
        </button>
        <button
          type="button"
          onClick={() => setNeedRefresh(false)}
          aria-label="Zavrieť upozornenie o aktualizácii"
          className="vk-circle-btn sm:w-9 sm:h-9 shrink-0"
        >
          <X className="w-4 h-4" aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}

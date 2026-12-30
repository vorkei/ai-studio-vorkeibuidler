import { useEffect, useRef } from 'react';
import { Download } from 'lucide-react';
import { useBackToClose } from '../lib/navigation';
import { useSignOut } from '../stores/useSignOut';

/** Appears only when signing out would delete work that is nowhere else. */
export function SignOutDialog() {
  const { step, unsent, backupSaved, cancel, download, leave } = useSignOut();
  const cancelRef = useRef<HTMLButtonElement>(null);
  const open = step === 'confirm';
  useBackToClose(open, cancel);

  useEffect(() => {
    if (!open) return;
    const previous = document.activeElement as HTMLElement | null;
    cancelRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') cancel();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      if (previous?.isConnected) previous.focus({ preventScroll: true });
    };
  }, [open, cancel]);

  if (step === 'checking' || step === 'leaving') {
    return (
      <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/70 px-6" role="status">
        <p className="vk-glass rounded-[18px] px-6 py-5 text-[14px] text-[var(--text)]">
          {step === 'checking' ? 'Ukladám poslednú prácu…' : 'Odhlasujem…'}
        </p>
      </div>
    );
  }
  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[70] flex items-end sm:items-center justify-center p-3 sm:p-4 bg-black/70 backdrop-blur-[6px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="sign-out-title"
      aria-describedby="sign-out-text"
    >
      <div className="vk-glass vk-fade-slide-in w-full max-w-[460px] max-h-[86dvh] flex flex-col rounded-[22px] p-5 gap-4">
        <div className="space-y-1.5">
          <h2 id="sign-out-title" className="text-[17px] font-semibold text-[var(--text)]">
            Neodoslaná práca
          </h2>
          <p id="sign-out-text" className="text-[13.5px] leading-relaxed text-[var(--muted)]">
            Toto je uložené iba v tomto prehliadači. Odhlásenie to vymaže a nedá sa to vrátiť.
          </p>
        </div>
        <ul className="overflow-y-auto vk-scroll-clean rounded-[14px] border border-[var(--border)] divide-y divide-[var(--border)]">
          {unsent.map((item, index) => (
            <li key={index} className="px-3.5 py-2.5">
              <div className="text-[13.5px] font-medium text-[var(--text)] break-words">{item.title}</div>
              <div className="text-[12.5px] text-[var(--muted)]">{item.detail}</div>
            </li>
          ))}
        </ul>
        <div className="flex flex-col gap-2">
          <button
            type="button"
            onClick={() => void download()}
            className="min-h-[44px] rounded-[12px] border border-[var(--border-strong)] bg-[var(--surface-elevated)] text-[14px] font-medium text-[var(--text)] flex items-center justify-center gap-2"
          >
            <Download className="w-4 h-4" aria-hidden="true" />
            {backupSaved ? 'Stiahnuť zálohu znova' : 'Stiahnuť zálohu'}
          </button>
          <div className="grid grid-cols-1 min-[380px]:grid-cols-2 gap-2">
            <button
              ref={cancelRef}
              type="button"
              onClick={cancel}
              className="min-h-[44px] rounded-[12px] border border-[var(--border)] text-[14px] font-medium text-[var(--text)]"
            >
              Zrušiť
            </button>
            <button
              type="button"
              onClick={() => void leave()}
              className="min-h-[44px] rounded-[12px] bg-[var(--danger-soft)] border border-[var(--danger)]/45 text-[14px] font-medium text-[var(--danger)]"
            >
              Odhlásiť a vymazať
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

import { useState } from 'react';
import { Loader2, ShieldCheck } from 'lucide-react';
import { signInWithGoogle } from '../services/auth';
import { useStore } from '../stores/useAppStore';

interface LoginScreenProps {
  onAuthenticated?: () => void;
}

export function LoginScreen({ onAuthenticated }: LoginScreenProps) {
  const legacyKeyScrubbed = useStore(s => s.legacyKeyScrubbed);
  const [busy, setBusy] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const handleGoogleLogin = async () => {
    setBusy(true);
    setErrorMessage(null);
    const result = await signInWithGoogle();
    setBusy(false);
    if (!result.ok) {
      setErrorMessage(result.message);
      return;
    }
    onAuthenticated?.();
  };

  return (
    <main
      className="h-[100dvh] w-full overflow-hidden bg-[var(--bg-canvas)] text-[var(--text)] flex items-center justify-center px-5 py-8 pt-[max(2rem,env(safe-area-inset-top))] pb-[max(2rem,env(safe-area-inset-bottom))]"
      aria-label="Prihlásenie do VORKEI"
    >
      <div className="w-full max-w-[420px] vk-fade-slide-in">
        <div className="text-center mb-7 space-y-2.5">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-[999px] border border-[var(--border)] bg-[var(--surface)] text-[12px] font-medium text-[var(--muted)] mb-2">
            <span className="vk-status-dot" aria-hidden="true" />
            <span>Tvorivé štúdio</span>
          </div>
          <div className="text-[24px] font-bold tracking-tight text-[var(--text)]">
            VORKEI<span className="text-[var(--accent)]">.</span>
          </div>
          <h1 className="text-[26px] sm:text-[30px] font-semibold tracking-tight text-[var(--text)] leading-[1.15] text-balance">
            Prihlás sa do svojho pracoviska
          </h1>
          <p className="text-[14px] text-[var(--muted)] leading-relaxed max-w-[340px] mx-auto">
            Projekty, verzie aj rozpísané nápady zostávajú bezpečne synchronizované pod tvojím účtom.
          </p>
        </div>

        {legacyKeyScrubbed && (
          <div
            role="status"
            className="mb-5 flex items-center gap-2.5 rounded-[14px] border border-[var(--accent)]/30 bg-[var(--accent-soft)] px-4 py-3 text-[12.5px] text-[var(--text)]"
          >
            <ShieldCheck className="w-4 h-4 text-[var(--accent)] shrink-0" aria-hidden="true" />
            <span>Staré nechránené koncepty z prehliadača boli bezpečne odstránené.</span>
          </div>
        )}

        <div className="vk-glass rounded-[22px] p-5 sm:p-6 shadow-[0_28px_70px_rgba(0,0,0,0.65)] space-y-4">
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleGoogleLogin()}
            className="w-full min-h-[48px] px-4 rounded-[999px] bg-[var(--text)] hover:opacity-92 disabled:opacity-60 text-[var(--bg-canvas)] text-[14.5px] font-semibold flex items-center justify-center gap-3 transition-all duration-150 active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
          >
            {busy ? (
              <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
            ) : (
              <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                <path
                  fill="#4285F4"
                  d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
                />
                <path
                  fill="#34A853"
                  d="M12 24c3.3 0 6.08-1.09 8.1-2.96l-3.88-3.05c-1.09.73-2.49 1.16-4.22 1.16-3.25 0-6.01-2.19-6.99-5.14H1v3.14C3.05 21.24 7.24 24 12 24Z"
                />
                <path
                  fill="#FBBC05"
                  d="M5.01 14.01c-.25-.73-.39-1.51-.39-2.31s.14-1.58.39-2.31V6.25H1C.36 7.52 0 8.95 0 11.7s.36 4.18 1 5.45l4.01-3.14Z"
                />
                <path
                  fill="#EA4335"
                  d="M12 4.55c1.8 0 3.41.62 4.68 1.83l3.51-3.51C18.07 1.07 15.29 0 12 0 7.24 0 3.05 2.76 1 6.85l4.01 3.14c.98-2.95 3.74-5.44 6.99-5.44Z"
                />
              </svg>
            )}
            <span>{busy ? 'Overujem účet…' : 'Pokračovať cez Google'}</span>
          </button>

          {errorMessage && (
            <p
              role="alert"
              className="rounded-[12px] border border-[var(--danger)]/35 bg-[var(--danger-soft)] px-3.5 py-2.5 text-[12.5px] text-[var(--danger)] text-center leading-relaxed"
            >
              {errorMessage}
            </p>
          )}
        </div>

        <p className="mt-5 text-[12px] text-[var(--dim)] text-center">
          Súkromný priestor · Každý účet vidí iba vlastné projekty
        </p>
      </div>
    </main>
  );
}

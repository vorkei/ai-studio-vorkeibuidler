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
      className="min-h-screen w-full bg-[#171717] text-[#FAFAFA] flex items-center justify-center px-6 py-12"
      aria-label="Prihlásenie do VORKEI"
    >
      <div className="w-full max-w-[440px]">
        <div className="mb-8">
          <div className="text-[20px] font-bold tracking-tight text-[#FAFAFA] mb-2">
            VORKEI<span className="text-[#4ADE80]">.</span>
          </div>
          <h1 className="text-[28px] font-semibold tracking-tight text-[#FAFAFA] leading-tight text-balance mb-2">
            Prihlás sa do svojho pracoviska
          </h1>
          <p className="text-[14px] text-[#A1A1AA] leading-relaxed">
            Projekty, konverzácie aj rozpísané koncepty sú izolované a bezpečne synchronizované pod tvojím Google účtom vo Firestore.
          </p>
        </div>

        {legacyKeyScrubbed && (
          <div
            role="status"
            className="mb-6 flex items-start gap-3 rounded-[10px] border border-[#16A34A]/35 bg-[#16A34A]/10 px-4 py-3 text-[13px] text-[#D4D4D8]"
          >
            <ShieldCheck className="w-4 h-4 text-[#4ADE80] shrink-0 mt-0.5" aria-hidden="true" />
            <span>
              Starý neizolovaný kľúč <code className="font-mono text-[12px] text-[#FAFAFA]">vorkei_prompt_draft</code>{' '}
              bol pri štarte bezpečne vymazaný bez zobrazenia obsahu.
            </span>
          </div>
        )}

        <div className="rounded-[14px] border border-white/[0.1] bg-[#1F1F22] p-6 space-y-4">
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleGoogleLogin()}
            className="w-full h-11 px-4 rounded-xl bg-[#FAFAFA] hover:bg-[#E4E4E7] disabled:opacity-60 text-[#171717] text-[14px] font-semibold flex items-center justify-center gap-3 transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4ADE80]"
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
            <p role="alert" className="text-[13px] text-[#FCA5A5] text-center leading-relaxed">
              {errorMessage}
            </p>
          )}
        </div>

        <p className="mt-5 text-[12px] text-[#71717A] text-center">
          Pri zamknutom úložisku sa žiadne projekty ani koncepty nečítajú ani nezapisujú.
        </p>
      </div>
    </main>
  );
}

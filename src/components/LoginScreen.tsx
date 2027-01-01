import { useState } from 'react';
import { signInWithGoogle } from '../services/auth';
import { useOnline } from '../services/useOnline';
import { TEMPLATE_PREVIEWS } from '../features/editor/templatePreviews';
import { AppThumbnail } from './AppThumbnail';
import { Button, Notice, Toasts, Wordmark } from './ui';
import { UpdateNotice } from './UpdateNotice';

const GOOGLE_LOGO = (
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
);

interface LoginScreenProps {
  legacyDraftRemoved?: boolean;
  /** Called when the person starts signing in, so the workspace can load meanwhile. */
  onStart?: () => void;
}

export function LoginScreen({ legacyDraftRemoved = false, onStart }: LoginScreenProps) {
  const online = useOnline();
  const [busy, setBusy] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const handleGoogleLogin = async () => {
    onStart?.();
    setBusy(true);
    setErrorMessage(null);
    const result = await signInWithGoogle();
    setBusy(false);
    if (!result.ok) setErrorMessage(result.message);
  };

  return (
    <main className="h-dvh w-full overflow-y-auto bg-canvas text-ink px-5 pt-[max(2rem,env(safe-area-inset-top))] pb-[max(2rem,env(safe-area-inset-bottom))]">
      <Toasts items={[]}>
        <UpdateNotice />
      </Toasts>
      <div className="min-h-full max-w-6xl mx-auto grid content-center items-center gap-10 lg:gap-16 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
        <div className="space-y-6 max-w-md">
          <Wordmark className="block text-title" />
          <div className="space-y-3">
            <h1 className="text-heading lg:text-display font-semibold tracking-tight text-balance">
              Prihlás sa do svojho pracoviska
            </h1>
            <p className="text-body text-muted">
              Opíš nápad vlastnými slovami a vytvor prvú verziu, ktorú si môžeš prezrieť a ďalej upravovať.
            </p>
          </div>

          {legacyDraftRemoved && (
            <Notice tone="ok" role="status">
              Staré koncepty z prehliadača boli odstránené.
            </Notice>
          )}
          {!online && (
            <Notice tone="offline" role="status">
              Si bez pripojenia. Prihlásiť sa dá, až keď bude internet späť.
            </Notice>
          )}
          {errorMessage && (
            <Notice tone="error" role="alert">
              {errorMessage}
            </Notice>
          )}

          <Button
            variant="light"
            size="md"
            className="w-full"
            busy={busy}
            disabled={busy || !online}
            icon={GOOGLE_LOGO}
            onClick={() => void handleGoogleLogin()}
          >
            {busy ? 'Overujem účet…' : 'Pokračovať cez Google'}
          </Button>
          <p className="text-ui text-dim">Po prihlásení sa tvoje projekty synchronizujú s účtom.</p>
        </div>

        <figure className="rounded-xl border border-line-strong bg-surface overflow-hidden">
          <figcaption className="px-4 py-3 border-b border-line text-ui text-muted">
            Ukážka: <span className="text-ink">„Kanban nástenka na spustenie e-shopu“</span>
          </figcaption>
          <AppThumbnail html={TEMPLATE_PREVIEWS.kanban} title="Ukážka aplikácie" />
        </figure>
      </div>
    </main>
  );
}

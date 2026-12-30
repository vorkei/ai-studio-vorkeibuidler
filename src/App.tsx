import { lazy, Suspense, useEffect, useState } from 'react';
import { LoginScreen } from './components/LoginScreen';
import { Unavailable, Waiting } from './components/Waiting';
import { subscribeAuthState, type AuthStatus } from './services/auth';
import { finishPendingWipes } from './services/persistence/accountWipe';
import { clearLegacySessionDraft } from './services/persistence/legacyDraft';

/** Only says that somebody was signed in here last time, so the workspace can load at once. */
const KNOWN_KEY = 'vorkei-signed-in';

const loadShell = () => import('./app/AppShell');
const AppShell = lazy(() => loadShell().then(m => ({ default: m.AppShell })));

function known(): boolean {
  try {
    return localStorage.getItem(KNOWN_KEY) === '1';
  } catch {
    return false;
  }
}

function remember(signedIn: boolean): void {
  try {
    if (signedIn) localStorage.setItem(KNOWN_KEY, '1');
    else localStorage.removeItem(KNOWN_KEY);
  } catch {
    /* the workspace only loads a moment later */
  }
}

const preload = () => void loadShell().catch(() => {});
if (typeof window !== 'undefined' && known()) preload();

/** Signing in works without the workspace, the database and the editor. They load once somebody is in. */
export default function App() {
  const [auth, setAuth] = useState<AuthStatus>({ state: 'checking' });
  const [entered, setEntered] = useState(false);
  const [legacyDraftRemoved, setLegacyDraftRemoved] = useState(false);

  useEffect(() => {
    if (clearLegacySessionDraft()) setLegacyDraftRemoved(true);
    return subscribeAuthState(status => {
      setAuth(status);
      if (status.state === 'authenticated' || status.state === 'disabled') setEntered(true);
      if (status.state === 'authenticated' || status.state === 'anonymous') remember(status.state === 'authenticated');
      // A sign-out interrupted by closing the tab has to finish even when nobody signs in.
      if (status.state === 'anonymous') void finishPendingWipes();
    });
  }, []);

  if (auth.state === 'unavailable') return <Unavailable message={auth.message} />;
  // Once open, the workspace stays: it cleans up after the account that leaves.
  if (entered) {
    return (
      <Suspense fallback={<Waiting full>Pripravujem pracovisko…</Waiting>}>
        <AppShell authState={auth} />
      </Suspense>
    );
  }
  if (auth.state === 'anonymous') return <LoginScreen legacyDraftRemoved={legacyDraftRemoved} onStart={preload} />;
  return <Waiting full>Pripravujem pracovisko…</Waiting>;
}

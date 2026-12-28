import { useEffect, useState } from 'react';
import { LoginScreen } from '../components/LoginScreen';
import { ProjectLibrary } from '../components/ProjectLibrary';
import { Sidebar } from '../components/Sidebar';
import { TopBar } from '../components/TopBar';
import { EditorDashboard } from '../features/editor/EditorDashboard';
import { LandingPage } from '../features/landing/LandingPage';
import { V0PackView } from '../features/v0pack/V0PackView';
import { Workspace } from '../features/workspace/Workspace';
import { testConnection } from '../lib/firebase';
import { subscribeAuthState, type AuthStatus } from '../services/auth';
import { clearCloudSyncCacheForUser, upsertUserProfile } from '../services/persistence/cloudStore';
import { selectPersistenceScope } from '../services/persistence/projectStore';
import { clearLegacySessionDraft } from '../services/persistence/recovery';
import { useStore } from '../stores/useAppStore';

export function AppShell() {
  const mode = useStore(s => s.mode);
  const manualSnapshot = useStore(s => s.manualSnapshot);
  const restoreFromDb = useStore(s => s.restoreFromDb);
  const toasts = useStore(s => s.toasts);
  const setLegacyKeyScrubbed = useStore(s => s.setLegacyKeyScrubbed);

  const [libraryOpen, setLibraryOpen] = useState(false);
  const [sidebarTab, setSidebarTab] = useState('overview');

  // Scrub legacy un-scoped sessionStorage key on startup without reading or showing its content.
  useEffect(() => {
    const existed = clearLegacySessionDraft();
    if (existed) {
      setLegacyKeyScrubbed(true);
    }
  }, [setLegacyKeyScrubbed]);

  // Verify Firestore reachability once on mount.
  useEffect(() => {
    void testConnection();
  }, []);

  // Auth gate driven directly by Firebase Auth state listener.
  const [authState, setAuthState] = useState<AuthStatus>({ state: 'checking' });

  useEffect(() => {
    const unsubscribe = subscribeAuthState(status => {
      setAuthState(status);
      if (status.state === 'authenticated' && status.emailVerified) {
        void upsertUserProfile(status.user).catch(err => {
          console.warn('Profil sa nepodarilo zosynchronizovať:', err);
        });
      }
      if (status.state === 'anonymous') {
        clearCloudSyncCacheForUser();
      }
    });
    return () => unsubscribe();
  }, []);

  // Switch persistence scope whenever the authenticated account changes.
  const mayOpenEditor = authState.state === 'disabled' || authState.state === 'authenticated';
  const accountKey =
    authState.state === 'checking'
      ? null
      : authState.state === 'authenticated'
        ? 'account:' + authState.user.id
        : authState.state === 'disabled'
          ? 'pilot'
          : 'locked';

  const [readyAccount, setReadyAccount] = useState<string | null>(null);

  useEffect(() => {
    if (accountKey === null) return;
    const changed = selectPersistenceScope(
      accountKey === 'pilot'
        ? { kind: 'pilot' }
        : accountKey === 'locked'
          ? { kind: 'locked' }
          : { kind: 'account', userId: accountKey.slice(8) },
    );
    if (changed) {
      setLibraryOpen(false);
      const st = useStore.getState();
      st.newProject();
      st.setMode('home');
      st.setMview('chat');
      useStore.setState({
        console: [],
        toasts: [],
        model: 'Instant Draft',
        settingsOpen: false,
        isPublic: false,
        tab: 'preview',
        edTab: 'preview',
      });
    }
    setReadyAccount(null);
    if (!mayOpenEditor) return;

    let cancelled = false;
    void restoreFromDb().then(() => {
      if (!cancelled) setReadyAccount(accountKey);
    });
    return () => {
      cancelled = true;
    };
  }, [accountKey, mayOpenEditor, restoreFromDb]);

  // Keyboard shortcuts and outside click handling
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        if (mode === 'work' && !libraryOpen) manualSnapshot();
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        (document.getElementById('promptInput') || document.getElementById('homeInput'))?.focus();
      }
      if (e.key === 'Escape') {
        setLibraryOpen(false);
        useStore.getState().setSettingsOpen(false);
      }
    };
    const onDocClick = (e: MouseEvent) => {
      if ((e.target as HTMLElement | null)?.closest?.('.pop-wrap')) return;
      useStore.getState().setSettingsOpen(false);
    };
    window.addEventListener('keydown', onKey);
    document.addEventListener('click', onDocClick);
    return () => {
      window.removeEventListener('keydown', onKey);
      document.removeEventListener('click', onDocClick);
    };
  }, [mode, libraryOpen, manualSnapshot]);

  if (authState.state === 'unavailable') {
    return (
      <main className="min-h-screen w-full bg-[#171717] text-[#FAFAFA] flex items-center justify-center px-6">
        <div className="text-center space-y-3 max-w-sm" role="alert">
          <div className="text-[18px] font-bold tracking-tight">
            VORKEI<span className="text-[#4ADE80]">.</span>
          </div>
          <p className="text-[14px] text-[#FECACA]">
            {authState.message ?? 'Služba prihlásenia je momentálne nedostupná.'}
          </p>
        </div>
      </main>
    );
  }

  if (
    authState.state === 'checking' ||
    (mayOpenEditor && readyAccount !== accountKey)
  ) {
    return (
      <main className="min-h-screen w-full bg-[#171717] text-[#FAFAFA] flex items-center justify-center px-6">
        <div className="text-center space-y-2" role="status">
          <div className="text-[18px] font-bold tracking-tight">
            VORKEI<span className="text-[#4ADE80]">.</span>
          </div>
          <p className="text-[14px] text-[#A1A1AA]">Overujem účet a pripravujem cloudové úložisko…</p>
        </div>
      </main>
    );
  }

  if (authState.state === 'anonymous') {
    return <LoginScreen />;
  }

  const quota = authState.state === 'authenticated' ? authState.quota : undefined;
  const accountLabel =
    authState.state === 'authenticated' ? authState.user.name.split(' ')[0] : 'Pilot';
  const accountInfo =
    authState.state === 'authenticated'
      ? {
          displayName: authState.user.name,
          shortLabel: authState.user.name.split(' ')[0],
          email: authState.user.email,
          initials: authState.user.initials,
          photoURL: authState.user.photoURL,
          scopeName: `vorkei-account-${authState.user.id}`,
          isPilot: false,
        }
      : {
          displayName: 'Pilot režim',
          shortLabel: 'Pilot',
          initials: 'PL',
          scopeName: 'vorkei-pilot',
          isPilot: true,
        };

  return (
    <div className="h-screen w-full overflow-hidden bg-[#171717] text-[#FAFAFA] flex">
      <Sidebar
        activeTab={sidebarTab}
        onSelect={setSidebarTab}
        onOpenProjects={() => setLibraryOpen(true)}
        accountInfo={accountInfo}
      />

      <div className="flex-1 min-w-0 flex flex-col h-full overflow-hidden">
        <TopBar
          onOpenProjects={() => setLibraryOpen(true)}
          quota={quota}
          accountLabel={accountLabel}
          accountInfo={accountInfo}
        />

        {mode === 'home' && (
          <LandingPage
            quota={quota}
            accountInfo={accountInfo}
            onOpenProjects={() => setLibraryOpen(true)}
          />
        )}
        {mode === 'work' && <Workspace />}
        {mode === 'editor' && <EditorDashboard />}
        {mode === 'v0pack' && <V0PackView />}
      </div>

      {libraryOpen && <ProjectLibrary onClose={() => setLibraryOpen(false)} />}

      <div
        id="toasts"
        aria-live="polite"
        className="fixed bottom-5 right-5 z-[60] flex flex-col gap-2 pointer-events-none max-w-[360px]"
      >
        {toasts.map(toast => (
          <div
            key={toast.id}
            className={`rounded-[10px] border px-4 py-2.5 text-[13px] shadow-xl backdrop-blur-sm transition-all duration-150 ${
              toast.kind === 'err'
                ? 'border-[#DC2626]/40 bg-[#271717] text-[#FECACA]'
                : toast.kind === 'warn'
                  ? 'border-[#D97706]/40 bg-[#261E14] text-[#FDE68A]'
                  : 'border-[#16A34A]/35 bg-[#16231B] text-[#DCFCE7]'
            }`}
          >
            {toast.msg}
          </div>
        ))}
      </div>
    </div>
  );
}

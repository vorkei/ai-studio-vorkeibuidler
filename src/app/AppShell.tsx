import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { errorKind } from '../../shared/errorKind';
import { LoginScreen } from '../components/LoginScreen';
import { Sidebar } from '../components/Sidebar';
import { SignOutDialog } from '../components/SignOutDialog';
import { TopBar } from '../components/TopBar';
import { UpdateNotice } from '../components/UpdateNotice';
import { Notice, Toasts, Wordmark } from '../components/ui';
import { LandingPage } from '../features/landing/LandingPage';
import { testConnection } from '../lib/firebase';
import { stopNavigation } from '../lib/navigation';
import { clearPreviewStorage } from '../features/workspace/previewStorage';
import { subscribeAuthState, type AuthStatus } from '../services/auth';
import {
  clearCloudSyncCacheForUser,
  saveCloudHomeDraft,
  upsertUserProfile,
} from '../services/persistence/cloudStore';
import { persistenceScope } from '../services/persistence/db';
import { selectPersistenceScope } from '../services/persistence/projectStore';
import { clearLegacySessionDraft } from '../services/persistence/recovery';
import { finishPendingWipes } from '../services/persistence/accountWipe';
import { followSignOutOfOtherTabs } from '../services/signOut';
import { useOnline } from '../services/useOnline';
import { finishDeletions, hasPendingCloudSync, useStore } from '../stores/useAppStore';
import { openAddress, useNavigation } from './useNavigation';

const Workspace = lazy(() =>
  import('../features/workspace/Workspace').then(m => ({ default: m.Workspace })),
);
const EditorDashboard = lazy(() =>
  import('../features/editor/EditorDashboard').then(m => ({ default: m.EditorDashboard })),
);
const ProjectLibrary = lazy(() =>
  import('../components/ProjectLibrary').then(m => ({ default: m.ProjectLibrary })),
);

/** Every screen has exactly one h1, also the one that only waits. */
function Waiting({ full = false, children }: { full?: boolean; children: string }) {
  return (
    <main className={`${full ? 'h-[100dvh]' : 'flex-1 min-h-0'} w-full bg-canvas text-ink flex flex-col items-center justify-center gap-2 px-6`}>
      <h1>
        <Wordmark className="text-title" />
      </h1>
      <p className="text-ui text-muted animate-breathe" role="status">
        {children}
      </p>
    </main>
  );
}

export function AppShell() {
  const mode = useStore(s => s.mode);
  const manualSnapshot = useStore(s => s.manualSnapshot);
  const toasts = useStore(s => s.toasts);
  // What a reload would lose or stop.
  const unsaved = useStore(
    s => s.generating || s.saveOpenEditor !== null || !['server', 'local'].includes(s.saveStatus),
  );
  const setLegacyKeyScrubbed = useStore(s => s.setLegacyKeyScrubbed);

  const [libraryOpen, setLibraryOpen] = useState(false);
  const openLibrary = useCallback(() => setLibraryOpen(true), []);
  const online = useOnline();
  const wasOfflineRef = useRef(false);
  const syncingRef = useRef(false);

  // Scrub legacy un-scoped sessionStorage key on startup without reading or showing its content.
  useEffect(() => {
    const existed = clearLegacySessionDraft();
    if (existed) {
      setLegacyKeyScrubbed(true);
    }
  }, [setLegacyKeyScrubbed]);

  useEffect(() => followSignOutOfOtherTabs(), []);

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
          console.warn('Profil sa nepodarilo zosynchronizovať:', errorKind(err));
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
      clearPreviewStorage();
      // Keeps the address, so signing in again after an expired session returns to the same place.
      stopNavigation();
      setLibraryOpen(false);
      const st = useStore.getState();
      st.newProject();
      st.setMode('home');
      st.setMview('chat');
      useStore.setState({
        console: [],
        toasts: [],
        model: 'Vyvážený',
        generationMode: 'balanced',
        settingsOpen: false,
        isPublic: false,
        tab: 'preview',
        edTab: 'preview',
      });
    }
    setReadyAccount(null);
    // A sign-out interrupted by closing the tab has to finish before anything is read.
    const wiped = finishPendingWipes();
    if (!mayOpenEditor) return;

    let cancelled = false;
    void wiped.then(() => (cancelled ? undefined : openAddress(openLibrary))).then(() => {
      if (!cancelled) setReadyAccount(accountKey);
    });
    return () => {
      cancelled = true;
    };
  }, [accountKey, mayOpenEditor, openLibrary]);

  useNavigation(mayOpenEditor && accountKey !== null && readyAccount === accountKey, openLibrary);

  // Sync queued local changes once (deduplicated) when transitioning offline -> online.
  useEffect(() => {
    if (!online) {
      wasOfflineRef.current = true;
      return;
    }
    if (!wasOfflineRef.current) return;
    wasOfflineRef.current = false;

    if (!mayOpenEditor || readyAccount !== accountKey || syncingRef.current) return;

    void finishDeletions();
    const st = useStore.getState();
    const hasUnsyncedProject =
      (st.snapshots.length > 0 || st.messages.length > 0) &&
      (st.saveStatus === 'dirty' ||
        st.saveStatus === 'local' ||
        st.saveStatus === 'error' ||
        hasPendingCloudSync(st.projectId));
    const hasHomeDraft =
      st.snapshots.length === 0 &&
      st.messages.length === 0 &&
      st.promptDraft.trim().length > 0 &&
      (st.saveStatus === 'dirty' || st.saveStatus === 'local');

    if (!hasUnsyncedProject && !hasHomeDraft) return;

    syncingRef.current = true;
    st.toast('Pripojenie obnovené — synchronizujem zmeny…', 'ok');

    const runSync = async () => {
      try {
        if (hasUnsyncedProject) {
          await useStore.getState().persistNow();
        } else {
          const scope = persistenceScope();
          if (scope.kind === 'account' && scope.userId) {
            await saveCloudHomeDraft(scope.userId, {
              projectId: st.projectId,
              projectTitle: st.projectTitle,
              promptDraft: st.promptDraft,
            });
            if (useStore.getState().projectId === st.projectId) {
              useStore.setState({ saveStatus: 'server' });
            }
          }
        }
      } catch (err) {
        console.warn('Synchronizácia po obnovení pripojenia zlyhala:', errorKind(err));
      } finally {
        syncingRef.current = false;
      }
    };

    void runSync();
  }, [online, mayOpenEditor, readyAccount, accountKey]);

  // Keyboard shortcuts of the whole app
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        if (e.defaultPrevented) return;
        e.preventDefault();
        if (mode === 'work' && !libraryOpen) manualSnapshot();
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        (document.getElementById('promptInput') || document.getElementById('homeInput'))?.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [mode, libraryOpen, manualSnapshot]);

  if (authState.state === 'unavailable') {
    return (
      <main className="h-[100dvh] w-full bg-canvas text-ink flex flex-col items-center justify-center gap-4 px-6">
        <h1>
          <Wordmark className="text-title" />
        </h1>
        <Notice tone="error" role="alert" className="max-w-md">
          {authState.message ?? 'Služba prihlásenia je momentálne nedostupná.'}
        </Notice>
      </main>
    );
  }

  if (authState.state === 'checking' || (mayOpenEditor && readyAccount !== accountKey)) {
    return <Waiting full>Pripravujem pracovisko…</Waiting>;
  }

  if (authState.state === 'anonymous') {
    return <LoginScreen />;
  }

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
    <div className="h-[100dvh] w-full overflow-hidden bg-canvas text-ink flex">
      <Sidebar projectsOpen={libraryOpen} onOpenProjects={openLibrary} accountInfo={accountInfo} />

      <div className="flex-1 min-w-0 flex flex-col h-[100dvh] overflow-hidden bg-canvas">
        <TopBar onOpenProjects={openLibrary} accountInfo={accountInfo} />

        {mode === 'home' && <LandingPage onOpenProjects={openLibrary} />}
        <Suspense fallback={<Waiting>Načítavam pohľad…</Waiting>}>
          {mode === 'work' && <Workspace />}
          {mode === 'editor' && <EditorDashboard />}
        </Suspense>
      </div>

      {libraryOpen && (
        <Suspense fallback={null}>
          <ProjectLibrary onClose={() => setLibraryOpen(false)} />
        </Suspense>
      )}

      <Toasts items={toasts}>
        <UpdateNotice busy={unsaved} />
      </Toasts>
      <SignOutDialog />
    </div>
  );
}

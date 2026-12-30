import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  FileCode2,
  FolderArchive,
  GitBranch,
  Github,
  Globe,
  Loader2,
  Lock,
  LogOut,
  X,
} from 'lucide-react';
import {
  ApiErrorResponseSchema,
  GitHubPreviewSchema,
  GitHubPushResultSchema,
  GitHubStatusSchema,
  type GitHubPushResult,
  type GitHubRepo,
  type GitHubStatus,
} from '../../shared/contracts';
import {
  buildCleanProjectBundle,
  downloadProjectZip,
  downloadStandaloneHtml,
  resolveExportSnapshotData,
  slugifyProjectName,
} from '../services/export/projectExport';
import { fetchWithIdToken } from '../services/auth';
import { useOnline } from '../services/useOnline';
import { useBackToClose } from '../lib/navigation';
import type { VersionBody } from '../services/persistence/versionBody';
import { useStore, withLoadedBody } from '../stores/useAppStore';
import { GitHubChanges, isNothingToExport, type ExportPlan } from './GitHubChanges';
import { MobileBottomSheet } from './MobileBottomSheet';

export interface ExportSheetProps {
  open: boolean;
  onClose: () => void;
}

function isSafeHttpsUrl(value: string | undefined): value is string {
  if (!value) return false;
  try {
    return new URL(value).protocol === 'https:';
  } catch {
    return false;
  }
}

export function ExportSheet({ open, onClose }: ExportSheetProps) {
  const projectId = useStore(s => s.projectId);
  const projectTitle = useStore(s => s.projectTitle);
  const liveHtml = useStore(s => s.liveHtml);
  const vfs = useStore(s => s.vfs);
  const activeSnap = useStore(s => s.edSnap());
  const toast = useStore(s => s.toast);
  const online = useOnline();

  const [isMobile, setIsMobile] = useState(
    () => typeof window !== 'undefined' && window.innerWidth < 640,
  );
  const [busyAction, setBusyAction] = useState<'html' | 'zip' | 'preview' | 'push' | 'connect' | 'disconnect' | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);

  const [ghStatus, setGhStatus] = useState<GitHubStatus | null>(null);
  const [ghLoadingStatus, setGhLoadingStatus] = useState(false);
  const [repos, setRepos] = useState<GitHubRepo[]>([]);
  const [reposLoading, setReposLoading] = useState(false);

  const [repoMode, setRepoMode] = useState<'new' | 'existing'>('new');
  const [newRepoName, setNewRepoName] = useState('');
  const [newRepoPrivate, setNewRepoPrivate] = useState(true);
  const [selectedRepoFullName, setSelectedRepoFullName] = useState('');
  const [branch, setBranch] = useState('main');
  const [commitMessage, setCommitMessage] = useState('');
  const [pushResult, setPushResult] = useState<GitHubPushResult | null>(null);
  const [plan, setPlan] = useState<ExportPlan | null>(null);
  const [copiedCallback, setCopiedCallback] = useState(false);

  // The overview belongs to one repository, branch and version.
  useEffect(() => setPlan(null), [open, repoMode, selectedRepoFullName, branch, activeSnap?.id]);

  const popupRef = useRef<Window | null>(null);
  const pollTimerRef = useRef<number | null>(null);

  const projectSlug = useMemo(() => slugifyProjectName(projectTitle), [projectTitle]);
  const hasExportableTarget = Boolean(activeSnap || liveHtml);

  useEffect(() => {
    const update = () => setIsMobile(window.innerWidth < 640);
    window.addEventListener('resize', update);
    return () => window.removeEventListener('resize', update);
  }, []);

  // On a phone the bottom sheet does this itself.
  useBackToClose(open && !isMobile, onClose);

  const stopPolling = useCallback(() => {
    if (pollTimerRef.current !== null) {
      window.clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  }, []);

  const keepLoadedBody = useCallback((snapshotId: string, body: VersionBody) => {
    useStore.setState(state => withLoadedBody(state, snapshotId, body));
  }, []);

  const fetchRepos = useCallback(async () => {
    setReposLoading(true);
    try {
      const resp = await fetchWithIdToken('/api/github/repos', { credentials: 'include' });
      if (!resp.ok) {
        setRepos([]);
        return;
      }
      const json = (await resp.json()) as { ok?: boolean; data?: GitHubRepo[] };
      if (json.ok && Array.isArray(json.data)) {
        setRepos(json.data);
        setSelectedRepoFullName(prev => {
          if (prev && json.data!.some(r => r.fullName === prev)) return prev;
          return json.data![0]?.fullName ?? '';
        });
      }
    } catch {
      setRepos([]);
    } finally {
      setReposLoading(false);
    }
  }, []);

  const fetchStatus = useCallback(async () => {
    if (!online) return;
    setGhLoadingStatus(true);
    try {
      const resp = await fetchWithIdToken('/api/github/status', { credentials: 'include' });
      if (!resp.ok) {
        setGhStatus(null);
        return;
      }
      const raw: unknown = await resp.json();
      const parsed = GitHubStatusSchema.safeParse(raw);
      if (parsed.success) {
        setGhStatus(parsed.data);
        if (parsed.data.connected) {
          void fetchRepos();
        } else {
          setRepos([]);
        }
      }
    } catch {
      setGhStatus(null);
    } finally {
      setGhLoadingStatus(false);
    }
  }, [online, fetchRepos]);

  useEffect(() => {
    if (!open) {
      stopPolling();
      return;
    }
    setExportError(null);
    setPushResult(null);
    setNewRepoName(prev => prev || projectSlug);
    setCommitMessage(`Export z VORKEI (v${activeSnap?.v ?? 1})`);
    void fetchStatus();
  }, [open, projectSlug, activeSnap?.v, fetchStatus, stopPolling]);

  // Listen strictly to same-origin messages from the GitHub OAuth popup window.
  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      if (!popupRef.current || event.source !== popupRef.current) return;

      const data = event.data as { type?: string; error?: string } | null;
      if (data?.type === 'OAUTH_AUTH_SUCCESS') {
        stopPolling();
        popupRef.current = null;
        setBusyAction(null);
        setExportError(null);
        toast('GitHub účet bol pripojený', 'ok');
        void fetchStatus();
      } else if (data?.type === 'OAUTH_AUTH_ERROR') {
        stopPolling();
        popupRef.current = null;
        setBusyAction(null);
        setExportError(data.error || 'Pripojenie ku GitHubu zlyhalo.');
      }
    };
    window.addEventListener('message', onMessage);
    return () => {
      window.removeEventListener('message', onMessage);
      stopPolling();
    };
  }, [fetchStatus, stopPolling, toast]);

  useEffect(() => {
    if (!open || isMobile) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, isMobile, onClose]);

  const handleDownloadHtml = async () => {
    setExportError(null);
    setBusyAction('html');
    try {
      const resolved = await resolveExportSnapshotData({
        projectId,
        snapshot: activeSnap,
        liveHtml,
        vfs,
        onLoadedBody: keepLoadedBody,
      });
      const filename = downloadStandaloneHtml(projectTitle, resolved.html);
      toast(`Stiahnutý súbor ${filename}`, 'ok');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Export HTML zlyhal.';
      setExportError(msg);
    } finally {
      setBusyAction(null);
    }
  };

  const handleDownloadZip = async () => {
    setExportError(null);
    setBusyAction('zip');
    try {
      const resolved = await resolveExportSnapshotData({
        projectId,
        snapshot: activeSnap,
        liveHtml,
        vfs,
        onLoadedBody: keepLoadedBody,
      });
      const filename = await downloadProjectZip(projectTitle, resolved.files, {
        title: projectTitle,
        version: resolved.version,
        kind: resolved.kind,
      });
      toast(`Stiahnutý archív ${filename}`, 'ok');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Export ZIP archívu zlyhal.';
      setExportError(msg);
    } finally {
      setBusyAction(null);
    }
  };

  const handleConnectGitHub = async () => {
    setExportError(null);
    setPushResult(null);
    setBusyAction('connect');
    try {
      const resp = await fetchWithIdToken('/api/github/url', { credentials: 'include' });
      if (!resp.ok) {
        let msg = 'Nepodarilo sa spustiť pripojenie ku GitHubu.';
        try {
          const parsedErr = ApiErrorResponseSchema.safeParse(await resp.json());
          if (parsedErr.success) msg = parsedErr.data.message;
        } catch {
          /* fallback message */
        }
        setExportError(msg);
        setBusyAction(null);
        return;
      }

      const { url } = (await resp.json()) as { url: string };
      const popup = window.open(url, 'github_oauth_popup', 'width=600,height=700');
      if (!popup) {
        setBusyAction(null);
        setExportError('Prehliadač zablokoval vyskakovacie okno. Povoľ pop-up okná pre túto stránku.');
        return;
      }

      popupRef.current = popup;
      stopPolling();
      pollTimerRef.current = window.setInterval(() => {
        if (!popup.closed) return;
        stopPolling();
        popupRef.current = null;
        setBusyAction(null);
        void fetchStatus();
      }, 500);
    } catch {
      setBusyAction(null);
      setExportError('Spojenie so serverom pri štarte GitHub OAuth zlyhalo.');
    }
  };

  const handleDisconnectGitHub = async () => {
    setExportError(null);
    setPushResult(null);
    setBusyAction('disconnect');
    try {
      const resp = await fetchWithIdToken('/api/github/disconnect', {
        method: 'POST',
        credentials: 'include',
      });
      if (!resp.ok) throw new Error('disconnect failed');
      setRepos([]);
      setSelectedRepoFullName('');
      await fetchStatus();
      toast('GitHub účet bol odpojený', 'ok');
    } catch {
      setExportError('Odpojenie ku GitHubu sa nepodarilo.');
    } finally {
      setBusyAction(null);
    }
  };

  const sendToGitHub = async (route: 'preview' | 'push', files: ExportPlan['files'], extra: object = {}) => {
    let target: { mode: 'new' | 'existing'; owner?: string; repo: string };
    if (repoMode === 'existing') {
      const found = repos.find(r => r.fullName === selectedRepoFullName);
      if (!found) throw new Error('Vyber cieľový repozitár zo zoznamu.');
      target = { mode: 'existing', owner: found.owner, repo: found.name };
    } else {
      target = { mode: 'new', repo: newRepoName.trim() };
      if (!target.repo) throw new Error('Zadaj názov nového repozitára.');
    }
    const version = activeSnap?.v ?? 1;
    const resp = await fetchWithIdToken(`/api/github/${route}`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ...target,
        isPrivate: newRepoPrivate,
        description: `${projectTitle}, exportované z VORKEI (v${version})`.slice(0, 250),
        branch: branch.trim() || 'main',
        commitMessage: commitMessage.trim() || `Export z VORKEI (v${version})`,
        files,
        ...extra,
      }),
    });
    const raw: unknown = await resp.json();
    if (!resp.ok) {
      if (resp.status === 401) void fetchStatus();
      if (resp.status === 409) setPlan(null);
      const parsedErr = ApiErrorResponseSchema.safeParse(raw);
      throw new Error(parsedErr.success ? parsedErr.data.message : 'Export do GitHubu zlyhal.');
    }
    return (raw as { data?: unknown }).data;
  };

  const runGitHub = async (action: 'preview' | 'push', work: () => Promise<void>) => {
    setExportError(null);
    setPushResult(null);
    if (!online) {
      setExportError('Pre nahratie na GitHub je potrebné internetové pripojenie.');
      return;
    }
    setBusyAction(action);
    try {
      await work();
    } catch (err) {
      setExportError(err instanceof Error ? err.message : 'Export do GitHubu zlyhal.');
    } finally {
      setBusyAction(null);
    }
  };

  const buildGitHubFiles = async () => {
    const resolved = await resolveExportSnapshotData({
      projectId,
      snapshot: activeSnap,
      liveHtml,
      vfs,
      onLoadedBody: keepLoadedBody,
    });
    const files = buildCleanProjectBundle(resolved.files, {
      title: projectTitle,
      version: resolved.version,
      kind: resolved.kind,
      exportedAt: null,
    });
    const own = new Set(resolved.files.map(file => file.name));
    return { files, generated: files.map(file => file.path).filter(path => !own.has(path)) };
  };

  const push = async (files: ExportPlan['files'], extra?: object) => {
    const parsed = GitHubPushResultSchema.safeParse(await sendToGitHub('push', files, extra));
    if (!parsed.success) throw new Error('Server vrátil neočakávanú odpoveď po nahratí na GitHub.');
    setPlan(null);
    setPushResult(parsed.data);
    toast(`Nahraté do ${parsed.data.repoFullName}`, 'ok');
  };

  const handleShowChanges = () =>
    runGitHub('preview', async () => {
      const { files, generated } = await buildGitHubFiles();
      const parsed = GitHubPreviewSchema.safeParse(await sendToGitHub('preview', files));
      if (!parsed.success) throw new Error('Server vrátil neočakávaný prehľad zmien.');
      // README of the person must not disappear under the one VORKEI adds to every export.
      const skipped = parsed.data.changed.filter(file => file.foreign && generated.includes(file.path));
      setPlan({ preview: parsed.data, files, skipped: new Set(skipped.map(file => file.path)) });
    });

  const handlePushGitHub = () =>
    runGitHub('push', async () => {
      if (repoMode === 'new') {
        await push((await buildGitHubFiles()).files);
        void fetchRepos();
      } else if (plan) {
        await push(
          plan.files.filter(file => !plan.skipped.has(file.path)),
          {
            expectedHead: plan.preview.head,
            deletions: plan.preview.deleted.filter(path => !plan.skipped.has(path)),
          },
        );
      }
    });

  const toggleFile = (path: string) =>
    setPlan(current => {
      if (!current) return current;
      const skipped = new Set(current.skipped);
      if (!skipped.delete(path)) skipped.add(path);
      return { ...current, skipped };
    });

  const fallbackCallbackUrl =
    typeof window !== 'undefined' ? `${window.location.origin}/auth/callback` : '/auth/callback';
  const callbackUrl = ghStatus?.callbackUrl || fallbackCallbackUrl;

  const handleCopyCallback = async () => {
    try {
      await navigator.clipboard.writeText(callbackUrl);
      setCopiedCallback(true);
      window.setTimeout(() => setCopiedCallback(false), 2000);
    } catch {
      /* ignore clipboard denial */
    }
  };

  const body = (
    <div className="space-y-5">
      {/* Project summary */}
      <div className="rounded-[14px] border border-[var(--border)] bg-[var(--surface)] px-3.5 py-2.5 flex items-center justify-between gap-2 text-[12px]">
        <div className="min-w-0">
          <div className="font-semibold text-[var(--text)] truncate">{projectTitle}</div>
          <div className="font-mono text-[11px] text-[var(--muted)] truncate">
            {projectSlug} · v{activeSnap?.v ?? 1}
          </div>
        </div>
        {!online && (
          <span className="text-[11px] font-medium text-[var(--amber)] shrink-0">Offline režim</span>
        )}
      </div>

      {exportError && (
        <div
          role="alert"
          className="rounded-[14px] border border-[var(--danger)]/35 bg-[var(--danger-soft)] px-3.5 py-2.5 text-[12px] text-[var(--text)] flex items-start gap-2"
        >
          <AlertCircle className="w-4 h-4 text-[var(--danger)] shrink-0 mt-0.5" aria-hidden="true" />
          <span className="leading-relaxed">{exportError}</span>
        </div>
      )}

      {/* Section 1: Local downloads (HTML & ZIP) */}
      <section className="space-y-2.5">
        <h3 className="text-[11px] font-semibold uppercase tracking-wider text-[var(--muted)] flex items-center gap-1.5">
          <Download className="w-3.5 h-3.5" aria-hidden="true" />
          Lokálne stiahnutie
        </h3>

        {!hasExportableTarget ? (
          <p className="text-[12.5px] text-[var(--muted)] rounded-[14px] border border-[var(--border)] bg-[var(--surface)] p-3">
            Najprv vygeneruj aspoň jednu verziu aplikácie, aby ju bolo možné exportovať.
          </p>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <button
              type="button"
              disabled={busyAction !== null}
              onClick={() => void handleDownloadHtml()}
              className="min-h-[48px] px-3.5 py-2.5 rounded-[14px] border border-[var(--border)] bg-[var(--surface)] hover:bg-[var(--surface-elevated)] disabled:opacity-50 text-left flex items-center gap-3 transition-colors"
            >
              {busyAction === 'html' ? (
                <Loader2 className="w-4 h-4 text-[var(--accent)] animate-spin shrink-0" aria-hidden="true" />
              ) : (
                <FileCode2 className="w-4 h-4 text-[var(--accent)] shrink-0" aria-hidden="true" />
              )}
              <div className="min-w-0">
                <div className="text-[13px] font-medium text-[var(--text)]">Samostatný HTML</div>
                <div className="text-[11px] font-mono text-[var(--muted)] truncate">
                  {projectSlug}.html
                </div>
              </div>
            </button>

            <button
              type="button"
              disabled={busyAction !== null}
              onClick={() => void handleDownloadZip()}
              className="min-h-[48px] px-3.5 py-2.5 rounded-[14px] border border-[var(--accent)]/35 bg-[var(--accent-soft)] hover:brightness-110 disabled:opacity-50 text-left flex items-center gap-3 transition"
            >
              {busyAction === 'zip' ? (
                <Loader2 className="w-4 h-4 text-[var(--accent)] animate-spin shrink-0" aria-hidden="true" />
              ) : (
                <FolderArchive className="w-4 h-4 text-[var(--accent)] shrink-0" aria-hidden="true" />
              )}
              <div className="min-w-0">
                <div className="text-[13px] font-medium text-[var(--text)]">ZIP archív projektu</div>
                <div className="text-[11px] font-mono text-[var(--muted)] truncate">
                  {projectSlug}.zip
                </div>
              </div>
            </button>
          </div>
        )}
      </section>

      {/* Section 2: GitHub OAuth 2.0 Export */}
      <section className="space-y-3 pt-3 border-t border-[var(--border)]">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-[11px] font-semibold uppercase tracking-wider text-[var(--muted)] flex items-center gap-1.5">
            <Github className="w-3.5 h-3.5" aria-hidden="true" />
            Nahrať na GitHub
          </h3>
          {ghStatus?.connected && ghStatus.user && (
            <button
              type="button"
              disabled={busyAction !== null}
              onClick={() => void handleDisconnectGitHub()}
              className="min-h-[32px] px-2.5 rounded-[999px] text-[11px] text-[var(--muted)] hover:text-[var(--danger)] hover:bg-[var(--danger-soft)] inline-flex items-center gap-1 transition-colors"
            >
              <LogOut className="w-3 h-3" aria-hidden="true" />
              Odpojiť
            </button>
          )}
        </div>

        {!online ? (
          <p className="text-[12.5px] text-[var(--muted)] rounded-[14px] border border-[var(--border)] bg-[var(--surface)] p-3">
            GitHub export vyžaduje pripojenie na internet. Lokálny export HTML a ZIP pre už načítanú verziu zostáva dostupný.
          </p>
        ) : ghLoadingStatus && !ghStatus ? (
          <div className="flex items-center gap-2 text-[12.5px] text-[var(--muted)] py-2">
            <Loader2 className="w-4 h-4 animate-spin text-[var(--accent)]" aria-hidden="true" />
            Overujem stav GitHub pripojenia…
          </div>
        ) : ghStatus && !ghStatus.configured ? (
          <div className="rounded-[14px] border border-[var(--amber)]/30 bg-[var(--amber-soft)] p-3.5 space-y-2.5 text-[12px] text-[var(--text)] leading-relaxed">
            <div className="font-semibold text-[var(--amber)]">
              GitHub OAuth zatiaľ nie je nakonfigurovaný
            </div>
            <p className="text-[var(--text)]/85">
              V nastaveniach GitHub OAuth aplikácie zaregistruj túto Callback URL a doplň{' '}
              <code className="font-mono text-[var(--text)]">GITHUB_CLIENT_ID</code> a{' '}
              <code className="font-mono text-[var(--text)]">GITHUB_CLIENT_SECRET</code> do{' '}
              <strong>Settings &gt; Secrets</strong>.
            </p>
            <div className="flex items-center gap-1.5 rounded-[12px] vk-terminal px-2.5 py-1.5">
              <code className="font-mono text-[11px] text-[var(--text)]/90 truncate flex-1">
                {callbackUrl}
              </code>
              <button
                type="button"
                onClick={() => void handleCopyCallback()}
                aria-label="Kopírovať Callback URL"
                className="min-w-[36px] min-h-[36px] rounded-[999px] flex items-center justify-center text-[var(--muted)] hover:text-[var(--text)] hover:bg-white/[0.08] shrink-0 transition-colors"
              >
                {copiedCallback ? (
                  <Check className="w-3.5 h-3.5 text-[var(--accent)]" aria-hidden="true" />
                ) : (
                  <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                )}
              </button>
            </div>
          </div>
        ) : !ghStatus?.connected ? (
          <div className="space-y-2.5">
            <p className="text-[12.5px] text-[var(--muted)] leading-relaxed">
              Pripoj svoj GitHub účet cez bezpečné OAuth okno a nahraj vyčistený projekt priamo do nového alebo existujúceho repozitára.
            </p>
            <button
              type="button"
              disabled={busyAction !== null || !hasExportableTarget}
              onClick={() => void handleConnectGitHub()}
              className="w-full min-h-[44px] px-4 rounded-[999px] bg-[var(--text)] hover:opacity-90 disabled:opacity-50 text-[var(--bg-canvas)] text-[13px] font-semibold flex items-center justify-center gap-2 transition"
            >
              {busyAction === 'connect' ? (
                <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
              ) : (
                <Github className="w-4 h-4" aria-hidden="true" />
              )}
              <span>{busyAction === 'connect' ? 'Čakám na prihlásenie…' : 'Pripojiť GitHub účet'}</span>
            </button>
          </div>
        ) : (
          <div className="space-y-3">
            {/* Connected user badge */}
            {ghStatus.user && (
              <div className="flex items-center gap-2.5 px-3 py-2 rounded-[14px] border border-[var(--border)] bg-[var(--surface)]">
                {isSafeHttpsUrl(ghStatus.user.avatarUrl) ? (
                  <img
                    src={ghStatus.user.avatarUrl}
                    alt={ghStatus.user.login}
                    className="w-6 h-6 rounded-full border border-[var(--border-strong)]"
                  />
                ) : (
                  <Github className="w-4 h-4 text-[var(--accent)]" aria-hidden="true" />
                )}
                <div className="min-w-0 text-[12px]">
                  <span className="text-[var(--text)] font-medium">@{ghStatus.user.login}</span>
                  {ghStatus.user.name && (
                    <span className="text-[var(--muted)]"> · {ghStatus.user.name}</span>
                  )}
                </div>
              </div>
            )}

            {/* Mode toggle */}
            <div className="grid grid-cols-2 gap-1 p-1 rounded-[999px] bg-[var(--surface)] border border-[var(--border)]">
              <button
                type="button"
                onClick={() => setRepoMode('new')}
                className={`min-h-[38px] rounded-[999px] text-[12px] font-medium transition-colors ${
                  repoMode === 'new'
                    ? 'bg-[var(--surface-elevated)] text-[var(--text)] shadow-sm'
                    : 'text-[var(--muted)] hover:text-[var(--text)]'
                }`}
              >
                Nový repozitár
              </button>
              <button
                type="button"
                onClick={() => {
                  setRepoMode('existing');
                  const found = repos.find(r => r.fullName === selectedRepoFullName);
                  if (found) setBranch(found.defaultBranch);
                }}
                className={`min-h-[38px] rounded-[999px] text-[12px] font-medium transition-colors ${
                  repoMode === 'existing'
                    ? 'bg-[var(--surface-elevated)] text-[var(--text)] shadow-sm'
                    : 'text-[var(--muted)] hover:text-[var(--text)]'
                }`}
              >
                Existujúci repozitár
              </button>
            </div>

            {repoMode === 'new' ? (
              <div className="space-y-2.5">
                <label className="block space-y-1">
                  <span className="text-[11.5px] font-medium text-[var(--muted)]">
                    Názov nového repozitára
                  </span>
                  <input
                    type="text"
                    value={newRepoName}
                    onChange={e => setNewRepoName(e.target.value)}
                    placeholder={projectSlug}
                    className="w-full min-h-[44px] px-3.5 rounded-[14px] border border-[var(--border)] bg-[var(--surface)] text-[13px] font-mono text-[var(--text)] placeholder:text-[var(--dim)] focus:outline-none focus:border-[var(--accent)]/60"
                  />
                </label>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    aria-pressed={newRepoPrivate}
                    onClick={() => setNewRepoPrivate(true)}
                    className={`flex-1 min-h-[40px] px-3 rounded-[999px] border text-[12px] font-medium flex items-center justify-center gap-1.5 transition-colors ${
                      newRepoPrivate
                        ? 'border-[var(--accent)]/45 bg-[var(--accent-soft)] text-[var(--text)]'
                        : 'border-[var(--border)] bg-[var(--surface)] text-[var(--muted)] hover:text-[var(--text)]'
                    }`}
                  >
                    <Lock className="w-3.5 h-3.5" aria-hidden="true" />
                    Súkromný
                  </button>
                  <button
                    type="button"
                    aria-pressed={!newRepoPrivate}
                    onClick={() => setNewRepoPrivate(false)}
                    className={`flex-1 min-h-[40px] px-3 rounded-[999px] border text-[12px] font-medium flex items-center justify-center gap-1.5 transition-colors ${
                      !newRepoPrivate
                        ? 'border-[var(--accent)]/45 bg-[var(--accent-soft)] text-[var(--text)]'
                        : 'border-[var(--border)] bg-[var(--surface)] text-[var(--muted)] hover:text-[var(--text)]'
                    }`}
                  >
                    <Globe className="w-3.5 h-3.5" aria-hidden="true" />
                    Verejný
                  </button>
                </div>
              </div>
            ) : (
              <label className="block space-y-1">
                <span className="text-[11.5px] font-medium text-[var(--muted)]">
                  Vyber existujúci repozitár
                </span>
                {reposLoading ? (
                  <div className="min-h-[44px] px-3.5 rounded-[14px] border border-[var(--border)] bg-[var(--surface)] text-[12.5px] text-[var(--muted)] flex items-center gap-2">
                    <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                    Načítavam repozitáre…
                  </div>
                ) : repos.length === 0 ? (
                  <div className="rounded-[14px] border border-[var(--border)] bg-[var(--surface)] px-3.5 py-2.5 text-[12px] text-[var(--muted)]">
                    Nenašli sa žiadne repozitáre. Prepnite na „Nový repozitár“.
                  </div>
                ) : (
                  <select
                    value={selectedRepoFullName}
                    onChange={e => {
                      const next = e.target.value;
                      setSelectedRepoFullName(next);
                      const found = repos.find(r => r.fullName === next);
                      if (found?.defaultBranch) setBranch(found.defaultBranch);
                    }}
                    className="w-full min-h-[44px] px-3.5 rounded-[14px] border border-[var(--border)] bg-[var(--surface)] text-[13px] text-[var(--text)] focus:outline-none focus:border-[var(--accent)]/60"
                  >
                    {repos.map(r => (
                      <option key={r.id} value={r.fullName}>
                        {r.fullName} {r.isPrivate ? '(súkromný)' : '(verejný)'}
                      </option>
                    ))}
                  </select>
                )}
              </label>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <label className="block space-y-1">
                <span className="text-[11.5px] font-medium text-[var(--muted)] flex items-center gap-1">
                  <GitBranch className="w-3 h-3" aria-hidden="true" />
                  Vetva
                </span>
                <input
                  type="text"
                  value={branch}
                  onChange={e => setBranch(e.target.value)}
                  placeholder="main"
                  className="w-full min-h-[44px] px-3.5 rounded-[14px] border border-[var(--border)] bg-[var(--surface)] text-[13px] font-mono text-[var(--text)] placeholder:text-[var(--dim)] focus:outline-none focus:border-[var(--accent)]/60"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-[11.5px] font-medium text-[var(--muted)]">
                  Commit správa
                </span>
                <input
                  type="text"
                  value={commitMessage}
                  onChange={e => setCommitMessage(e.target.value)}
                  placeholder="Export z VORKEI"
                  maxLength={200}
                  className="w-full min-h-[44px] px-3.5 rounded-[14px] border border-[var(--border)] bg-[var(--surface)] text-[13px] text-[var(--text)] placeholder:text-[var(--dim)] focus:outline-none focus:border-[var(--accent)]/60"
                />
              </label>
            </div>

            {plan && <GitHubChanges plan={plan} onToggle={toggleFile} />}

            <button
              type="button"
              disabled={busyAction !== null || !hasExportableTarget || (plan !== null && isNothingToExport(plan))}
              onClick={() => void (repoMode === 'existing' && !plan ? handleShowChanges() : handlePushGitHub())}
              className="w-full min-h-[44px] px-4 rounded-[999px] bg-[var(--accent)] hover:brightness-110 disabled:opacity-50 text-[var(--accent-ink)] text-[13px] font-semibold flex items-center justify-center gap-2 transition"
            >
              {busyAction === 'push' || busyAction === 'preview' ? (
                <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
              ) : (
                <Github className="w-4 h-4" aria-hidden="true" />
              )}
              <span>
                {busyAction === 'push'
                  ? 'Nahrávam súbory…'
                  : busyAction === 'preview'
                    ? 'Porovnávam s repozitárom…'
                    : repoMode === 'new'
                      ? 'Nahrať do GitHubu'
                      : plan
                        ? 'Nahrať tieto zmeny'
                        : 'Pozrieť zmeny'}
              </span>
            </button>

            {pushResult && (
              <div className="rounded-[14px] border border-[var(--accent)]/35 bg-[var(--accent-soft)] p-3.5 space-y-2 text-[12px] text-[var(--text)]">
                <div className="flex items-center gap-2 font-semibold text-[var(--text)]">
                  <CheckCircle2 className="w-4 h-4 text-[var(--accent)] shrink-0" aria-hidden="true" />
                  <span>
                    {pushResult.createdRepo
                      ? `Vytvorený repozitár ${pushResult.repoFullName}`
                      : `Nahraté do ${pushResult.repoFullName}`}
                  </span>
                </div>
                <p className="text-[var(--muted)]">
                  Vetva <code className="font-mono text-[var(--text)]">{pushResult.branch}</code> ·{' '}
                  {pushResult.fileCount} súborov · commit{' '}
                  <code className="font-mono text-[var(--text)]">{pushResult.commitSha.slice(0, 7)}</code>
                </p>
                <div className="flex flex-wrap items-center gap-3 pt-0.5">
                  {isSafeHttpsUrl(pushResult.repoUrl) && (
                    <a
                      href={pushResult.repoUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-[var(--accent)] hover:underline font-medium"
                    >
                      Otvoriť repozitár
                      <ExternalLink className="w-3 h-3" aria-hidden="true" />
                    </a>
                  )}
                  {isSafeHttpsUrl(pushResult.commitUrl) && (
                    <a
                      href={pushResult.commitUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-[var(--muted)] hover:text-[var(--text)] hover:underline"
                    >
                      Zobraziť commit
                      <ExternalLink className="w-3 h-3" aria-hidden="true" />
                    </a>
                  )}
                </div>
              </div>
            )}
          </div>
        )}
      </section>
    </div>
  );

  if (!open) return null;

  if (isMobile) {
    return (
      <MobileBottomSheet open={open} onClose={onClose} title="Exportovať projekt">
        {body}
      </MobileBottomSheet>
    );
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/65 backdrop-blur-[4px]"
      role="dialog"
      aria-modal="true"
      aria-label="Exportovať projekt"
      onClick={onClose}
    >
      <div
        className="w-full max-w-[520px] max-h-[88dvh] flex flex-col rounded-[22px] vk-glass overflow-hidden"
        onClick={e => e.stopPropagation()}
      >
        <div className="px-5 py-3.5 border-b border-[var(--border)] flex items-center justify-between gap-3 shrink-0">
          <h2 className="text-[15px] font-semibold text-[var(--text)]">Exportovať projekt</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Zavrieť export"
            className="vk-circle-btn shrink-0"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>
        <div className="flex-1 overflow-y-auto vk-scroll-clean p-5">{body}</div>
      </div>
    </div>
  );
}

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  Check,
  Copy,
  ExternalLink,
  FileCode2,
  FolderArchive,
  Github,
  Globe,
  Loader2,
  Lock,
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
import type { VersionBody } from '../services/persistence/versionBody';
import { useStore, withLoadedBody } from '../stores/useAppStore';
import { GitHubChanges, isNothingToExport, type ExportPlan } from './GitHubChanges';
import { Button, Card, Dialog, IconButton, Input, Notice, Select } from './ui';

const EXTERNAL = <ExternalLink className="w-3 h-3" aria-hidden="true" />;

function Download({ icon, busy, disabled, title, file, onClick }: {
  icon: ReactNode;
  busy: boolean;
  disabled: boolean;
  title: string;
  file: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className="min-h-14 px-4 py-2 rounded-md border border-line bg-surface hover:border-line-strong disabled:opacity-45 text-left flex items-center gap-3 [&>svg]:w-4 [&>svg]:h-4 [&>svg]:shrink-0 [&>svg]:text-muted"
    >
      {busy ? <Loader2 className="animate-spin" aria-hidden="true" /> : icon}
      <span className="min-w-0">
        <span className="block text-ui font-medium">{title}</span>
        <span className="block text-caption text-muted truncate">{file}</span>
      </span>
    </button>
  );
}

/** One of two; the chosen one is pressed in. */
function Choice({ pressed, icon, onClick, children }: { pressed: boolean; icon?: ReactNode; onClick: () => void; children: string }) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      onClick={onClick}
      className={`flex-1 min-h-9 px-3 rounded-pill border text-ui font-medium inline-flex items-center justify-center gap-2 [&>svg]:w-4 [&>svg]:h-4 ${
        pressed ? 'border-accent bg-accent-soft text-ink' : 'border-line-strong text-muted hover:text-ink'
      }`}
    >
      {icon}
      {children}
    </button>
  );
}

const LABEL = 'block space-y-1 text-ui text-muted';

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
        if (resp.status === 401) {
          // The server has just dropped the connection, so the only way on is to connect again.
          setGhStatus(status => status && { ...status, connected: false });
          setExportError('GitHub už tento prístup neprijíma. Pripoj účet znova.');
        }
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

  const working = busyAction !== null;

  let github: ReactNode;
  if (!online) {
    github = <Notice tone="offline">Nahratie na GitHub potrebuje internet. Stiahnutie funguje aj bez neho.</Notice>;
  } else if (ghLoadingStatus && !ghStatus) {
    github = (
      <p role="status" className="text-ui text-muted animate-breathe">
        Overujem stav GitHub pripojenia…
      </p>
    );
  } else if (ghStatus && !ghStatus.configured) {
    github = (
      <Notice tone="warn">
        <strong className="font-semibold">GitHub zatiaľ nie je nastavený.</strong> Správca servera musí v GitHub OAuth
        aplikácii zaregistrovať túto adresu a doplniť <code className="font-mono">GITHUB_CLIENT_ID</code> a{' '}
        <code className="font-mono">GITHUB_CLIENT_SECRET</code>.
        <span className="mt-2 flex items-center gap-2 rounded-sm bg-code pl-3">
          <code className="font-mono text-caption truncate flex-1">{callbackUrl}</code>
          <IconButton label="Kopírovať adresu" onClick={() => void handleCopyCallback()}>
            {copiedCallback ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
          </IconButton>
        </span>
      </Notice>
    );
  } else if (!ghStatus?.connected) {
    github = (
      <>
        <p className="text-ui text-muted">Pripoj svoj účet a nahraj projekt do nového alebo existujúceho repozitára.</p>
        <Button
          className="w-full"
          busy={busyAction === 'connect'}
          disabled={working || !hasExportableTarget}
          icon={<Github className="w-4 h-4" aria-hidden="true" />}
          onClick={() => void handleConnectGitHub()}
        >
          {busyAction === 'connect' ? 'Čakám na prihlásenie…' : 'Pripojiť GitHub účet'}
        </Button>
      </>
    );
  } else {
    github = (
      <>
        {ghStatus.user && (
          <div className="flex items-center gap-3 text-ui">
            {isSafeHttpsUrl(ghStatus.user.avatarUrl) ? (
              <img src={ghStatus.user.avatarUrl} alt="" className="w-8 h-8 rounded-pill" />
            ) : (
              <Github className="w-4 h-4 text-muted" aria-hidden="true" />
            )}
            <span className="min-w-0 flex-1 truncate">
              <span className="font-medium">@{ghStatus.user.login}</span>
              {ghStatus.user.name && <span className="text-muted"> · {ghStatus.user.name}</span>}
            </span>
            <Button variant="ghost" disabled={working} onClick={() => void handleDisconnectGitHub()}>
              Odpojiť
            </Button>
          </div>
        )}

        <div className="flex flex-wrap gap-2">
          <Choice pressed={repoMode === 'new'} onClick={() => setRepoMode('new')}>
            Nový repozitár
          </Choice>
          <Choice
            pressed={repoMode === 'existing'}
            onClick={() => {
              setRepoMode('existing');
              const found = repos.find(r => r.fullName === selectedRepoFullName);
              if (found) setBranch(found.defaultBranch);
            }}
          >
            Existujúci repozitár
          </Choice>
        </div>

        {repoMode === 'new' ? (
          <>
            <label className={LABEL}>
              <span>Názov nového repozitára</span>
              <Input value={newRepoName} onChange={e => setNewRepoName(e.target.value)} placeholder={projectSlug} />
            </label>
            <div className="flex gap-2">
              <Choice pressed={newRepoPrivate} icon={<Lock aria-hidden="true" />} onClick={() => setNewRepoPrivate(true)}>
                Súkromný
              </Choice>
              <Choice pressed={!newRepoPrivate} icon={<Globe aria-hidden="true" />} onClick={() => setNewRepoPrivate(false)}>
                Verejný
              </Choice>
            </div>
          </>
        ) : reposLoading ? (
          <p role="status" className="text-ui text-muted animate-breathe">
            Načítavam repozitáre…
          </p>
        ) : repos.length === 0 ? (
          <p className="text-ui text-muted">Nenašli sa žiadne repozitáre. Prepni na „Nový repozitár“.</p>
        ) : (
          <label className={LABEL}>
            <span>Vyber existujúci repozitár</span>
            <Select
              value={selectedRepoFullName}
              onChange={e => {
                const next = e.target.value;
                setSelectedRepoFullName(next);
                const found = repos.find(r => r.fullName === next);
                if (found?.defaultBranch) setBranch(found.defaultBranch);
              }}
            >
              {repos.map(r => (
                <option key={r.id} value={r.fullName}>
                  {r.fullName} {r.isPrivate ? '(súkromný)' : '(verejný)'}
                </option>
              ))}
            </Select>
          </label>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <label className={LABEL}>
            <span>Vetva</span>
            <Input value={branch} onChange={e => setBranch(e.target.value)} placeholder="main" />
          </label>
          <label className={LABEL}>
            <span>Commit správa</span>
            <Input
              value={commitMessage}
              onChange={e => setCommitMessage(e.target.value)}
              placeholder="Export z VORKEI"
              maxLength={200}
            />
          </label>
        </div>

        {plan && <GitHubChanges plan={plan} onToggle={toggleFile} />}

        <Button
          variant="primary"
          size="md"
          className="w-full"
          busy={busyAction === 'push' || busyAction === 'preview'}
          disabled={working || !hasExportableTarget || (plan !== null && isNothingToExport(plan))}
          onClick={() => void (repoMode === 'existing' && !plan ? handleShowChanges() : handlePushGitHub())}
        >
          {busyAction === 'push'
            ? 'Nahrávam súbory…'
            : busyAction === 'preview'
              ? 'Porovnávam s repozitárom…'
              : repoMode === 'new'
                ? 'Nahrať do GitHubu'
                : plan
                  ? 'Nahrať tieto zmeny'
                  : 'Pozrieť zmeny'}
        </Button>

        {pushResult && (
          <Notice tone="ok" role="status">
            <strong className="font-semibold">
              {pushResult.createdRepo
                ? `Vytvorený repozitár ${pushResult.repoFullName}`
                : `Nahraté do ${pushResult.repoFullName}`}
            </strong>
            <p className="text-muted">
              Vetva <code className="font-mono text-ink">{pushResult.branch}</code> · {pushResult.fileCount} súborov ·
              commit <code className="font-mono text-ink">{pushResult.commitSha.slice(0, 7)}</code>
            </p>
            <p className="flex flex-wrap gap-x-4">
              {isSafeHttpsUrl(pushResult.repoUrl) && (
                <a
                  href={pushResult.repoUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="min-h-11 inline-flex items-center gap-1 font-medium underline"
                >
                  Otvoriť repozitár
                  {EXTERNAL}
                </a>
              )}
              {isSafeHttpsUrl(pushResult.commitUrl) && (
                <a
                  href={pushResult.commitUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="min-h-11 inline-flex items-center gap-1 underline"
                >
                  Zobraziť commit
                  {EXTERNAL}
                </a>
              )}
            </p>
          </Notice>
        )}
      </>
    );
  }

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Exportovať projekt"
      description={`${projectTitle}, verzia ${activeSnap?.v ?? 1}`}
      closeLabel="Zavrieť export"
    >
      <div className="space-y-6">
        {exportError && (
          <Notice tone="error" role="alert">
            {exportError}
          </Notice>
        )}

        <section className="space-y-3">
          <h3 className="text-ui font-semibold">Stiahnuť</h3>
          {hasExportableTarget ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <Download
                title="Samostatný HTML"
                file={`${projectSlug}.html`}
                icon={<FileCode2 aria-hidden="true" />}
                busy={busyAction === 'html'}
                disabled={working}
                onClick={() => void handleDownloadHtml()}
              />
              <Download
                title="ZIP archív projektu"
                file={`${projectSlug}.zip`}
                icon={<FolderArchive aria-hidden="true" />}
                busy={busyAction === 'zip'}
                disabled={working}
                onClick={() => void handleDownloadZip()}
              />
            </div>
          ) : (
            <Card className="p-4 text-ui text-muted">Najprv vytvor aspoň jednu verziu aplikácie.</Card>
          )}
        </section>

        <section className="space-y-3">
          <h3 className="text-ui font-semibold">Nahrať na GitHub</h3>
          {github}
        </section>
      </div>
    </Dialog>
  );
}

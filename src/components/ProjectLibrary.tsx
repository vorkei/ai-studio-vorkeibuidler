import { useCallback, useEffect, useMemo, useState } from 'react';
import { FolderOpen, Trash2, X } from 'lucide-react';
import { fuzzyFilterItems } from '../features/editor/fuzzy';
import { formatRelativeTime } from '../lib/utils';
import type { FirestoreCursor } from '../services/persistence/cloudStore';
import {
  clearCurrentAccountData,
  loadProjects,
  persistenceScope,
  type StoredProject,
} from '../services/persistence/db';
import {
  clearAllRecoveryForCurrentScope,
  listRecoveryEntriesForCurrentScope,
  type Recovery,
} from '../services/persistence/recovery';
import {
  listDeletedElsewhere,
  loadAccountProjects,
  removeLocalProject,
} from '../services/persistence/projectStore';
import { PROJECTS_PATH } from '../lib/navigation';
import { openLocalWorkspace } from '../services/projects/workspace';
import { useStore } from '../stores/useAppStore';
import { Button, Dialog, EmptyState, IconButton, Input, Notice, Skeleton } from './ui';

interface ProjectLibraryProps {
  onClose: () => void;
}

export function ProjectLibrary({ onClose }: ProjectLibraryProps) {
  const [projects, setProjects] = useState<StoredProject[]>([]);
  const [journals, setJournals] = useState<Recovery[]>([]);
  const [deletedElsewhere, setDeletedElsewhere] = useState<StoredProject[]>([]);
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(false);
  const [cloudFailed, setCloudFailed] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [cursor, setCursor] = useState<FirestoreCursor | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [confirmWipe, setConfirmWipe] = useState(false);
  const scope = persistenceScope();
  const { kind: scopeKind, userId } = scope;

  const refresh = useCallback(() => {
    setJournals(listRecoveryEntriesForCurrentScope());
    void listDeletedElsewhere().then(setDeletedElsewhere);
    if (scopeKind === 'account' && userId) {
      setLoading(true);
      setCloudFailed(false);
      void loadAccountProjects(userId, { pageSize: 15 })
        .then(page => {
          setProjects(page.projects);
          setCursor(page.lastDoc);
          setHasMore(page.hasMore);
        })
        .catch(() => {
          setCursor(null);
          setHasMore(false);
          setCloudFailed(true);
          void loadProjects().then(setProjects);
        })
        .finally(() => setLoading(false));
      return;
    }
    setCursor(null);
    setHasMore(false);
    void loadProjects().then(setProjects);
  }, [scopeKind, userId]);

  const handleLoadMore = () => {
    if (scope.kind !== 'account' || !scope.userId || !cursor || loadingMore) return;
    setLoadingMore(true);
    void loadAccountProjects(scope.userId, { pageSize: 15, cursor })
      .then(page => {
        setProjects(prev => {
          const existing = new Set(prev.map(p => p.id));
          return [...prev, ...page.projects.filter(p => !existing.has(p.id))];
        });
        setCursor(page.lastDoc);
        setHasMore(page.hasMore);
      })
      .catch(() => {
        useStore.getState().toast('Ďalšie projekty sa nepodarilo načítať.', 'warn');
      })
      .finally(() => setLoadingMore(false));
  };

  useEffect(() => {
    refresh();
  }, [refresh]);

  const filteredProjects = useMemo(() => {
    if (!query.trim()) return projects;
    return fuzzyFilterItems(query, projects, item => item.title, 100).map(match => match.item);
  }, [projects, query]);

  const handleOpen = async (id: string) => {
    await openLocalWorkspace(id);
    onClose();
  };

  const handleDeleteProject = async (id: string) => {
    setConfirmDeleteId(null);
    if (await useStore.getState().deleteProject(id)) {
      setProjects(prev => prev.filter(item => item.id !== id));
    }
  };

  /** The copy of a project deleted on another device becomes a project of its own. */
  const handleKeepDeleted = async (id: string) => {
    await openLocalWorkspace(id);
    if (useStore.getState().projectId !== id || !(await useStore.getState().saveLocalCopy())) return;
    await removeLocalProject(id);
    onClose();
  };

  const handleDiscardDeleted = async (id: string) => {
    await removeLocalProject(id);
    if (useStore.getState().projectId === id) {
      useStore.getState().newProject();
      useStore.getState().goHome();
    }
    setDeletedElsewhere(prev => prev.filter(item => item.id !== id));
  };

  const handleWipeCurrentAccount = async () => {
    await clearCurrentAccountData();
    clearAllRecoveryForCurrentScope();
    setConfirmWipe(false);
    useStore.getState().newProject();
    useStore.getState().goHome();
    refresh();
    useStore.getState().toast('Lokálna záloha bola vyčistená', 'ok');
  };

  const LIST = 'divide-y divide-line rounded-lg border border-line bg-surface overflow-hidden';
  const ROW = 'pl-4 pr-3 py-2 flex flex-wrap items-center justify-between gap-x-3 gap-y-1';

  return (
    <Dialog
      open
      onClose={onClose}
      path={PROJECTS_PATH}
      title="Moje projekty"
      closeLabel="Zavrieť zoznam projektov"
      width="lg"
      footer={
        confirmWipe ? (
          <>
            <span className="mr-auto text-ui text-muted">Vymaže projekty uložené v tomto prehliadači.</span>
            <Button onClick={() => setConfirmWipe(false)}>Zrušiť</Button>
            <Button variant="danger" onClick={() => void handleWipeCurrentAccount()}>
              Potvrdiť vyčistenie
            </Button>
          </>
        ) : (
          <Button variant="ghost" className="mr-auto -ml-3" onClick={() => setConfirmWipe(true)}>
            Vyčistiť lokálne zálohy
          </Button>
        )
      }
    >
      <div className="space-y-6">
        <div className="relative">
          <Input
            value={query}
            onChange={e => setQuery(e.target.value)}
            placeholder="Hľadať projekt"
            aria-label="Hľadať projekt"
            className="pr-11"
          />
          {query && (
            <IconButton label="Vymazať vyhľadávanie" className="absolute right-0 inset-y-0 my-auto" onClick={() => setQuery('')}>
              <X aria-hidden="true" />
            </IconButton>
          )}
        </div>

        {cloudFailed && (
          <Notice tone="warn" role="status" actions={<Button onClick={refresh}>Skúsiť znova</Button>}>
            Cloud neodpovedá. Vidíš iba projekty z tohto zariadenia.
          </Notice>
        )}

        <section className="space-y-3">
          <h3 className="text-ui font-semibold">
            Uložené projekty ({filteredProjects.length}
            {!query && hasMore ? '+' : ''})
          </h3>
          {loading ? (
            <div role="status" aria-label="Načítavam projekty" className="space-y-2">
              <Skeleton className="h-14" />
              <Skeleton className="h-14" />
              <Skeleton className="h-14" />
            </div>
          ) : filteredProjects.length === 0 ? (
            <EmptyState
              icon={<FolderOpen aria-hidden="true" />}
              title={query.trim() ? `Pre „${query}“ sa nič nenašlo` : 'Zatiaľ tu nemáš žiadne projekty'}
            />
          ) : (
            <>
              <ul className={LIST}>
                {filteredProjects.map(project => (
                  <li key={project.id} className={ROW}>
                    <div className="min-w-0 flex-1">
                      <div className="text-ui font-medium truncate">{project.title}</div>
                      <div className="text-caption text-muted">{formatRelativeTime(project.updatedAt)}</div>
                    </div>
                    {confirmDeleteId === project.id ? (
                      <div className="flex items-center gap-2">
                        <Button onClick={() => setConfirmDeleteId(null)}>Nechať</Button>
                        <Button variant="danger" onClick={() => void handleDeleteProject(project.id)}>
                          Vymazať
                        </Button>
                      </div>
                    ) : (
                      <div className="flex items-center gap-1">
                        <IconButton
                          label={`Vymazať projekt ${project.title}`}
                          onClick={() => setConfirmDeleteId(project.id)}
                        >
                          <Trash2 aria-hidden="true" />
                        </IconButton>
                        <Button onClick={() => void handleOpen(project.id)}>Otvoriť</Button>
                      </div>
                    )}
                  </li>
                ))}
              </ul>
              {hasMore && !query && (
                <Button className="w-full" busy={loadingMore} disabled={loadingMore} onClick={handleLoadMore}>
                  {loadingMore ? 'Načítavam…' : 'Načítať ďalšie projekty'}
                </Button>
              )}
            </>
          )}
        </section>

        {deletedElsewhere.length > 0 && (
          <section className="space-y-3">
            <h3 className="text-ui font-semibold">Vymazané na inom zariadení ({deletedElsewhere.length})</h3>
            <p className="text-ui text-muted">
              Kópia je už len v tomto prehliadači. Ulož ju ako nový projekt, alebo ju zahoď.
            </p>
            <ul className={LIST}>
              {deletedElsewhere.map(project => (
                <li key={project.id} className={ROW}>
                  <span className="min-w-0 text-ui font-medium truncate">{project.title}</span>
                  <div className="flex items-center gap-2">
                    <Button variant="ghost" onClick={() => void handleDiscardDeleted(project.id)}>
                      Zahodiť
                    </Button>
                    <Button onClick={() => void handleKeepDeleted(project.id)}>Uložiť ako nový projekt</Button>
                  </div>
                </li>
              ))}
            </ul>
          </section>
        )}

        {journals.length > 0 && (
          <section className="space-y-3">
            <h3 className="text-ui font-semibold">Lokálne zálohy ({journals.length})</h3>
            <ul className={LIST}>
              {journals.map(entry => (
                <li key={entry.key} className="px-4 py-3">
                  <div className="flex items-center justify-between gap-3 text-ui">
                    <span className="font-medium truncate">{entry.projectTitle}</span>
                    <span className="text-caption text-muted whitespace-nowrap">{formatRelativeTime(entry.savedAt)}</span>
                  </div>
                  <div className="text-caption text-muted truncate">{entry.promptDraft || '(bez textu)'}</div>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
    </Dialog>
  );
}

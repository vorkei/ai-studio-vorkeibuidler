import { useCallback, useEffect, useMemo, useState } from 'react';
import { FolderOpen, Loader2, Search, ShieldCheck, Trash2, X } from 'lucide-react';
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
import { PROJECTS_PATH, useBackToClose } from '../lib/navigation';
import { openLocalWorkspace } from '../services/projects/workspace';
import { useStore } from '../stores/useAppStore';

interface ProjectLibraryProps {
  onClose: () => void;
}

export function ProjectLibrary({ onClose }: ProjectLibraryProps) {
  const [projects, setProjects] = useState<StoredProject[]>([]);
  const [journals, setJournals] = useState<Recovery[]>([]);
  const [deletedElsewhere, setDeletedElsewhere] = useState<StoredProject[]>([]);
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(false);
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
      void loadAccountProjects(userId, { pageSize: 15 })
        .then(page => {
          setProjects(page.projects);
          setCursor(page.lastDoc);
          setHasMore(page.hasMore);
        })
        .catch(() => {
          setCursor(null);
          setHasMore(false);
          void loadProjects().then(setProjects);
        })
        .finally(() => setLoading(false));
      return;
    }
    setCursor(null);
    setHasMore(false);
    void loadProjects().then(setProjects);
  }, [scopeKind, userId]);

  useBackToClose(true, onClose, PROJECTS_PATH);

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

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/70 backdrop-blur-[6px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="library-title"
      onClick={onClose}
    >
      <div
        className="vk-glass vk-fade-slide-in w-full max-w-[660px] max-h-[86dvh] overflow-hidden rounded-[22px] shadow-[0_28px_70px_rgba(0,0,0,0.72)] flex flex-col"
        onClick={e => e.stopPropagation()}
      >
        <div className="px-5 py-4 border-b border-[var(--border)] flex items-center justify-between gap-4 shrink-0">
          <div className="min-w-0">
            <h2 id="library-title" className="text-[17px] font-semibold text-[var(--text)]">
              Moje projekty
            </h2>
            <p className="text-[12px] text-[var(--muted)] truncate">
              Uložené projekty a koncepty v tvojom účte
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Zavrieť zoznam projektov"
            className="vk-circle-btn"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Search bar (diacritics-insensitive) */}
        <div className="px-5 pt-3.5 pb-1 shrink-0">
          <div className="flex items-center gap-2.5 h-10 px-3.5 rounded-[999px] border border-[var(--border)] bg-[var(--bg-terminal)] focus-within:border-[var(--border-strong)] transition-colors">
            <Search className="w-4 h-4 text-[var(--muted)] shrink-0" aria-hidden="true" />
            <input
              type="text"
              value={query}
              onChange={e => setQuery(e.target.value)}
              placeholder="Hľadať projekt (bez diakritiky)…"
              aria-label="Hľadať projekt"
              className="flex-1 bg-transparent text-[13.5px] text-[var(--text)] placeholder:text-[var(--muted)] focus:outline-none"
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery('')}
                aria-label="Vymazať vyhľadávanie"
                className="text-[var(--muted)] hover:text-[var(--text)] p-1"
              >
                <X className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            )}
          </div>
        </div>

        <div className="flex-1 overflow-y-auto vk-scroll-clean p-5 space-y-6">
          {/* Saved projects */}
          <section className="space-y-3">
            <div className="flex items-center gap-2 text-[13px] font-semibold text-[var(--text)]">
              <FolderOpen className="w-4 h-4 text-[var(--accent)]" aria-hidden="true" />
              <h3>
                Uložené projekty ({filteredProjects.length}
                {!query && hasMore ? '+' : ''})
              </h3>
            </div>
            {loading ? (
              <div className="flex items-center gap-2 text-[13px] text-[var(--muted)] py-3">
                <Loader2 className="w-4 h-4 animate-spin text-[var(--accent)]" aria-hidden="true" />
                <span>Načítavam projekty…</span>
              </div>
            ) : filteredProjects.length === 0 ? (
              <p className="text-[13px] text-[var(--muted)] py-3">
                {query.trim()
                  ? `Pre „${query}“ sa nenašiel žiadny projekt.`
                  : 'Zatiaľ tu nemáš uložené žiadne projekty.'}
              </p>
            ) : (
              <div className="space-y-3">
                <div className="divide-y divide-[var(--border)] rounded-[16px] border border-[var(--border)] bg-[var(--bg-terminal)] overflow-hidden">
                  {filteredProjects.map(project => {
                    const isConfirming = confirmDeleteId === project.id;
                    return (
                      <div
                        key={project.id}
                        className="px-4 py-3 flex items-center justify-between gap-3"
                      >
                        <div className="min-w-0">
                          <div className="text-[13.5px] font-medium text-[var(--text)] truncate">
                            {project.title}
                          </div>
                          <div className="text-[12px] text-[var(--muted)] font-mono tabular-nums">
                            {formatRelativeTime(project.updatedAt)}
                          </div>
                        </div>

                        {isConfirming ? (
                          <div className="flex items-center gap-1.5 shrink-0">
                            <span className="text-[11.5px] text-[var(--danger)] hidden sm:inline">
                              Vymazať?
                            </span>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(null)}
                              className="min-h-[34px] px-2.5 rounded-[10px] border border-[var(--border-strong)] text-[12px] text-[var(--text)]"
                            >
                              Nie
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleDeleteProject(project.id)}
                              className="min-h-[34px] px-2.5 rounded-[10px] bg-[var(--danger)] text-[12px] font-semibold text-white"
                            >
                              Vymazať
                            </button>
                          </div>
                        ) : (
                          <div className="flex items-center gap-2 shrink-0">
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(project.id)}
                              aria-label={`Vymazať projekt ${project.title}`}
                              className="min-w-[36px] min-h-[36px] rounded-[10px] border border-[var(--border)] hover:border-[var(--danger)]/45 hover:bg-[var(--danger-soft)] text-[var(--muted)] hover:text-[var(--danger)] flex items-center justify-center transition-colors"
                            >
                              <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleOpen(project.id)}
                              className="min-h-[36px] px-3.5 rounded-[10px] bg-[var(--surface-elevated)] hover:bg-white/[0.14] border border-[var(--border)] text-[12.5px] font-medium text-[var(--text)] whitespace-nowrap transition-colors"
                            >
                              Otvoriť
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
                {hasMore && !query && (
                  <button
                    type="button"
                    disabled={loadingMore}
                    onClick={handleLoadMore}
                    className="w-full min-h-[40px] rounded-[12px] border border-[var(--border)] bg-[var(--surface)] hover:bg-[var(--surface-elevated)] disabled:opacity-60 text-[12.5px] font-medium text-[var(--text)] flex items-center justify-center gap-2 transition-colors"
                  >
                    {loadingMore && <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />}
                    <span>{loadingMore ? 'Načítavam…' : 'Načítať ďalšie projekty'}</span>
                  </button>
                )}
              </div>
            )}
          </section>

          {deletedElsewhere.length > 0 && (
            <section className="space-y-3">
              <div className="flex items-center gap-2 text-[13px] font-semibold text-[var(--text)]">
                <Trash2 className="w-4 h-4 text-[var(--accent)]" aria-hidden="true" />
                <h3>Vymazané na inom zariadení ({deletedElsewhere.length})</h3>
              </div>
              <p className="text-[13px] text-[var(--muted)]">
                Kópia je už len v tomto prehliadači. Ulož ju ako nový projekt, alebo ju zahoď.
              </p>
              <div className="divide-y divide-[var(--border)] rounded-[16px] border border-[var(--border)] bg-[var(--bg-terminal)] overflow-hidden">
                {deletedElsewhere.map(project => (
                  <div key={project.id} className="px-4 py-3 flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0 text-[13.5px] font-medium text-[var(--text)] truncate">
                      {project.title}
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => void handleDiscardDeleted(project.id)}
                        className="min-h-[44px] sm:min-h-[36px] px-3 rounded-[10px] text-[12.5px] text-[var(--danger)] hover:bg-[var(--danger-soft)]"
                      >
                        Zahodiť
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleKeepDeleted(project.id)}
                        className="min-h-[44px] sm:min-h-[36px] px-3.5 rounded-[10px] bg-[var(--surface-elevated)] hover:bg-white/[0.14] border border-[var(--border)] text-[12.5px] font-medium text-[var(--text)]"
                      >
                        Uložiť ako nový projekt
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}

          {/* Local recovery drafts */}
          <section className="space-y-3">
            <div className="flex items-center gap-2 text-[13px] font-semibold text-[var(--text)]">
              <ShieldCheck className="w-4 h-4 text-[var(--accent)]" aria-hidden="true" />
              <h3>Lokálne zálohy ({journals.length})</h3>
            </div>
            {journals.length === 0 ? (
              <p className="text-[13px] text-[var(--muted)] py-1">
                Všetky zmeny sú uložené, žiadne lokálne zálohy nečakajú.
              </p>
            ) : (
              <div className="divide-y divide-[var(--border)] rounded-[16px] border border-[var(--border)] bg-[var(--bg-terminal)] overflow-hidden">
                {journals.map(entry => (
                  <div key={entry.key} className="px-4 py-3 space-y-1">
                    <div className="flex items-center justify-between gap-3 text-[12.5px]">
                      <span className="font-medium text-[var(--text)] truncate">{entry.projectTitle}</span>
                      <span className="font-mono tabular-nums text-[var(--muted)] whitespace-nowrap shrink-0">
                        {formatRelativeTime(entry.savedAt)}
                      </span>
                    </div>
                    <div className="text-[12px] text-[var(--muted)] truncate">
                      {entry.promptDraft || '(bez textu)'}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>

        <div className="px-5 py-3.5 border-t border-[var(--border)] flex flex-wrap items-center justify-between gap-2.5 shrink-0 pb-[max(0.875rem,env(safe-area-inset-bottom))]">
          {confirmWipe ? (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setConfirmWipe(false)}
                className="min-h-[38px] px-3 rounded-[10px] border border-[var(--border-strong)] text-[12.5px] text-[var(--text)]"
              >
                Zrušiť
              </button>
              <button
                type="button"
                onClick={() => void handleWipeCurrentAccount()}
                className="min-h-[38px] px-3 rounded-[10px] bg-[var(--danger)] text-[12.5px] font-semibold text-white"
              >
                Potvrdiť vyčistenie
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setConfirmWipe(true)}
              className="min-h-[38px] px-3 rounded-[10px] border border-[var(--danger)]/35 hover:bg-[var(--danger-soft)] text-[12.5px] font-medium text-[var(--danger)] flex items-center gap-1.5 whitespace-nowrap"
            >
              <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
              Vyčistiť lokálne zálohy
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            className="min-h-[38px] px-4 rounded-[999px] bg-[var(--surface-elevated)] hover:bg-white/[0.14] border border-[var(--border)] text-[13px] font-medium text-[var(--text)] whitespace-nowrap"
          >
            Zavrieť
          </button>
        </div>
      </div>
    </div>
  );
}

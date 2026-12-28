import { useEffect, useState } from 'react';
import { FolderOpen, ShieldCheck, Trash2, X } from 'lucide-react';
import { formatRelativeTime } from '../lib/utils';
import { deleteCloudProject, loadCloudProjects } from '../services/persistence/cloudStore';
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
import { openLocalWorkspace } from '../services/projects/workspace';
import { useStore } from '../stores/useAppStore';

interface ProjectLibraryProps {
  onClose: () => void;
}

export function ProjectLibrary({ onClose }: ProjectLibraryProps) {
  const [projects, setProjects] = useState<StoredProject[]>([]);
  const [journals, setJournals] = useState<Recovery[]>([]);
  const [loading, setLoading] = useState(false);
  const scope = persistenceScope();

  const refresh = () => {
    setJournals(listRecoveryEntriesForCurrentScope());
    if (scope.kind === 'account' && scope.userId) {
      setLoading(true);
      void loadCloudProjects(scope.userId)
        .then(setProjects)
        .catch(() => {
          void loadProjects().then(setProjects);
        })
        .finally(() => setLoading(false));
      return;
    }
    void loadProjects().then(setProjects);
  };

  useEffect(() => {
    refresh();
  }, [scope.databaseName, scope.kind, scope.userId]);

  const handleOpen = async (id: string) => {
    await openLocalWorkspace(id);
    onClose();
  };

  const handleDeleteProject = async (id: string) => {
    if (scope.kind === 'account' && scope.userId) {
      try {
        await deleteCloudProject(scope.userId, id);
      } catch {
        useStore.getState().toast('Projekt sa nepodarilo vymazať z cloudu.', 'err');
        return;
      }
    }
    if (useStore.getState().projectId === id) {
      useStore.getState().newProject();
      useStore.getState().goHome();
    }
    refresh();
    useStore.getState().toast('Projekt bol vymazaný', 'ok');
  };

  const handleWipeCurrentAccount = () => {
    clearCurrentAccountData();
    clearAllRecoveryForCurrentScope();
    useStore.getState().newProject();
    useStore.getState().goHome();
    refresh();
    useStore.getState().toast('Lokálna vyrovnávacia pamäť účtu bola vyčistená', 'ok');
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70"
      role="dialog"
      aria-modal="true"
      aria-labelledby="library-title"
    >
      <div className="w-full max-w-[680px] max-h-[85vh] overflow-hidden rounded-[14px] border border-white/[0.12] bg-[#1F1F22] flex flex-col">
        <div className="px-5 py-4 border-b border-white/[0.08] flex items-center justify-between gap-4">
          <div className="min-w-0">
            <h2 id="library-title" className="text-[17px] font-semibold text-[#FAFAFA]">
              Projekty a žurnál účtu
            </h2>
            <p className="text-[12px] text-[#A1A1AA] font-mono truncate">
              Rozsah: {scope.databaseName ?? 'zamknuté'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Zavrieť zoznam projektov"
            className="p-2 rounded-lg text-[#A1A1AA] hover:text-[#FAFAFA] hover:bg-white/[0.06]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-6">
          {/* Saved projects */}
          <section className="space-y-3">
            <div className="flex items-center gap-2 text-[13px] font-semibold text-[#FAFAFA]">
              <FolderOpen className="w-4 h-4 text-[#A1A1AA]" aria-hidden="true" />
              <h3>Cloudové projekty ({projects.length})</h3>
            </div>
            {loading ? (
              <p className="text-[13px] text-[#71717A] py-2">Načítavam projekty z Firestore…</p>
            ) : projects.length === 0 ? (
              <p className="text-[13px] text-[#71717A] py-2">
                V tomto účte zatiaľ nie sú uložené žiadne projekty.
              </p>
            ) : (
              <div className="divide-y divide-white/[0.07] rounded-[10px] border border-white/[0.08] bg-[#171717]">
                {projects.map(project => (
                  <div
                    key={project.id}
                    className="px-4 py-3 flex items-center justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <div className="text-[13px] font-medium text-[#FAFAFA] truncate">{project.title}</div>
                      <div className="text-[12px] text-[#71717A] font-mono">
                        {formatRelativeTime(project.updatedAt)}
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => void handleDeleteProject(project.id)}
                        aria-label={`Vymazať projekt ${project.title}`}
                        className="h-8 w-8 rounded-lg border border-white/[0.08] hover:border-[#DC2626]/40 hover:bg-[#DC2626]/10 text-[#A1A1AA] hover:text-[#FCA5A5] flex items-center justify-center transition-colors"
                      >
                        <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleOpen(project.id)}
                        className="h-8 px-3 rounded-lg bg-[#27272B] hover:bg-[#323238] text-[12px] font-medium text-[#FAFAFA] whitespace-nowrap"
                      >
                        Otvoriť
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Isolated local recovery journal entries for active scope ONLY */}
          <section className="space-y-3">
            <div className="flex items-center gap-2 text-[13px] font-semibold text-[#FAFAFA]">
              <ShieldCheck className="w-4 h-4 text-[#4ADE80]" aria-hidden="true" />
              <h3>Lokálne záznamy obnovy ({journals.length})</h3>
            </div>
            {journals.length === 0 ? (
              <p className="text-[13px] text-[#71717A] py-2">
                Lokálny žurnál obnovy pre aktuálny účet je prázdny.
              </p>
            ) : (
              <div className="divide-y divide-white/[0.07] rounded-[10px] border border-white/[0.08] bg-[#171717]">
                {journals.map(entry => (
                  <div key={entry.key} className="px-4 py-3 space-y-1">
                    <div className="flex items-center justify-between gap-3 text-[12px]">
                      <span className="font-medium text-[#FAFAFA] truncate">{entry.projectTitle}</span>
                      <span className="font-mono text-[#71717A] whitespace-nowrap shrink-0">
                        {formatRelativeTime(entry.savedAt)}
                      </span>
                    </div>
                    <div className="text-[12px] text-[#A1A1AA] truncate">
                      {entry.promptDraft || '(prázdny prompt)'}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>

        <div className="px-5 py-3.5 border-t border-white/[0.08] flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={handleWipeCurrentAccount}
            className="h-9 px-3 rounded-lg border border-[#DC2626]/35 hover:bg-[#DC2626]/10 text-[12px] font-medium text-[#FCA5A5] flex items-center gap-1.5 whitespace-nowrap"
          >
            <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
            Vyčistiť lokálnu zálohu
          </button>
          <button
            type="button"
            onClick={onClose}
            className="h-9 px-4 rounded-lg bg-[#27272B] hover:bg-[#323238] text-[13px] font-medium text-[#FAFAFA] whitespace-nowrap"
          >
            Zavrieť
          </button>
        </div>
      </div>
    </div>
  );
}

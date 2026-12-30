import { useCallback, useEffect, useState } from 'react';
import { FolderOpen, PanelsTopLeft } from 'lucide-react';
import { AppThumbnail } from '../../components/AppThumbnail';
import { Button, Card, EmptyState, Skeleton } from '../../components/ui';
import { formatRelativeTime } from '../../lib/utils';
import { loadCloudSnapshotBody } from '../../services/persistence/cloudStore';
import { loadProjects, loadSnapshot, persistenceScope, type StoredProject } from '../../services/persistence/db';
import { loadAccountProjects } from '../../services/persistence/projectStore';
import { openLocalWorkspace } from '../../services/projects/workspace';
import { injectPreviewStorage } from '../workspace/previewStorage';

const SHOWN = 4;

async function liveHtml({ id, liveSnapshotId }: StoredProject): Promise<string | null> {
  if (!liveSnapshotId) return null;
  const local = await loadSnapshot(id, liveSnapshotId);
  if (local?.html) return local.html;
  const { userId } = persistenceScope();
  return userId ? ((await loadCloudSnapshotBody(userId, id, liveSnapshotId))?.html ?? null) : null;
}

/**
 * A finished app can freeze the page, and then nobody could get past this screen. So it leaves a
 * mark until it has started, and an app that did not start is left out once.
 */
const startMark = (id: string) => `vorkei-thumbnail:${id}`;

function ProjectCard({ project }: { project: StoredProject }) {
  const [html, setHtml] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const mark = startMark(project.id);

  useEffect(() => {
    let current = true;
    const clear = () => localStorage.removeItem(mark);
    void liveHtml(project)
      .catch(() => null)
      .then(body => {
        if (!current) return;
        setLoading(false);
        if (!body) return;
        if (localStorage.getItem(mark)) {
          clear();
          return;
        }
        localStorage.setItem(mark, '1');
        window.addEventListener('pagehide', clear);
        setHtml(injectPreviewStorage(body));
      });
    return () => {
      current = false;
      window.removeEventListener('pagehide', clear);
      clear();
    };
  }, [project, mark]);

  return (
    <Card className="relative overflow-hidden hover:border-line-strong focus-within:border-line-strong">
      <AppThumbnail html={html} title={`Náhľad: ${project.title}`} scripts onLoad={() => localStorage.removeItem(mark)}>
        {loading ? (
          <Skeleton className="h-full w-full" />
        ) : (
          <PanelsTopLeft className="absolute inset-0 m-auto w-6 h-6 text-dim" aria-hidden="true" />
        )}
      </AppThumbnail>
      <button
        type="button"
        onClick={() => void openLocalWorkspace(project.id)}
        className="w-full min-h-14 px-3 py-2 text-left after:absolute after:inset-0"
      >
        <span className="block text-ui font-medium truncate">{project.title}</span>
        <span className="block text-caption text-muted truncate">
          {formatRelativeTime(project.updatedAt || project.createdAt)}
        </span>
      </button>
    </Card>
  );
}

export function RecentProjects({ onOpenAll }: { onOpenAll: () => void }) {
  const [projects, setProjects] = useState<StoredProject[] | 'loading' | 'error'>('loading');
  const { kind, userId, databaseName } = persistenceScope();

  const load = useCallback(async (): Promise<StoredProject[] | 'error'> => {
    if (kind !== 'account' || !userId) return loadProjects();
    try {
      return (await loadAccountProjects(userId, { pageSize: SHOWN })).projects;
    } catch {
      const local = await loadProjects();
      return local.length > 0 ? local : 'error';
    }
  }, [kind, userId]);

  useEffect(() => {
    let current = true;
    void load()
      .catch(() => 'error' as const)
      .then(result => {
        if (current) setProjects(result);
      });
    return () => {
      current = false;
    };
  }, [load, databaseName]);

  const retry = () => {
    setProjects('loading');
    void load()
      .catch(() => 'error' as const)
      .then(setProjects);
  };

  const list = Array.isArray(projects) ? projects.slice(0, SHOWN) : [];
  return (
    <section aria-labelledby="recent-title" className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <h2 id="recent-title" className="text-title font-semibold">
          Posledné projekty
        </h2>
        <Button variant="ghost" className="-mr-4" onClick={onOpenAll}>
          Zobraziť všetky
        </Button>
      </div>

      {projects === 'loading' && (
        <div role="status" aria-label="Načítavam projekty" className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
          {Array.from({ length: SHOWN }, (_, index) => (
            <Skeleton key={index} className="aspect-[4/3] rounded-lg" />
          ))}
        </div>
      )}
      {projects === 'error' && (
        <Card>
          <EmptyState icon={<FolderOpen aria-hidden="true" />} title="Projekty sa nepodarilo načítať" action={<Button onClick={retry}>Skúsiť znova</Button>}>
            Skontroluj pripojenie. Nič sa nestratilo.
          </EmptyState>
        </Card>
      )}
      {Array.isArray(projects) && list.length === 0 && (
        <Card>
          <EmptyState icon={<FolderOpen aria-hidden="true" />} title="Zatiaľ tu nič nie je">
            Prvý projekt vznikne, keď hore napíšeš nápad alebo vyberieš šablónu.
          </EmptyState>
        </Card>
      )}
      {list.length > 0 && (
        <ul className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
          {list.map(project => (
            <li key={project.id}>
              <ProjectCard project={project} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

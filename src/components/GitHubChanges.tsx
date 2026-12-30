import { useEffect, useRef } from 'react';
import type { GitHubPreview } from '../../shared/contracts';

export interface ExportPlan {
  preview: GitHubPreview;
  files: Array<{ path: string; content: string }>;
  /** Files the person left out: neither written nor deleted. */
  skipped: ReadonlySet<string>;
}

const count = (n: number, one: string, few: string, many: string) =>
  `${n} ${n === 1 ? one : n > 1 && n < 5 ? few : many}`;

/** Nothing would change in the repository. */
export function isNothingToExport({ preview, skipped }: ExportPlan): boolean {
  return [...preview.added, ...preview.changed.map(file => file.path), ...preview.deleted].every(path =>
    skipped.has(path),
  );
}

/** What the export will do, before it does anything. */
export function GitHubChanges({ plan, onToggle }: { plan: ExportPlan; onToggle: (path: string) => void }) {
  const { preview, skipped } = plan;
  const sectionRef = useRef<HTMLElement>(null);
  // It appears below the visible part of the window, so it must not be missed.
  useEffect(() => {
    sectionRef.current?.focus({ preventScroll: true });
    sectionRef.current?.scrollIntoView({ block: 'start' });
  }, []);
  const groups = [
    { title: 'Pridané', color: 'text-accent', files: preview.added.map(path => ({ path, note: '' })) },
    {
      title: 'Upravené',
      color: 'text-amber',
      files: preview.changed.map(({ path, foreign }) => ({
        path,
        note: foreign ? 'Prepíše obsah, ktorý nevytvoril VORKEI' : '',
      })),
    },
    { title: 'Zmazané', color: 'text-danger', files: preview.deleted.map(path => ({ path, note: '' })) },
  ].filter(group => group.files.length > 0);

  return (
    <section
      ref={sectionRef}
      tabIndex={-1}
      aria-label="Prehľad zmien v repozitári"
      className="rounded-md border border-line bg-surface p-4 space-y-3 scroll-mt-3 focus:outline-none text-ui text-ink"
    >
      {groups.length === 0 ? (
        <p>V repozitári je už presne táto verzia.</p>
      ) : (
        <p className="text-muted">
          Zatiaľ sa nič nezmenilo. Odznač súbory, ktoré majú v repozitári ostať, ako sú.
        </p>
      )}
      {groups.map(group => (
        <fieldset key={group.title}>
          <legend className={`font-semibold ${group.color}`}>
            {group.title} ({group.files.length})
          </legend>
          <ul className="max-h-56 overflow-y-auto vk-scroll-clean">
            {group.files.map(({ path, note }) => (
              <li key={path}>
                <label className="flex items-center gap-3 min-h-11 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={!skipped.has(path)}
                    onChange={() => onToggle(path)}
                    className="w-5 h-5 shrink-0 accent-accent"
                  />
                  <span className="min-w-0">
                    <span className="block font-mono text-caption break-all">{path}</span>
                    {note && <span className="block text-caption text-amber">{note}</span>}
                  </span>
                </label>
              </li>
            ))}
          </ul>
        </fieldset>
      ))}
      {preview.unchanged > 0 && (
        <p className="text-muted">
          Bez zmeny: {count(preview.unchanged, 'súbor', 'súbory', 'súborov')}.
        </p>
      )}
      {preview.kept.length > 0 && (
        <p className="text-muted break-words">
          V tejto verzii už nie sú, ale niekto ich v repozitári upravil, preto ostanú: {preview.kept.join(', ')}.
        </p>
      )}
      {preview.newBranch && preview.head && <p className="text-muted">Vytvorí sa nová vetva.</p>}
    </section>
  );
}

import { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, ChevronUp, Columns2, FileDiff, Rows3 } from 'lucide-react';
import { Button, EmptyState, IconButton, Segmented, Select } from '../../components/ui';
import {
  buildDiffHunks,
  changedFiles,
  diffStats,
  lineDiff,
  parentOf,
  snapshotSources,
  type DiffLine,
  type DiffSnapshot,
} from '../../lib/projectDiff';

export interface SnapshotDiffViewProps {
  snapshots: readonly DiffSnapshot[];
  activeSnapshot: DiffSnapshot | null;
  onLoadSnapshotBody?: (id: string) => Promise<string | null>;
}

interface SideBySideRow {
  left: DiffLine | null;
  right: DiffLine | null;
  hunkIdx?: number;
}

function pairLinesForSideBySide(lines: readonly DiffLine[]): SideBySideRow[] {
  const rows: SideBySideRow[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (line.kind === 'context') {
      rows.push({ left: line, right: line });
      i++;
      continue;
    }
    const dels: DiffLine[] = [];
    const adds: DiffLine[] = [];
    while (i < lines.length && lines[i].kind === 'delete') {
      dels.push(lines[i]);
      i++;
    }
    while (i < lines.length && lines[i].kind === 'add') {
      adds.push(lines[i]);
      i++;
    }
    const len = Math.max(dels.length, adds.length);
    for (let k = 0; k < len; k++) {
      rows.push({
        left: dels[k] ?? null,
        right: adds[k] ?? null,
      });
    }
  }
  return rows;
}

function isRowChanged(row: SideBySideRow): boolean {
  return (
    (row.left !== null && row.left.kind !== 'context') ||
    (row.right !== null && row.right.kind !== 'context')
  );
}

export function SnapshotDiffView({
  snapshots,
  activeSnapshot,
  onLoadSnapshotBody,
}: SnapshotDiffViewProps) {
  const [showFull, setShowFull] = useState(false);
  const [viewMode, setViewMode] = useState<'unified' | 'side'>('unified');
  const [selectedA, setSelectedA] = useState<string>('empty');
  const [selectedB, setSelectedB] = useState<string>('');
  const [selectedFilePath, setSelectedFilePath] = useState<string>('');
  const [loadingIds, setLoadingIds] = useState<Record<string, boolean>>({});
  const [activeHunk, setActiveHunk] = useState(0);
  const scrollRef = useRef<HTMLDivElement>(null);

  // Sync default selections whenever activeSnapshot changes.
  useEffect(() => {
    if (!activeSnapshot) {
      setSelectedA('empty');
      setSelectedB('');
      return;
    }
    const prev = parentOf([...snapshots], activeSnapshot) ?? null;
    setSelectedB(activeSnapshot.id);
    setSelectedA(prev ? prev.id : 'empty');
    setActiveHunk(0);
  }, [activeSnapshot?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const snapA = useMemo(
    () => (selectedA && selectedA !== 'empty' ? (snapshots.find(s => s.id === selectedA) ?? null) : null),
    [snapshots, selectedA],
  );
  const snapB = useMemo(
    () => (selectedB ? (snapshots.find(s => s.id === selectedB) ?? null) : activeSnapshot),
    [snapshots, selectedB, activeSnapshot],
  );

  // Lazy-load HTML bodies if either side is metadata-only.
  useEffect(() => {
    if (!onLoadSnapshotBody) return;
    const targets = [snapA, snapB].filter(
      (s): s is DiffSnapshot => Boolean(s && !s.html && !loadingIds[s.id]),
    );
    if (targets.length === 0) return;

    let cancelled = false;
    targets.forEach(target => {
      setLoadingIds(prev => ({ ...prev, [target.id]: true }));
      void onLoadSnapshotBody(target.id).finally(() => {
        if (!cancelled) {
          setLoadingIds(prev => {
            const next = { ...prev };
            delete next[target.id];
            return next;
          });
        }
      });
    });

    return () => {
      cancelled = true;
    };
  }, [snapA?.id, snapA?.html, snapB?.id, snapB?.html, onLoadSnapshotBody]); // eslint-disable-line react-hooks/exhaustive-deps

  const isLoading = Boolean(
    (snapA && !snapA.html && loadingIds[snapA.id]) ||
      (snapB && !snapB.html && loadingIds[snapB.id]),
  );

  const comparison = useMemo(() => {
    if (!snapB) return null;
    const beforeFiles = snapA ? (snapshotSources(snapA) ?? []) : [];
    const afterFiles = snapshotSources(snapB) ?? [];
    const files = changedFiles(beforeFiles, afterFiles);
    const activeFile =
      files.find(f => f.path === selectedFilePath) ?? files[0] ?? null;
    const computed = activeFile ? lineDiff(activeFile.before, activeFile.after) : null;
    const stats = computed ? diffStats(computed.lines) : { added: 0, deleted: 0, unchanged: 0 };
    const hunks = computed ? buildDiffHunks(computed.lines, 3) : [];
    return { files, activeFile, computed, stats, hunks };
  }, [snapA, snapB, selectedFilePath]);

  // Compute hunk anchor indices for unified mode & side-by-side mode.
  const unifiedItems = useMemo(() => {
    const raw = showFull
      ? (comparison?.computed?.lines.map(line => ({ type: 'line' as const, line })) ?? [])
      : (comparison?.hunks ?? []);
    let inChange = false;
    let hunkCount = 0;
    const items = raw.map(item => {
      if (item.type === 'collapsed') {
        inChange = false;
        return { ...item, hunkStart: undefined as number | undefined };
      }
      const changed = item.line.kind !== 'context';
      if (changed && !inChange) {
        inChange = true;
        return { ...item, hunkStart: hunkCount++ };
      }
      if (!changed) inChange = false;
      return { ...item, hunkStart: undefined as number | undefined };
    });
    return { items, hunkCount };
  }, [comparison, showFull]);

  const sideItems = useMemo(() => {
    if (!comparison?.computed) return { rows: [] as SideBySideRow[], hunkCount: 0 };
    const paired = pairLinesForSideBySide(comparison.computed.lines);
    let inChange = false;
    let hunkCount = 0;
    const rows = paired.map(row => {
      const changed = isRowChanged(row);
      if (changed && !inChange) {
        inChange = true;
        return { ...row, hunkIdx: hunkCount++ };
      }
      if (!changed) inChange = false;
      return row;
    });
    return { rows, hunkCount };
  }, [comparison?.computed]);

  const totalHunks = viewMode === 'side' ? sideItems.hunkCount : unifiedItems.hunkCount;

  const jumpToHunk = (nextIdx: number) => {
    if (totalHunks <= 0) return;
    const normalized = ((nextIdx % totalHunks) + totalHunks) % totalHunks;
    setActiveHunk(normalized);
    const el = scrollRef.current?.querySelector(`[data-hunk-idx="${normalized}"]`);
    if (el instanceof HTMLElement) {
      el.scrollIntoView({ block: 'center', behavior: 'smooth' });
    }
  };

  if (snapshots.length === 0 || !snapB) {
    return (
      <div className="h-full flex items-center justify-center bg-code">
        <EmptyState icon={<FileDiff aria-hidden="true" />} title="Zatiaľ nie je čo porovnať">
          Porovnať sa dajú aspoň dve verzie projektu.
        </EmptyState>
      </div>
    );
  }

  const orderedSnapshots = [...snapshots].reverse();

  return (
    <div className="h-full flex flex-col bg-code text-ink">
      <div className="px-4 py-3 border-b border-line bg-surface flex flex-wrap items-center justify-between gap-2 shrink-0">
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          <label className="inline-flex items-center gap-2 text-caption text-muted">
            <span className="sr-only">Staršia verzia</span>
            <Select
              aria-label="Verzia A na porovnanie"
              value={selectedA}
              onChange={e => {
                setSelectedA(e.target.value);
                setActiveHunk(0);
              }}
              className="w-auto max-w-40 font-mono"
            >
              <option value="empty">Prázdny stav</option>
              {orderedSnapshots.map(s => (
                <option key={s.id} value={s.id}>
                  v{s.v}{!s.html ? ' (cloud)' : ''}
                </option>
              ))}
            </Select>
          </label>

          <span className="text-dim text-caption" aria-hidden="true">
            →
          </span>

          <label className="inline-flex items-center gap-2 text-caption text-muted">
            <span className="sr-only">Novšia verzia</span>
            <Select
              aria-label="Verzia B na porovnanie"
              value={snapB.id}
              onChange={e => {
                setSelectedB(e.target.value);
                setActiveHunk(0);
              }}
              className="w-auto max-w-40 font-mono"
            >
              {orderedSnapshots.map(s => (
                <option key={s.id} value={s.id}>
                  v{s.v}{!s.html ? ' (cloud)' : ''}
                </option>
              ))}
            </Select>
          </label>

          {comparison && comparison.files.length > 1 && (
            <Select
              aria-label="Zmenený súbor"
              value={comparison.activeFile?.path ?? ''}
              onChange={e => {
                setSelectedFilePath(e.target.value);
                setActiveHunk(0);
              }}
              className="w-auto max-w-40 font-mono"
            >
              {comparison.files.map(file => (
                <option key={file.path} value={file.path}>
                  {file.path}
                </option>
              ))}
            </Select>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {comparison && comparison.activeFile && (
            <div className="flex items-center gap-2 font-mono text-caption tabular-nums whitespace-nowrap pr-1">
              <span className="text-accent">+{comparison.stats.added}</span>
              <span className="text-danger">−{comparison.stats.deleted}</span>
            </div>
          )}

          {totalHunks > 0 && (
            <div className="inline-flex items-center">
              <IconButton label="Predchádzajúca zmena" onClick={() => jumpToHunk(activeHunk - 1)}>
                <ChevronUp aria-hidden="true" />
              </IconButton>
              <span className="text-caption tabular-nums text-muted">
                {Math.min(activeHunk + 1, totalHunks)}/{totalHunks}
              </span>
              <IconButton label="Ďalšia zmena" onClick={() => jumpToHunk(activeHunk + 1)}>
                <ChevronDown aria-hidden="true" />
              </IconButton>
            </div>
          )}

          <Segmented
            kind="radio"
            label="Zobrazenie zmien"
            options={[
              { id: 'unified', label: 'Pod sebou', icon: <Rows3 aria-hidden="true" />, iconOnly: true },
              { id: 'side', label: 'Vedľa seba', icon: <Columns2 aria-hidden="true" />, iconOnly: true },
            ]}
            value={viewMode}
            onChange={setViewMode}
          />

          {viewMode === 'unified' && (
            <Button variant="ghost" onClick={() => setShowFull(v => !v)}>
              {showFull ? 'Iba zmeny' : 'Celý súbor'}
            </Button>
          )}
        </div>
      </div>

      {isLoading ? (
        <p role="status" className="flex-1 flex items-center justify-center p-8 text-ui text-muted animate-breathe">
          Načítavam obsah vybranej verzie…
        </p>
      ) : !comparison?.activeFile || !comparison.computed ? (
        <div className="flex-1 flex items-center justify-center">
          <EmptyState icon={<FileDiff aria-hidden="true" />} title="Žiadne zmeny v kóde">
            Verzia v{snapB.v} má rovnaký obsah ako {snapA ? `v${snapA.v}` : 'počiatočný prázdny stav'}.
          </EmptyState>
        </div>
      ) : (
        <div
          ref={scrollRef}
          role="region"
          aria-label="Zmeny v kóde"
          tabIndex={0}
          className="flex-1 overflow-auto font-mono text-caption focus-visible:-outline-offset-2"
        >
          {comparison.computed.coarse && (
            <div className="px-4 py-2 bg-amber-soft border-b border-amber/25 text-caption text-amber">
              Veľká zmena, preto je výpis rozdielov zjednodušený.
            </div>
          )}

          {viewMode === 'unified' ? (
            <table className="w-full border-collapse">
              <tbody>
                {unifiedItems.items.map((item, idx) =>
                  item.type === 'collapsed' ? (
                    <tr key={item.id} className="bg-surface/75 border-y border-line">
                      <td colSpan={3} className="px-4 py-2 text-caption text-muted select-none">
                        ··· {item.count} nezmenených riadkov skrytých ···
                      </td>
                    </tr>
                  ) : (
                    <DiffRow key={idx} line={item.line} hunkIdx={item.hunkStart} />
                  ),
                )}
              </tbody>
            </table>
          ) : (
            <table className="w-full border-collapse table-fixed">
              <thead>
                <tr className="bg-surface border-b border-line text-caption text-muted">
                  <th className="w-10 px-2 py-2 text-right font-normal">#</th>
                  <th className="w-[calc(50%-2.5rem)] px-3 py-2 text-left font-medium border-r border-line">
                    {snapA ? `v${snapA.v}` : 'Prázdny stav'}
                  </th>
                  <th className="w-10 px-2 py-2 text-right font-normal">#</th>
                  <th className="w-[calc(50%-2.5rem)] px-3 py-2 text-left font-medium">
                    v{snapB.v}
                  </th>
                </tr>
              </thead>
              <tbody>
                {sideItems.rows.map((row, idx) => (
                  <tr
                    key={idx}
                    data-hunk-idx={row.hunkIdx !== undefined ? row.hunkIdx : undefined}
                  >
                    <td
                      className={`px-2 text-right text-caption text-dim select-none tabular-nums align-top ${
                        row.left?.kind === 'delete' ? 'bg-danger-soft' : ''
                      }`}
                    >
                      {row.left?.oldLine ?? ''}
                    </td>
                    <td
                      className={`px-3 whitespace-pre-wrap break-all align-top border-r border-line ${
                        row.left?.kind === 'delete'
                          ? 'bg-danger-soft text-ink'
                          : row.left
                            ? 'text-muted'
                            : 'bg-canvas'
                      }`}
                    >
                      {row.left?.text ?? ''}
                    </td>
                    <td
                      className={`px-2 text-right text-caption text-dim select-none tabular-nums align-top ${
                        row.right?.kind === 'add' ? 'bg-accent-soft' : ''
                      }`}
                    >
                      {row.right?.newLine ?? ''}
                    </td>
                    <td
                      className={`px-3 whitespace-pre-wrap break-all align-top ${
                        row.right?.kind === 'add'
                          ? 'bg-accent-soft text-ink'
                          : row.right
                            ? 'text-muted'
                            : 'bg-canvas'
                      }`}
                    >
                      {row.right?.text ?? ''}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}
    </div>
  );
}

function DiffRow({
  line,
  hunkIdx,
}: {
  line: DiffLine;
  hunkIdx?: number;
}) {
  const rowClass =
    line.kind === 'add'
      ? 'bg-accent-soft text-ink'
      : line.kind === 'delete'
        ? 'bg-danger-soft text-ink'
        : 'text-muted';
  const sign = line.kind === 'add' ? '+' : line.kind === 'delete' ? '−' : ' ';
  const signClass =
    line.kind === 'add'
      ? 'text-accent'
      : line.kind === 'delete'
        ? 'text-danger'
        : 'text-dim';

  return (
    <tr className={rowClass} data-hunk-idx={hunkIdx !== undefined ? hunkIdx : undefined}>
      <td className="w-11 px-2 text-right text-caption text-dim select-none tabular-nums align-top">
        {line.oldLine ?? ''}
      </td>
      <td className="w-11 px-2 text-right text-caption text-dim select-none tabular-nums align-top border-r border-line">
        {line.newLine ?? ''}
      </td>
      <td className="px-3 whitespace-pre-wrap break-all">
        <span className={`inline-block w-4 select-none ${signClass}`}>{sign}</span>
        {line.text || ' '}
      </td>
    </tr>
  );
}

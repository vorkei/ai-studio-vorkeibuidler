import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  ChevronsUpDown,
  Columns2,
  FileDiff,
  Loader2,
  Rows3,
} from 'lucide-react';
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
      <div className="h-full flex items-center justify-center p-8 text-center bg-[var(--bg-terminal)]">
        <p className="text-[13px] text-[var(--muted)]">
          Zatiaľ nie sú k dispozícii žiadne verzie na porovnanie.
        </p>
      </div>
    );
  }

  const orderedSnapshots = [...snapshots].reverse();

  return (
    <div className="h-full flex flex-col bg-[var(--bg-terminal)] text-[var(--text)]">
      <div className="px-3.5 py-2.5 border-b border-[var(--border)] bg-[var(--surface)] flex flex-wrap items-center justify-between gap-2 shrink-0">
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          <FileDiff className="w-4 h-4 text-[var(--accent)] shrink-0" aria-hidden="true" />

          <label className="inline-flex items-center gap-1.5 text-[11px] text-[var(--muted)]">
            <span className="hidden sm:inline">A:</span>
            <select
              aria-label="Verzia A na porovnanie"
              value={selectedA}
              onChange={e => {
                setSelectedA(e.target.value);
                setActiveHunk(0);
              }}
              className="h-8 px-2.5 rounded-[10px] bg-[var(--bg-terminal)] border border-[var(--border)] text-[12px] font-mono text-[var(--text)] focus:outline-none focus:border-[var(--accent)]/60 max-w-[150px]"
            >
              <option value="empty">Prázdny stav</option>
              {orderedSnapshots.map(s => (
                <option key={s.id} value={s.id}>
                  v{s.v}{!s.html ? ' (cloud)' : ''}
                </option>
              ))}
            </select>
          </label>

          <span className="text-[var(--dim)] text-[12px]" aria-hidden="true">
            →
          </span>

          <label className="inline-flex items-center gap-1.5 text-[11px] text-[var(--muted)]">
            <span className="hidden sm:inline">B:</span>
            <select
              aria-label="Verzia B na porovnanie"
              value={snapB.id}
              onChange={e => {
                setSelectedB(e.target.value);
                setActiveHunk(0);
              }}
              className="h-8 px-2.5 rounded-[10px] bg-[var(--bg-terminal)] border border-[var(--border)] text-[12px] font-mono text-[var(--text)] focus:outline-none focus:border-[var(--accent)]/60 max-w-[150px]"
            >
              {orderedSnapshots.map(s => (
                <option key={s.id} value={s.id}>
                  v{s.v}{!s.html ? ' (cloud)' : ''}
                </option>
              ))}
            </select>
          </label>

          {comparison && comparison.files.length > 1 && (
            <select
              aria-label="Zmenený súbor"
              value={comparison.activeFile?.path ?? ''}
              onChange={e => {
                setSelectedFilePath(e.target.value);
                setActiveHunk(0);
              }}
              className="h-8 px-2.5 rounded-[10px] bg-[var(--bg-terminal)] border border-[var(--border)] text-[12px] font-mono text-[var(--accent)] focus:outline-none focus:border-[var(--accent)]/60 max-w-[160px]"
            >
              {comparison.files.map(file => (
                <option key={file.path} value={file.path}>
                  {file.path}
                </option>
              ))}
            </select>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {comparison && comparison.activeFile && (
            <div className="flex items-center gap-1.5 font-mono text-[11.5px] tabular-nums whitespace-nowrap pr-1">
              <span className="text-[var(--accent)]">+{comparison.stats.added}</span>
              <span className="text-[var(--danger)]">−{comparison.stats.deleted}</span>
            </div>
          )}

          {totalHunks > 0 && (
            <div className="inline-flex items-center rounded-[10px] border border-[var(--border)] bg-[var(--bg-terminal)] overflow-hidden">
              <button
                type="button"
                onClick={() => jumpToHunk(activeHunk - 1)}
                title="Predchádzajúca zmena"
                aria-label="Predchádzajúca zmena"
                className="h-7 px-2 hover:bg-white/[0.06] text-[var(--text)]"
              >
                <ChevronUp className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
              <span className="px-1.5 text-[11px] font-mono tabular-nums text-[var(--muted)] border-x border-[var(--border)]">
                {Math.min(activeHunk + 1, totalHunks)}/{totalHunks}
              </span>
              <button
                type="button"
                onClick={() => jumpToHunk(activeHunk + 1)}
                title="Ďalšia zmena"
                aria-label="Ďalšia zmena"
                className="h-7 px-2 hover:bg-white/[0.06] text-[var(--text)]"
              >
                <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            </div>
          )}

          <div className="inline-flex items-center p-0.5 rounded-[10px] bg-[var(--bg-terminal)] border border-[var(--border)]">
            <button
              type="button"
              onClick={() => setViewMode('unified')}
              className={`h-7 px-2.5 rounded-[8px] text-[11.5px] font-medium inline-flex items-center gap-1 whitespace-nowrap ${
                viewMode === 'unified'
                  ? 'bg-[var(--surface-elevated)] text-[var(--text)]'
                  : 'text-[var(--muted)] hover:text-[var(--text)]'
              }`}
            >
              <Rows3 className="w-3 h-3" aria-hidden="true" />
              Zjednotený
            </button>
            <button
              type="button"
              onClick={() => setViewMode('side')}
              className={`h-7 px-2.5 rounded-[8px] text-[11.5px] font-medium inline-flex items-center gap-1 whitespace-nowrap ${
                viewMode === 'side'
                  ? 'bg-[var(--surface-elevated)] text-[var(--text)]'
                  : 'text-[var(--muted)] hover:text-[var(--text)]'
              }`}
            >
              <Columns2 className="w-3 h-3" aria-hidden="true" />
              Vedľa seba
            </button>
          </div>

          {viewMode === 'unified' && (
            <button
              type="button"
              onClick={() => setShowFull(v => !v)}
              className="h-8 px-2.5 rounded-[10px] border border-[var(--border)] hover:bg-white/[0.06] text-[11.5px] font-medium text-[var(--text)] inline-flex items-center gap-1 whitespace-nowrap"
            >
              <ChevronsUpDown className="w-3 h-3" aria-hidden="true" />
              {showFull ? 'Zmeny (±3)' : 'Celý súbor'}
            </button>
          )}
        </div>
      </div>

      {isLoading ? (
        <div className="flex-1 flex items-center justify-center p-8 text-[var(--muted)] text-[13px] gap-2">
          <Loader2 className="w-4 h-4 animate-spin text-[var(--accent)]" aria-hidden="true" />
          Načítavam obsah vybranej verzie…
        </div>
      ) : !comparison?.activeFile || !comparison.computed ? (
        <div className="flex-1 flex items-center justify-center p-8 text-center">
          <div className="space-y-1.5">
            <p className="text-[13.5px] font-medium text-[var(--text)]">Žiadne zmeny v kóde</p>
            <p className="text-[12.5px] text-[var(--muted)]">
              Verzia v{snapB.v} má rovnaký obsah ako{' '}
              {snapA ? `v${snapA.v}` : 'počiatočný prázdny stav'}.
            </p>
          </div>
        </div>
      ) : (
        <div ref={scrollRef} className="flex-1 overflow-auto vk-scroll-clean font-mono text-[12px] leading-[1.55]">
          {comparison.computed.coarse && (
            <div className="px-4 py-1.5 bg-[var(--amber-soft)] border-b border-[var(--amber)]/25 text-[11.5px] text-[var(--amber)]">
              Veľká zmena — zobrazený zjednodušený výpis rozdielov.
            </div>
          )}

          {viewMode === 'unified' ? (
            <table className="w-full border-collapse">
              <tbody>
                {unifiedItems.items.map((item, idx) =>
                  item.type === 'collapsed' ? (
                    <tr key={item.id} className="bg-[var(--surface)]/75 border-y border-[var(--border)]">
                      <td colSpan={3} className="px-4 py-1.5 text-[11px] text-[var(--muted)] select-none">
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
                <tr className="bg-[var(--surface)] border-b border-[var(--border)] text-[11px] text-[var(--muted)]">
                  <th className="w-10 px-2 py-1.5 text-right font-normal">#</th>
                  <th className="w-[calc(50%-2.5rem)] px-3 py-1.5 text-left font-medium border-r border-[var(--border)]">
                    {snapA ? `v${snapA.v}` : 'Prázdny stav'}
                  </th>
                  <th className="w-10 px-2 py-1.5 text-right font-normal">#</th>
                  <th className="w-[calc(50%-2.5rem)] px-3 py-1.5 text-left font-medium">
                    v{snapB.v}
                  </th>
                </tr>
              </thead>
              <tbody>
                {sideItems.rows.map((row, idx) => (
                  <tr
                    key={idx}
                    data-hunk-idx={row.hunkIdx !== undefined ? row.hunkIdx : undefined}
                    className="border-b border-white/[0.03]"
                  >
                    <td
                      className={`px-2 text-right text-[11px] text-[var(--dim)] select-none tabular-nums align-top ${
                        row.left?.kind === 'delete' ? 'bg-[var(--danger-soft)]' : ''
                      }`}
                    >
                      {row.left?.oldLine ?? ''}
                    </td>
                    <td
                      className={`px-3 whitespace-pre-wrap break-all align-top border-r border-[var(--border)] ${
                        row.left?.kind === 'delete'
                          ? 'bg-[var(--danger-soft)] text-[var(--text)]'
                          : row.left
                            ? 'text-[var(--muted)]'
                            : 'bg-[var(--bg-canvas)]'
                      }`}
                    >
                      {row.left?.text ?? ''}
                    </td>
                    <td
                      className={`px-2 text-right text-[11px] text-[var(--dim)] select-none tabular-nums align-top ${
                        row.right?.kind === 'add' ? 'bg-[var(--accent-soft)]' : ''
                      }`}
                    >
                      {row.right?.newLine ?? ''}
                    </td>
                    <td
                      className={`px-3 whitespace-pre-wrap break-all align-top ${
                        row.right?.kind === 'add'
                          ? 'bg-[var(--accent-soft)] text-[var(--text)]'
                          : row.right
                            ? 'text-[var(--muted)]'
                            : 'bg-[var(--bg-canvas)]'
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
      ? 'bg-[var(--accent-soft)] text-[var(--text)]'
      : line.kind === 'delete'
        ? 'bg-[var(--danger-soft)] text-[var(--text)]'
        : 'text-[var(--muted)]';
  const sign = line.kind === 'add' ? '+' : line.kind === 'delete' ? '−' : ' ';
  const signClass =
    line.kind === 'add'
      ? 'text-[var(--accent)]'
      : line.kind === 'delete'
        ? 'text-[var(--danger)]'
        : 'text-[var(--dim)]';

  return (
    <tr className={rowClass} data-hunk-idx={hunkIdx !== undefined ? hunkIdx : undefined}>
      <td className="w-11 px-2 text-right text-[11px] text-[var(--dim)] select-none tabular-nums align-top">
        {line.oldLine ?? ''}
      </td>
      <td className="w-11 px-2 text-right text-[11px] text-[var(--dim)] select-none tabular-nums align-top border-r border-[var(--border)]">
        {line.newLine ?? ''}
      </td>
      <td className="px-3 whitespace-pre-wrap break-all">
        <span className={`inline-block w-4 select-none ${signClass}`}>{sign}</span>
        {line.text || ' '}
      </td>
    </tr>
  );
}

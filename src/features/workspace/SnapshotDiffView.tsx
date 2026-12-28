import { useMemo, useState } from 'react';
import { ChevronsUpDown, FileDiff } from 'lucide-react';
import {
  buildDiffHunks,
  changedFiles,
  diffStats,
  lineDiff,
  parentOf,
  snapshotSources,
  type DiffSnapshot,
} from '../../lib/projectDiff';

export interface SnapshotDiffViewProps {
  snapshots: readonly DiffSnapshot[];
  activeSnapshot: DiffSnapshot | null;
}

export function SnapshotDiffView({ snapshots, activeSnapshot }: SnapshotDiffViewProps) {
  const [showFull, setShowFull] = useState(false);

  const comparison = useMemo(() => {
    if (!activeSnapshot) return null;
    const prev = parentOf([...snapshots], activeSnapshot) ?? null;
    const beforeFiles = prev ? (snapshotSources(prev) ?? []) : [];
    const afterFiles = snapshotSources(activeSnapshot) ?? [];
    const files = changedFiles(beforeFiles, afterFiles);
    const activeFile = files[0] ?? null;
    const computed = activeFile ? lineDiff(activeFile.before, activeFile.after) : null;
    const stats = computed ? diffStats(computed.lines) : { added: 0, deleted: 0, unchanged: 0 };
    const hunks = computed ? buildDiffHunks(computed.lines, 3) : [];
    return { prev, files, activeFile, computed, stats, hunks };
  }, [snapshots, activeSnapshot]);

  if (!activeSnapshot || !comparison) {
    return (
      <div className="h-full flex items-center justify-center p-8 text-center">
        <p className="text-[13px] text-[#71717A]">
          Zatiaľ nie sú k dispozícii žiadne verzie na porovnanie.
        </p>
      </div>
    );
  }

  const { prev, files, activeFile, computed, stats, hunks } = comparison;

  if (!activeFile || !computed) {
    return (
      <div className="h-full flex items-center justify-center p-8 text-center">
        <div className="space-y-1.5">
          <p className="text-[13px] font-medium text-[#D4D4D8]">Žiadne zmeny v kóde</p>
          <p className="text-[12px] text-[#71717A]">
            Verzia v{activeSnapshot.v} má rovnaký obsah ako{' '}
            {prev ? `v${prev.v}` : 'počiatočný prázdny stav'}.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="h-full flex flex-col bg-[#141416] text-[#D4D4D8]">
      <div className="px-4 py-2.5 border-b border-white/[0.07] bg-[#1B1B1E] flex flex-wrap items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <FileDiff className="w-4 h-4 text-[#4ADE80] shrink-0" aria-hidden="true" />
          <span className="font-mono text-[12px] font-medium text-[#FAFAFA] truncate">
            {activeFile.path}
          </span>
          <span className="text-[11px] font-mono text-[#71717A] whitespace-nowrap">
            {prev ? `v${prev.v} → v${activeSnapshot.v}` : `nová v${activeSnapshot.v}`}
          </span>
          {files.length > 1 && (
            <span className="text-[11px] text-[#71717A] whitespace-nowrap">
              (+{files.length - 1} ďalších súborov)
            </span>
          )}
        </div>

        <div className="flex items-center gap-3 shrink-0">
          <div className="flex items-center gap-2 font-mono text-[11px] tabular-nums whitespace-nowrap">
            <span className="text-[#4ADE80]">+{stats.added}</span>
            <span className="text-red-400">−{stats.deleted}</span>
          </div>
          {computed.coarse && (
            <span className="text-[11px] text-amber-300/90 whitespace-nowrap">
              Veľká zmena (zjednodušený výpis)
            </span>
          )}
          <button
            type="button"
            onClick={() => setShowFull(v => !v)}
            className="h-7 px-2.5 rounded-md border border-white/[0.1] hover:bg-white/[0.06] text-[11px] font-medium text-[#D4D4D8] inline-flex items-center gap-1.5 whitespace-nowrap"
          >
            <ChevronsUpDown className="w-3 h-3" aria-hidden="true" />
            {showFull ? 'Zobraziť zmeny (±3)' : 'Zobraziť celý súbor'}
          </button>
        </div>
      </div>

      <div className="flex-1 overflow-auto font-mono text-[12px] leading-[1.55]">
        {showFull ? (
          <table className="w-full border-collapse">
            <tbody>
              {computed.lines.map((line, idx) => (
                <DiffRow key={idx} line={line} />
              ))}
            </tbody>
          </table>
        ) : (
          <table className="w-full border-collapse">
            <tbody>
              {hunks.map(item =>
                item.type === 'collapsed' ? (
                  <tr key={item.id} className="bg-[#1B1B1E]/70 border-y border-white/[0.05]">
                    <td colSpan={3} className="px-4 py-1.5 text-[11px] text-[#71717A] select-none">
                      ··· {item.count} nezmenených riadkov skrytých ···
                    </td>
                  </tr>
                ) : (
                  <DiffRow
                    key={`${item.line.kind}-${item.line.oldLine ?? 'n'}-${item.line.newLine ?? 'n'}`}
                    line={item.line}
                  />
                ),
              )}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}

function DiffRow({ line }: { line: { kind: 'context' | 'add' | 'delete'; text: string; oldLine?: number; newLine?: number } }) {
  const rowClass =
    line.kind === 'add'
      ? 'bg-[#16A34A]/12 text-[#BBF7D0]'
      : line.kind === 'delete'
        ? 'bg-red-500/12 text-[#FECACA]'
        : 'text-[#A1A1AA]';
  const sign = line.kind === 'add' ? '+' : line.kind === 'delete' ? '−' : ' ';
  const signClass =
    line.kind === 'add'
      ? 'text-[#4ADE80]'
      : line.kind === 'delete'
        ? 'text-red-400'
        : 'text-[#52525B]';

  return (
    <tr className={rowClass}>
      <td className="w-11 px-2 text-right text-[11px] text-[#52525B] select-none tabular-nums align-top">
        {line.oldLine ?? ''}
      </td>
      <td className="w-11 px-2 text-right text-[11px] text-[#52525B] select-none tabular-nums align-top border-r border-white/[0.05]">
        {line.newLine ?? ''}
      </td>
      <td className="px-3 whitespace-pre-wrap break-all">
        <span className={`inline-block w-4 select-none ${signClass}`}>{sign}</span>
        {line.text || ' '}
      </td>
    </tr>
  );
}

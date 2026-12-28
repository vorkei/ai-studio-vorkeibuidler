import { useEffect, useMemo, useRef, useState } from 'react';
import { FileCode2, Search, X } from 'lucide-react';
import { fuzzyFilterItems } from './fuzzy';

export interface QuickSwitchItem {
  id: string;
  label: string;
  meta?: string;
  hint?: string;
}

export interface QuickFileSwitcherProps {
  open: boolean;
  onClose: () => void;
  items: readonly QuickSwitchItem[];
  onSelect: (item: QuickSwitchItem) => void;
  title?: string;
  placeholder?: string;
}

function renderHighlighted(text: string, indices: readonly number[]) {
  if (indices.length === 0) return text;
  const hitSet = new Set(indices);
  return text.split('').map((char, idx) =>
    hitSet.has(idx) ? (
      <span key={idx} className="text-[#4ADE80] font-semibold">
        {char}
      </span>
    ) : (
      <span key={idx}>{char}</span>
    ),
  );
}

/**
 * Keyboard-first Ctrl+P / Cmd+P quick switcher supporting Slovak diacritics-insensitive
 * fuzzy matching via fuzzyFilterItems.
 */
export function QuickFileSwitcher({
  open,
  onClose,
  items,
  onSelect,
  title = 'Rýchly prechod',
  placeholder = 'Hľadaj súbor, šablónu alebo verziu…',
}: QuickFileSwitcherProps) {
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  const matches = useMemo(
    () => fuzzyFilterItems(query, items, item => item.label, 40),
    [query, items],
  );

  useEffect(() => {
    if (!open) return;
    setQuery('');
    setActiveIndex(0);
    requestAnimationFrame(() => inputRef.current?.focus());
  }, [open]);

  useEffect(() => {
    if (activeIndex >= matches.length) {
      setActiveIndex(0);
    }
  }, [activeIndex, matches.length]);

  if (!open) return null;

  const commit = (idx: number) => {
    const selected = matches[idx];
    if (!selected) return;
    onSelect(selected.item);
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center pt-[12vh] px-4 bg-black/65 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onClick={onClose}
    >
      <div
        className="w-full max-w-[520px] rounded-[12px] border border-white/[0.12] bg-[#1B1B1E] shadow-2xl overflow-hidden"
        onClick={e => e.stopPropagation()}
      >
        <div className="h-12 px-3.5 border-b border-white/[0.08] flex items-center gap-2.5">
          <Search className="w-4 h-4 text-[#71717A] shrink-0" aria-hidden="true" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={e => {
              setQuery(e.target.value);
              setActiveIndex(0);
            }}
            onKeyDown={e => {
              if (e.key === 'Escape') {
                e.preventDefault();
                onClose();
              } else if (e.key === 'ArrowDown') {
                e.preventDefault();
                setActiveIndex(prev => (matches.length ? (prev + 1) % matches.length : 0));
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                setActiveIndex(prev =>
                  matches.length ? (prev - 1 + matches.length) % matches.length : 0,
                );
              } else if (e.key === 'Enter') {
                e.preventDefault();
                commit(activeIndex);
              }
            }}
            placeholder={placeholder}
            className="flex-1 bg-transparent text-[13px] text-[#FAFAFA] placeholder:text-[#71717A] focus:outline-none"
          />
          <button
            type="button"
            onClick={onClose}
            aria-label="Zavrieť vyhľadávanie"
            className="p-1 rounded-md text-[#71717A] hover:text-[#FAFAFA] hover:bg-white/[0.06]"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        <ul className="max-h-[300px] overflow-y-auto p-1.5" role="listbox">
          {matches.length === 0 ? (
            <li className="px-3 py-6 text-center text-[12px] text-[#71717A]">
              Žiadna zhoda pre „{query}“.
            </li>
          ) : (
            matches.map(({ item, match }, idx) => {
              const active = idx === activeIndex;
              return (
                <li key={item.id} role="option" aria-selected={active}>
                  <button
                    type="button"
                    onMouseEnter={() => setActiveIndex(idx)}
                    onClick={() => commit(idx)}
                    className={`w-full px-3 py-2 rounded-lg text-left flex items-center gap-2.5 transition-colors ${
                      active ? 'bg-[#16A34A]/15 text-[#FAFAFA]' : 'text-[#D4D4D8] hover:bg-white/[0.04]'
                    }`}
                  >
                    <FileCode2
                      className={`w-4 h-4 shrink-0 ${active ? 'text-[#4ADE80]' : 'text-[#71717A]'}`}
                      aria-hidden="true"
                    />
                    <span className="flex-1 min-w-0 truncate text-[13px]">
                      {renderHighlighted(item.label, match.indices)}
                    </span>
                    {item.meta && (
                      <span className="font-mono text-[11px] text-[#71717A] whitespace-nowrap shrink-0">
                        {item.meta}
                      </span>
                    )}
                  </button>
                </li>
              );
            })
          )}
        </ul>

        <div className="px-3.5 py-2 border-t border-white/[0.06] bg-[#171717] flex items-center justify-between text-[11px] text-[#71717A]">
          <span>↑↓ pohyb · Enter vybrať · Esc zavrieť</span>
          <span className="font-mono">Ctrl+P</span>
        </div>
      </div>
    </div>
  );
}

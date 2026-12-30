import { useEffect, useId, useMemo, useState } from 'react';
import { X } from 'lucide-react';
import { Dialog, IconButton } from '../../components/ui';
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
      <span key={idx} className="text-accent font-semibold">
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
  const listId = useId();

  const matches = useMemo(
    () => fuzzyFilterItems(query, items, item => item.label, 40),
    [query, items],
  );

  useEffect(() => {
    if (!open) return;
    setQuery('');
    setActiveIndex(0);
  }, [open]);

  useEffect(() => {
    if (activeIndex >= matches.length) {
      setActiveIndex(0);
    }
  }, [activeIndex, matches.length]);

  const commit = (idx: number) => {
    const selected = matches[idx];
    if (!selected) return;
    onClose();
    onSelect(selected.item);
  };

  const optionId = (idx: number) => `${listId}-${idx}`;
  const move = (step: number) => {
    if (matches.length === 0) return;
    const next = (activeIndex + step + matches.length) % matches.length;
    setActiveIndex(next);
    document.getElementById(optionId(next))?.scrollIntoView({ block: 'nearest' });
  };

  return (
    <Dialog open={open} onClose={onClose} title={title} bare>
      <div className="pl-5 pr-2 py-2 border-b border-line flex items-center gap-2">
        <input
          data-autofocus
          type="text"
          role="combobox"
          aria-expanded="true"
          aria-controls={listId}
          aria-activedescendant={matches.length > 0 ? optionId(activeIndex) : undefined}
          aria-label={title}
          value={query}
          onChange={e => {
            setQuery(e.target.value);
            setActiveIndex(0);
          }}
          onKeyDown={e => {
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
              e.preventDefault();
              move(e.key === 'ArrowDown' ? 1 : -1);
            } else if (e.key === 'Enter') {
              e.preventDefault();
              commit(activeIndex);
            }
          }}
          placeholder={placeholder}
          className="flex-1 min-w-0 min-h-10 bg-transparent text-body text-ink focus-visible:outline-none"
        />
        <IconButton label="Zavrieť vyhľadávanie" onClick={onClose}>
          <X aria-hidden="true" />
        </IconButton>
      </div>

      <ul id={listId} role="listbox" aria-label="Výsledky" className="h-80 overflow-y-auto vk-scroll-clean p-2">
        {matches.map(({ item, match }, idx) => (
          <li
            key={item.id}
            id={optionId(idx)}
            role="option"
            aria-selected={idx === activeIndex}
            onMouseEnter={() => setActiveIndex(idx)}
            onClick={() => commit(idx)}
            className={`min-h-11 px-3 py-2 rounded-sm flex items-center gap-3 cursor-pointer ${
              idx === activeIndex ? 'bg-hover text-ink' : 'text-muted'
            }`}
          >
            <span className="flex-1 min-w-0 truncate text-ui">{renderHighlighted(item.label, match.indices)}</span>
            {item.meta && <span className="text-caption text-muted whitespace-nowrap">{item.meta}</span>}
          </li>
        ))}
      </ul>
      {matches.length === 0 && (
        <p role="status" className="absolute inset-x-0 top-24 text-center text-ui text-muted">
          Pre „{query}“ sa nič nenašlo.
        </p>
      )}
      <p className="hidden lg:block px-5 py-3 border-t border-line text-caption text-muted">
        Šípkami vyberieš, Enter otvorí, Esc zavrie.
      </p>
    </Dialog>
  );
}

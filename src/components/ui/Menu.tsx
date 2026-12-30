import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { Check } from 'lucide-react';
import { useLayer } from './layers';

export interface MenuAction {
  id: string;
  label: string;
  hint?: string;
  icon?: ReactNode;
  /** Given for a choice of one; the chosen item has a tick. */
  checked?: boolean;
  danger?: boolean;
  disabled?: boolean;
  /** Offered only where the side navigation is not on the screen. */
  compactOnly?: boolean;
  onSelect: () => void;
}

export interface MenuTriggerProps {
  'aria-haspopup': 'menu';
  'aria-expanded': boolean;
  'aria-controls': string | undefined;
  onClick: () => void;
}

interface MenuProps {
  label: string;
  items: MenuAction[];
  trigger: (props: MenuTriggerProps) => ReactNode;
  side?: 'top' | 'bottom';
  align?: 'start' | 'end';
  header?: ReactNode;
  className?: string;
  /** For a menu that opens also in another way than by its button. */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}

/** Arrows, Home and End move in it; Escape, Tab and a press elsewhere close it. */
export function Menu({ label, items, trigger, side = 'bottom', align = 'end', header, className = '', ...control }: MenuProps) {
  const [ownOpen, setOwnOpen] = useState(false);
  const open = control.open ?? ownOpen;
  const setOpen = control.onOpenChange ?? setOwnOpen;
  const id = useId();
  const root = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const close = useRef(setOpen);
  useEffect(() => {
    close.current = setOpen;
  });
  useLayer(open, list, () => setOpen(false), false);

  useEffect(() => {
    if (!open) return;
    const buttons = list.current?.querySelectorAll<HTMLElement>('[role^="menuitem"]:not(:disabled)');
    const chosen = [...(buttons ?? [])].find(item => item.getAttribute('aria-checked') === 'true');
    (chosen ?? buttons?.[0])?.focus({ preventScroll: true });
    const onPointerDown = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) close.current(false);
    };
    document.addEventListener('pointerdown', onPointerDown);
    return () => document.removeEventListener('pointerdown', onPointerDown);
  }, [open]);

  const onKeyDown = (event: KeyboardEvent) => {
    const buttons = [...(list.current?.querySelectorAll<HTMLElement>('[role^="menuitem"]:not(:disabled)') ?? [])];
    const at = buttons.indexOf(document.activeElement as HTMLElement);
    const next = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: -1 }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    buttons.at(next % buttons.length)?.focus();
  };

  return (
    <div ref={root} className={`relative ${className}`}>
      {trigger({
        'aria-haspopup': 'menu',
        'aria-expanded': open,
        'aria-controls': open ? id : undefined,
        onClick: () => setOpen(!open),
      })}
      {open && (
        <div
          className={`vk-glass shadow-pop animate-rise absolute z-40 w-64 max-w-[calc(100vw-2rem)] rounded-lg p-2 ${
            side === 'top' ? 'bottom-full mb-2' : 'top-full mt-2'
          } ${align === 'end' ? 'right-0' : 'left-0'}`}
        >
          {header}
          <div ref={list} id={id} role="menu" aria-label={label} onKeyDown={onKeyDown} className="flex flex-col">
            {items.map(item => (
              <button
                key={item.id}
                type="button"
                role={item.checked === undefined ? 'menuitem' : 'menuitemradio'}
                aria-checked={item.checked}
                disabled={item.disabled}
                tabIndex={-1}
                onClick={() => {
                  setOpen(false);
                  item.onSelect();
                }}
                className={`min-h-10 px-3 py-2 rounded-sm flex items-center gap-3 text-left text-ui hover:bg-hover focus-visible:bg-hover focus-visible:outline-none disabled:opacity-45 [&>svg]:w-4 [&>svg]:h-4 [&>svg]:shrink-0 ${item.compactOnly ? 'lg:hidden' : ''} ${
                  item.danger ? 'text-danger' : item.checked ? 'text-accent' : 'text-ink'
                }`}
              >
                {item.icon}
                <span className="min-w-0 flex-1">
                  <span className="block font-medium">{item.label}</span>
                  {item.hint && <span className="block text-caption text-muted">{item.hint}</span>}
                </span>
                {item.checked && <Check aria-hidden="true" />}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

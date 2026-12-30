import type { KeyboardEvent, ReactNode } from 'react';

interface SegmentedProps<T extends string> {
  label: string;
  /** Tabs show a part of the screen, radios choose a value, toggles are plain pressed buttons. */
  kind: 'tab' | 'radio' | 'toggle';
  options: ReadonlyArray<{ id: T; label: string; icon?: ReactNode; hint?: string; mark?: ReactNode; iconOnly?: boolean }>;
  value: T | null;
  onChange: (id: T) => void;
  className?: string;
}

const ROLE = { tab: ['tablist', 'tab', 'aria-selected'], radio: ['radiogroup', 'radio', 'aria-checked'], toggle: ['group', undefined, 'aria-pressed'] } as const;

/** Tabs and radios are one stop for Tab and arrows move inside. */
export function Segmented<T extends string>({ label, kind, options, value, onChange, className = '' }: SegmentedProps<T>) {
  const [group, role, state] = ROLE[kind];
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (kind === 'toggle') return;
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
    if (!step) return;
    event.preventDefault();
    const buttons = [...event.currentTarget.querySelectorAll('button')];
    const next = (buttons.indexOf(document.activeElement as HTMLButtonElement) + step + options.length) % options.length;
    buttons[next].focus();
    onChange(options[next].id);
  };
  const stop = options.some(option => option.id === value) ? value : options[0]?.id;

  return (
    <div
      role={group}
      aria-label={label}
      onKeyDown={onKeyDown}
      className={`inline-flex items-stretch gap-1 p-1 rounded-pill bg-surface border border-line ${className}`}
    >
      {options.map(option => {
        const active = option.id === value;
        return (
          <button
            key={option.id}
            type="button"
            role={role}
            aria-label={option.iconOnly ? option.label : undefined}
            title={option.hint ?? (option.iconOnly ? option.label : undefined)}
            {...{ [state]: active }}
            tabIndex={kind === 'toggle' || option.id === stop ? 0 : -1}
            onClick={() => onChange(option.id)}
            className={`flex-1 min-h-7 px-3 rounded-pill inline-flex items-center justify-center gap-2 text-ui font-medium whitespace-nowrap [&>svg]:w-4 [&>svg]:h-4 ${
              active ? 'bg-raised text-ink' : 'text-muted hover:text-ink'
            }`}
          >
            {option.icon}
            {!option.iconOnly && option.label}
            {option.mark}
          </button>
        );
      })}
    </div>
  );
}

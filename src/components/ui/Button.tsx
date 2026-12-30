import type { ComponentProps, ReactNode } from 'react';
import { Loader2 } from 'lucide-react';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'light';

const LOOK: Record<ButtonVariant, string> = {
  primary: 'bg-accent text-accent-ink font-semibold hover:opacity-90',
  secondary: 'bg-raised text-ink font-medium border border-line-strong hover:border-dim',
  ghost: 'text-muted font-medium hover:bg-hover hover:text-ink',
  danger: 'bg-danger-soft text-danger font-semibold hover:opacity-90',
  /** Only for signing in with another company, whose sign must stand on white. */
  light: 'bg-paper text-canvas font-semibold hover:opacity-90',
};

const SHAPE =
  'inline-flex items-center justify-center shrink-0 rounded-pill select-none transition-[transform,opacity] active:scale-[0.97] disabled:opacity-45 disabled:active:scale-100';

const SIZE = { tight: 'min-h-9 px-3', sm: 'min-h-9 px-4', md: 'min-h-11 px-5' } as const;

interface ButtonProps extends ComponentProps<'button'> {
  variant?: ButtonVariant;
  size?: keyof typeof SIZE;
  icon?: ReactNode;
  busy?: boolean;
}

/** On a phone and a tablet index.css makes every button at least 44 px high. */
export function Button({ variant = 'secondary', size = 'sm', icon, busy, className = '', children, ...rest }: ButtonProps) {
  return (
    <button
      type="button"
      className={`${SHAPE} ${LOOK[variant]} ${SIZE[size]} gap-2 text-ui whitespace-nowrap ${className}`}
      {...rest}
    >
      {busy ? <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" /> : icon}
      {children}
    </button>
  );
}

interface IconButtonProps extends Omit<ComponentProps<'button'>, 'aria-label' | 'title'> {
  /** Read out loud and shown when the pointer rests on the button. */
  label: string;
  variant?: ButtonVariant;
}

export function IconButton({ label, variant = 'ghost', className = '', children, ...rest }: IconButtonProps) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      className={`${SHAPE} ${LOOK[variant]} w-9 h-9 [&>svg]:w-4 [&>svg]:h-4 ${className}`}
      {...rest}
    >
      {children}
    </button>
  );
}

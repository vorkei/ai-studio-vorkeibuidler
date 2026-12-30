import { useEffect, useRef, type ComponentProps, type ReactNode } from 'react';
import { AlertTriangle, CheckCircle2, CloudOff, X } from 'lucide-react';
import { IconButton } from './Button';

export function Card({ className = '', ...rest }: ComponentProps<'div'>) {
  return <div className={`bg-surface border border-line rounded-lg ${className}`} {...rest} />;
}

export function EmptyState({ icon, title, children, action }: { icon?: ReactNode; title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center text-center gap-2 px-6 py-8">
      {icon && <span className="mb-1 text-dim [&>svg]:w-6 [&>svg]:h-6">{icon}</span>}
      <p className="text-body font-semibold text-ink">{title}</p>
      {children && <p className="text-ui text-muted max-w-sm">{children}</p>}
      {action && <div className="pt-2">{action}</div>}
    </div>
  );
}

/** A grey shape in the place of content that is on its way. */
export const Skeleton = ({ className = '' }: { className?: string }) => (
  <span aria-hidden="true" className={`block rounded-sm bg-raised animate-breathe ${className}`} />
);

const TONE = {
  info: { box: 'border-line bg-surface', mark: null },
  ok: { box: 'border-accent/35 bg-accent-soft', mark: <CheckCircle2 className="text-accent" aria-hidden="true" /> },
  warn: { box: 'border-amber/35 bg-amber-soft', mark: <AlertTriangle className="text-amber" aria-hidden="true" /> },
  offline: { box: 'border-amber/35 bg-amber-soft', mark: <CloudOff className="text-amber" aria-hidden="true" /> },
  error: { box: 'border-danger/35 bg-danger-soft', mark: <AlertTriangle className="text-danger" aria-hidden="true" /> },
} as const;

interface NoticeProps {
  tone: keyof typeof TONE;
  children: ReactNode;
  actions?: ReactNode;
  onClose?: () => void;
  closeLabel?: string;
  /** Without it the notice is not read out loud when it appears. */
  role?: 'status' | 'alert' | 'region';
  label?: string;
  className?: string;
}

/** A message in the page with what can be done about it. */
export function Notice({ tone, children, actions, onClose, closeLabel = 'Zavrieť upozornenie', role, label, className = '' }: NoticeProps) {
  const { box, mark } = TONE[tone];
  return (
    <div
      role={role}
      aria-label={label}
      className={`rounded-md border px-4 py-2 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 text-ui text-ink ${box} ${className}`}
    >
      <div className="flex items-start gap-3 min-w-0 flex-1 basis-60 py-1 [&>svg]:w-4 [&>svg]:h-4 [&>svg]:translate-y-px [&>svg]:shrink-0">
        {mark}
        <div className="min-w-0 break-words">{children}</div>
      </div>
      {(actions || onClose) && (
        <div className="flex flex-wrap items-center gap-2 ml-auto">
          {actions}
          {onClose && (
            <IconButton label={closeLabel} onClick={onClose}>
              <X aria-hidden="true" />
            </IconButton>
          )}
        </div>
      )}
    </div>
  );
}

/** Over the header, so it never covers the send button, the tabs or the keyboard of the phone. */
export function Toasts({ items, children }: { items: ReadonlyArray<{ id: string; msg: string; kind: string }>; children?: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  // Safari moves the page up under the keyboard, so the top of the screen is then elsewhere.
  useEffect(() => {
    const view = window.visualViewport;
    if (!view) return;
    const follow = () => {
      if (box.current) box.current.style.transform = view.offsetTop > 0 ? `translateY(${view.offsetTop}px)` : '';
    };
    view.addEventListener('scroll', follow);
    view.addEventListener('resize', follow);
    return () => {
      view.removeEventListener('scroll', follow);
      view.removeEventListener('resize', follow);
    };
  }, []);

  return (
    <div
      ref={box}
      id="toasts"
      aria-live="polite"
      className="fixed top-[calc(0.5rem+env(safe-area-inset-top))] inset-x-4 z-60 flex flex-col items-center gap-2 pointer-events-none"
    >
      {children}
      {items.map(item => (
        <div key={item.id} className="vk-glass shadow-pop animate-rise rounded-lg px-4 py-2 max-w-md flex items-center gap-2 text-ui text-ink">
          <span
            className={`vk-status-dot ${item.kind === 'err' ? 'bg-danger' : item.kind === 'warn' ? 'bg-amber' : ''}`}
            aria-hidden="true"
          />
          {item.msg}
        </div>
      ))}
    </div>
  );
}

export const Wordmark = ({ className = '' }: { className?: string }) => (
  <span className={`font-bold tracking-tight text-ink whitespace-nowrap ${className}`}>
    VORKEI<span className="text-accent">.</span>
  </span>
);

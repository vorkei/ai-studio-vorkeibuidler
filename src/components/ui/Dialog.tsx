import { useId, useRef, useState, type PointerEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { useBackToClose } from '../../lib/navigation';
import { IconButton } from './Button';
import { useLayer } from './layers';

const PLACE = {
  /** On a phone it slides from the bottom edge, elsewhere it stands in the middle. */
  center: {
    around: 'items-end justify-center sm:items-center sm:p-4',
    panel: 'w-full max-h-[90dvh] rounded-t-xl sm:rounded-xl max-sm:border-x-0 max-sm:border-b-0 max-sm:animate-sheet sm:animate-rise',
  },
  left: { around: 'justify-start', panel: 'w-72 max-w-[85vw] h-full animate-fade border-y-0 border-l-0' },
  right: { around: 'justify-end', panel: 'w-80 max-w-[90vw] h-full animate-fade border-y-0 border-r-0' },
} as const;

const WIDTH = { sm: 'sm:max-w-md', md: 'sm:max-w-lg', lg: 'sm:max-w-2xl' } as const;

interface DialogProps {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: ReactNode;
  children?: ReactNode;
  /** Buttons that stay visible under the scrolled content. */
  footer?: ReactNode;
  place?: keyof typeof PLACE;
  width?: keyof typeof WIDTH;
  closeLabel?: string;
  /** Address shown while the window is open. */
  path?: string;
  /** The content draws its own head. */
  bare?: boolean;
}

const SWIPE_AWAY_PX = 80;

/** The only window of the app: keeps the focus inside, closes by Escape, Back, a swipe or a press beside it. */
export function Dialog({
  open,
  onClose,
  title,
  description,
  children,
  footer,
  place = 'center',
  width = 'md',
  closeLabel = 'Zavrieť panel',
  path,
  bare = false,
}: DialogProps) {
  const id = useId();
  const panel = useRef<HTMLDivElement>(null);
  const startY = useRef<number | null>(null);
  const [dragY, setDragY] = useState(0);
  useBackToClose(open, onClose, path);
  useLayer(open, panel, onClose, true);
  if (!open) return null;

  const drag =
    place === 'center'
      ? {
          onPointerDown: (event: PointerEvent) => {
            if (event.pointerType !== 'touch') return;
            startY.current = event.clientY;
          },
          onPointerMove: (event: PointerEvent) => {
            if (startY.current !== null) setDragY(Math.max(0, event.clientY - startY.current));
          },
          onPointerUp: () => {
            startY.current = null;
            setDragY(0);
            if (dragY > SWIPE_AWAY_PX) onClose();
          },
          onPointerCancel: () => {
            startY.current = null;
            setDragY(0);
          },
        }
      : {};

  return createPortal(
    <div
      className={`fixed inset-0 z-50 flex bg-scrim animate-fade ${PLACE[place].around}`}
      onClick={event => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-labelledby={bare ? undefined : `${id}-title`}
        aria-label={bare ? title : undefined}
        aria-describedby={description ? `${id}-text` : undefined}
        tabIndex={-1}
        style={dragY > 0 ? { transform: `translateY(${dragY}px)` } : undefined}
        className={`vk-glass shadow-pop flex flex-col overflow-hidden outline-none ${PLACE[place].panel} ${place === 'center' ? WIDTH[width] : ''}`}
      >
        {!bare && (
          <div className="shrink-0 px-5 pt-3 sm:pt-4 pb-3 border-b border-line max-sm:touch-none" {...drag}>
            {place === 'center' && <span className="sm:hidden block mx-auto mb-2 w-10 h-1 rounded-pill bg-line-strong" aria-hidden="true" />}
            <div className="flex items-center justify-between gap-3">
              <h2 id={`${id}-title`} className="text-body font-semibold truncate">
                {title}
              </h2>
              <IconButton label={closeLabel} onClick={onClose} className="-mr-2">
                <X aria-hidden="true" />
              </IconButton>
            </div>
            {description && (
              <p id={`${id}-text`} className="text-ui text-muted">
                {description}
              </p>
            )}
          </div>
        )}
        {bare ? children : children && <div className="flex-1 min-h-0 overflow-y-auto vk-scroll-clean p-5">{children}</div>}
        {footer && (
          <div className="shrink-0 px-5 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] border-t border-line flex flex-wrap items-center justify-end gap-2">
            {footer}
          </div>
        )}
        {!footer && !bare && <div className="shrink-0 h-[env(safe-area-inset-bottom)]" />}
      </div>
    </div>,
    document.body,
  );
}

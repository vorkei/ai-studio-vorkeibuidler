import { useEffect, useRef, useState, type ReactNode, type TouchEvent } from 'react';
import { X } from 'lucide-react';

export interface MobileBottomSheetProps {
  open: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
}

const DISMISS_DISTANCE_PX = 76;
const DISMISS_VELOCITY = 0.45;

/**
 * Ergonomic mobile bottom sheet with rounded-t-2xl, backdrop blur, drag handle,
 * safe-area bottom padding, and >= 44x44px touch targets.
 * Dismissable via swipe down, backdrop click, or Escape key.
 */
export function MobileBottomSheet({ open, onClose, title, children }: MobileBottomSheetProps) {
  const [dragY, setDragY] = useState(0);
  const [dragging, setDragging] = useState(false);
  const startYRef = useRef<number | null>(null);
  const startTimeRef = useRef<number>(0);
  const previousFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!open) return;
    previousFocusRef.current = document.activeElement as HTMLElement | null;
    setDragY(0);
    setDragging(false);

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      if (previousFocusRef.current?.isConnected) {
        previousFocusRef.current.focus({ preventScroll: true });
      }
    };
  }, [open, onClose]);

  if (!open) return null;

  const onTouchStart = (e: TouchEvent<HTMLElement>) => {
    const touch = e.touches[0];
    if (!touch) return;
    startYRef.current = touch.clientY;
    startTimeRef.current = performance.now();
    setDragging(true);
  };

  const onTouchMove = (e: TouchEvent<HTMLElement>) => {
    if (startYRef.current === null) return;
    const touch = e.touches[0];
    if (!touch) return;
    const delta = touch.clientY - startYRef.current;
    setDragY(Math.max(0, delta));
  };

  const onTouchEnd = (e: TouchEvent<HTMLElement>) => {
    const startY = startYRef.current;
    startYRef.current = null;
    setDragging(false);
    const touch = e.changedTouches[0];
    if (startY === null || !touch) {
      setDragY(0);
      return;
    }
    const delta = touch.clientY - startY;
    const elapsed = Math.max(16, performance.now() - startTimeRef.current);
    const velocity = delta / elapsed;

    if (delta > DISMISS_DISTANCE_PX || (velocity > DISMISS_VELOCITY && delta > 24)) {
      setDragY(0);
      onClose();
    } else {
      setDragY(0);
    }
  };

  const onTouchCancel = () => {
    startYRef.current = null;
    setDragging(false);
    setDragY(0);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/55 backdrop-blur-[3px]"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onClick={onClose}
    >
      <div
        className="w-full max-w-[540px] max-h-[82dvh] flex flex-col rounded-t-2xl border-t border-x border-white/[0.12] bg-[#1B1B1E]/95 backdrop-blur-md shadow-[0_-12px_40px_rgba(0,0,0,0.55)]"
        style={{
          transform: dragY > 0 ? `translateY(${dragY}px)` : undefined,
          transition: dragging ? 'none' : 'transform 220ms cubic-bezier(0.16, 1, 0.3, 1)',
          paddingBottom: 'max(1rem, env(safe-area-inset-bottom))',
        }}
        onClick={e => e.stopPropagation()}
      >
        {/* Drag handle zone (>= 44px touch height) */}
        <div
          className="min-h-[44px] px-4 pt-2 pb-1 flex flex-col items-center justify-center shrink-0 select-none touch-none cursor-grab active:cursor-grabbing"
          onTouchStart={onTouchStart}
          onTouchMove={onTouchMove}
          onTouchEnd={onTouchEnd}
          onTouchCancel={onTouchCancel}
        >
          <span className="w-10 h-1 rounded-full bg-white/[0.22] mb-2" aria-hidden="true" />
          <div className="w-full flex items-center justify-between gap-2">
            <h2 className="text-[14px] font-semibold text-[#FAFAFA] truncate">{title}</h2>
            <button
              type="button"
              onClick={onClose}
              aria-label="Zavrieť panel"
              className="min-w-[44px] min-h-[44px] w-11 h-11 -mr-2 rounded-lg flex items-center justify-center text-[#A1A1AA] hover:text-[#FAFAFA] hover:bg-white/[0.08] transition-colors shrink-0"
            >
              <X className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto px-4 pt-2 pb-2 space-y-4">{children}</div>
      </div>
    </div>
  );
}

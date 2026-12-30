import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react';

/**
 * Everything that lies over the screen: windows and menus, the newest last. Only the top one hears
 * Escape and keeps the focus, so closing it never closes the one under it.
 */
interface Layer {
  element: () => HTMLElement | null;
  close: () => void;
  /** A window keeps the focus inside; a menu lets it go and closes. */
  modal: boolean;
}

const layers: Layer[] = [];

const FOCUSABLE =
  'a[href], button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), summary, [tabindex]:not([tabindex="-1"])';

const focusable = (root: HTMLElement) =>
  [...root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(el => el.tabIndex >= 0 && el.getClientRects().length > 0);

function onKeyDown(event: KeyboardEvent): void {
  const top = layers.at(-1);
  const root = top?.element();
  if (!top || !root) return;
  if (event.key === 'Escape') {
    event.preventDefault();
    event.stopPropagation();
    top.close();
    return;
  }
  if (event.key !== 'Tab') return;
  if (!top.modal) {
    top.close();
    return;
  }
  const items = focusable(root);
  const edge = event.shiftKey ? items[0] : items.at(-1);
  const active = document.activeElement;
  if (items.length > 0 && active !== edge && active !== root && root.contains(active)) return;
  if (active === root && !event.shiftKey && items.length > 0) return;
  event.preventDefault();
  (event.shiftKey ? items.at(-1) : items[0])?.focus();
}

function onFocusIn(event: FocusEvent): void {
  const top = layers.at(-1);
  const root = top?.element();
  if (!top?.modal || !root || root.contains(event.target as Node)) return;
  (focusable(root)[0] ?? root).focus();
}

/** Puts the element on top while it is open and gives the focus back to what opened it. */
export function useLayer(open: boolean, ref: RefObject<HTMLElement | null>, onClose: () => void, modal: boolean): void {
  const latest = useRef(onClose);
  useEffect(() => {
    latest.current = onClose;
  });

  // Before painting, so a menu gives the focus back before the window it opened remembers it.
  useLayoutEffect(() => {
    if (!open) return;
    const opener = document.activeElement as HTMLElement | null;
    const layer: Layer = { element: () => ref.current, close: () => latest.current(), modal };
    if (layers.length === 0) {
      document.addEventListener('keydown', onKeyDown, true);
      document.addEventListener('focusin', onFocusIn);
    }
    layers.push(layer);
    const root = ref.current;
    if (modal && root && !root.contains(document.activeElement)) {
      (root.querySelector<HTMLElement>('[data-autofocus]') ?? root).focus({ preventScroll: true });
    }
    return () => {
      const heldFocus = !document.activeElement || document.activeElement === document.body || root?.contains(document.activeElement);
      layers.splice(layers.indexOf(layer), 1);
      if (layers.length === 0) {
        document.removeEventListener('keydown', onKeyDown, true);
        document.removeEventListener('focusin', onFocusIn);
      }
      if (heldFocus && opener?.isConnected) opener.focus({ preventScroll: true });
    };
  }, [open, ref, modal]);
}

import { useEffect, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';

const CHAT = { key: 'vorkei-chat-width', min: 320, max: 640, normal: 384, step: 24 };
const HISTORY_KEY = 'vorkei-history-shown';
/** From this width the history has a place of its own next to the preview. */
export const HISTORY_RAIL_FROM = 1280;

const limited = (width: number) => Math.round(Math.min(CHAT.max, Math.max(CHAT.min, width)));

export function useChatWidth(): [number, (width: number) => void] {
  const [width, setWidth] = useState(() => limited(Number(localStorage.getItem(CHAT.key)) || CHAT.normal));
  return [
    width,
    next => {
      setWidth(limited(next));
      localStorage.setItem(CHAT.key, String(limited(next)));
    },
  ];
}

export function useHistoryShown(): [boolean, (shown: boolean) => void] {
  const [shown, setShown] = useState(() => {
    const kept = localStorage.getItem(HISTORY_KEY);
    return kept === null ? window.innerWidth >= 1536 : kept === '1';
  });
  return [
    shown,
    next => {
      setShown(next);
      localStorage.setItem(HISTORY_KEY, next ? '1' : '0');
    },
  ];
}

/** The line between the chat and the preview: drag it, or use the arrows, Home and End. */
export function SplitHandle({ width, onChange }: { width: number; onChange: (width: number) => void }) {
  const [from, setFrom] = useState<{ x: number; width: number } | null>(null);
  const onKeyDown = (event: KeyboardEvent) => {
    const next = {
      ArrowLeft: width - CHAT.step,
      ArrowRight: width + CHAT.step,
      Home: CHAT.min,
      End: CHAT.max,
    }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    onChange(next);
  };
  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label="Šírka chatu"
      aria-valuemin={CHAT.min}
      aria-valuemax={CHAT.max}
      aria-valuenow={width}
      tabIndex={0}
      title="Potiahni a zmeň šírku chatu, dvojklik ju vráti"
      onKeyDown={onKeyDown}
      onDoubleClick={() => onChange(CHAT.normal)}
      onPointerDown={(event: PointerEvent<HTMLDivElement>) => {
        event.currentTarget.setPointerCapture(event.pointerId);
        setFrom({ x: event.clientX, width });
      }}
      onPointerMove={event => {
        if (from) onChange(from.width + event.clientX - from.x);
      }}
      onPointerUp={() => setFrom(null)}
      onPointerCancel={() => setFrom(null)}
      className="hidden lg:flex w-2 -mx-1 z-10 shrink-0 items-center justify-center cursor-col-resize touch-none group"
    >
      <span className={`w-px h-full ${from ? 'bg-accent' : 'bg-line group-hover:bg-dim'}`} aria-hidden="true" />
      {/* The preview runs in a process of its own in Chrome and would take the pointer in spite of the capture. */}
      {from && <span className="fixed inset-0 cursor-col-resize" aria-hidden="true" />}
    </div>
  );
}

export const DEVICES = [
  { id: 'phone', label: 'Mobil', width: 390 },
  { id: 'tablet', label: 'Tablet', width: 820 },
  { id: 'full', label: 'Celá šírka', width: null },
] as const;
export type DeviceId = (typeof DEVICES)[number]['id'];

/** Shows the app as wide as on the chosen device; a wider one than the panel is scaled down. */
export function DeviceStage({ device, children }: { device: DeviceId; children: ReactNode }) {
  const [box, setBox] = useState<HTMLDivElement | null>(null);
  const [room, setRoom] = useState(0);
  useEffect(() => {
    if (!box) return;
    const observer = new ResizeObserver(([entry]) => setRoom(entry.contentRect.width));
    observer.observe(box);
    return () => observer.disconnect();
  }, [box]);

  const width = DEVICES.find(item => item.id === device)?.width ?? null;
  const scale = width && room ? Math.min(1, room / width) : 1;
  return (
    <div ref={setBox} className={`h-full overflow-hidden flex justify-center ${width ? 'bg-outer' : ''}`}>
      <div
        data-device={device}
        className="shrink-0 h-full origin-top"
        style={width ? { width, height: `${100 / scale}%`, transform: `scale(${scale})` } : { width: '100%' }}
      >
        {children}
      </div>
    </div>
  );
}

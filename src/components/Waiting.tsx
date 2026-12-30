import { Notice, Wordmark } from './ui';

/** Every screen has exactly one h1, also the one that only waits. index.html shows the same before the scripts load. */
export function Waiting({ full = false, children }: { full?: boolean; children: string }) {
  return (
    <main className={`${full ? 'h-[100dvh]' : 'flex-1 min-h-0'} w-full bg-canvas text-ink flex flex-col items-center justify-center gap-2 px-6`}>
      <h1>
        <Wordmark className="text-title" />
      </h1>
      <p className="text-ui text-muted animate-breathe" role="status">
        {children}
      </p>
    </main>
  );
}

export function Unavailable({ message = 'Služba prihlásenia je momentálne nedostupná.' }: { message?: string }) {
  return (
    <main className="h-[100dvh] w-full bg-canvas text-ink flex flex-col items-center justify-center gap-4 px-6">
      <h1>
        <Wordmark className="text-title" />
      </h1>
      <Notice tone="error" role="alert" className="max-w-md">
        {message}
      </Notice>
    </main>
  );
}

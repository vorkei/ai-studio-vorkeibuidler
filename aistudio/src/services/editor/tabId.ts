/* Identity of this browser tab. sessionStorage keeps it across a reload; "Duplicate tab" copies it,
   so a Web Lock decides who owns it and the copy gets a new one. */
const KEY = 'vorkei:tab';
const LOCK = 'vorkei:tab:';
const locks = () => (typeof navigator === 'undefined' ? undefined : navigator.locks);
let own: Promise<string> | undefined;

/** Holds the lock until the page goes away. */
function hold(id: string, waitMs: number): Promise<boolean> {
  return new Promise(resolve => {
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), waitMs);
    locks()!.request(LOCK + id, { signal: abort.signal }, () => {
      clearTimeout(timer);
      resolve(true);
      return new Promise<never>(() => {});
    }).catch(() => resolve(false));
  });
}

async function claim(): Promise<string> {
  let id: string | null = null;
  try { id = sessionStorage.getItem(KEY); } catch { /* Storage may be disabled. */ }
  const fresh = () => crypto.randomUUID();
  id ??= fresh();
  // After a reload the previous page may need a moment to release its lock.
  if (locks() && !await hold(id, 500)) {
    id = fresh();
    await hold(id, 500);
  }
  try { sessionStorage.setItem(KEY, id); } catch { /* The id then lives only as long as the page. */ }
  return id;
}

export const tabId = () => (own ??= claim());

export async function liveTabs(): Promise<Set<string>> {
  const held = (await locks()?.query())?.held ?? [];
  return new Set(held.flatMap(lock => lock.name?.startsWith(LOCK) ? [lock.name.slice(LOCK.length)] : []));
}

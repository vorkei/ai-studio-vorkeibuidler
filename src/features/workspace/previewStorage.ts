import { insertFirst } from './previewDocument';

/**
 * The preview runs without access to the storage of VORKEI, so `localStorage` in it throws an error.
 * The app gets a replacement in memory. Its content stays only in this tab, one copy per project, so
 * a new version continues with the same data. It is never written to disk, sent or exported.
 */

export const PREVIEW_STORAGE_TYPE = 'VORKEI_PREVIEW_STORAGE' as const;
export const PREVIEW_STORAGE_MAX_KEYS = 100;
export const PREVIEW_STORAGE_MAX_BYTES = 2 * 1024 * 1024;

type StorageContent = Record<string, string>;

const contents = new Map<string, StorageContent>();

/** Called when the account changes. */
export const clearPreviewStorage = (): void => contents.clear();

const byteLength = (text: string) => new TextEncoder().encode(text).length;

/** Data from the preview are not trusted, so the limits are checked again here. */
export function parsePreviewStorage(
  event: Pick<MessageEvent, 'source' | 'data'>,
  expectedSource: MessageEventSource | null,
  expectedToken: string,
): StorageContent | null {
  if (!expectedSource || event.source !== expectedSource) return null;
  const data = event.data as { vorkeiToken?: unknown; type?: unknown; content?: unknown } | null;
  if (data?.vorkeiToken !== expectedToken || data.type !== PREVIEW_STORAGE_TYPE) return null;
  if (typeof data.content !== 'object' || data.content === null) return null;
  const entries = Object.entries(data.content);
  if (entries.length > PREVIEW_STORAGE_MAX_KEYS) return null;
  let bytes = 0;
  for (const [key, value] of entries) {
    if (typeof value !== 'string') return null;
    bytes += byteLength(key) + byteLength(value);
  }
  return bytes > PREVIEW_STORAGE_MAX_BYTES ? null : Object.fromEntries(entries as Array<[string, string]>);
}

export function rememberPreviewStorage(project: string, content: StorageContent): void {
  contents.set(project, content);
}

/* Runs inside the preview, so it may use only its arguments. */
function installStorage(
  token: string | null,
  type: string,
  initial: Record<string, string>,
  maxKeys: number,
  maxBytes: number,
) {
  const encoder = new TextEncoder();
  const size = (key: string, value: string) => encoder.encode(key).length + encoder.encode(value).length;
  // The name of the frame survives a reload of the app inside the preview.
  const marker = `vorkei-storage:${token}:`;

  const create = (start: Record<string, string>, changed: (map: Map<string, string>) => void) => {
    const map = new Map(Object.entries(start));
    let bytes = [...map].reduce((sum, [key, value]) => sum + size(key, value), 0);
    const set = (rawKey: unknown, rawValue: unknown) => {
      const key = String(rawKey);
      const value = String(rawValue);
      const old = map.get(key);
      const next = bytes + size(key, value) - (old === undefined ? 0 : size(key, old));
      if (next > maxBytes || (old === undefined && map.size >= maxKeys)) {
        throw new DOMException('Úložisko náhľadu je plné.', 'QuotaExceededError');
      }
      map.set(key, value);
      bytes = next;
      changed(map);
    };
    const remove = (rawKey: unknown) => {
      const key = String(rawKey);
      const old = map.get(key);
      if (old === undefined) return;
      map.delete(key);
      bytes -= size(key, old);
      changed(map);
    };
    const methods: Record<string, unknown> = {
      getItem: (key: unknown) => map.get(String(key)) ?? null,
      setItem: set,
      removeItem: remove,
      clear: () => {
        map.clear();
        bytes = 0;
        changed(map);
      },
      key: (index: unknown) => [...map.keys()][Number(index)] ?? null,
    };
    return new Proxy(Object.create(Storage.prototype) as object, {
      get: (_, key) => {
        if (key === 'length') return map.size;
        if (typeof key === 'symbol') return key === Symbol.toStringTag ? 'Storage' : undefined;
        return Object.hasOwn(methods, key) ? methods[key] : map.get(key);
      },
      set: (_, key, value) => {
        if (typeof key === 'string' && key !== 'length' && !Object.hasOwn(methods, key)) set(key, value);
        return true;
      },
      deleteProperty: (_, key) => {
        remove(key);
        return true;
      },
      has: (_, key) => typeof key === 'string' && (key === 'length' || Object.hasOwn(methods, key) || map.has(key)),
      ownKeys: () => [...map.keys()],
      getOwnPropertyDescriptor: (_, key) =>
        typeof key === 'string' && map.has(key)
          ? { value: map.get(key), writable: true, enumerable: true, configurable: true }
          : undefined,
    });
  };

  const read = () => {
    if (token === null || !window.name.startsWith(marker)) return null;
    try {
      return JSON.parse(window.name.slice(marker.length)) as { local: Record<string, string>; session: Record<string, string> };
    } catch {
      return null;
    }
  };
  const reloaded = read();
  const kept = reloaded ?? { local: initial, session: {} };
  let timer: ReturnType<typeof setTimeout> | null = null;
  const send = () => {
    timer = null;
    parent.postMessage({ vorkeiToken: token, type, content: kept.local }, '*');
  };
  const keep = (area: 'local' | 'session') => (map: Map<string, string>) => {
    kept[area] = Object.fromEntries(map);
    if (token === null) return;
    window.name = marker + JSON.stringify(kept);
    if (area === 'local') timer ??= setTimeout(send, 50);
  };
  addEventListener('pagehide', () => {
    if (timer) send();
  });
  // The browser may drop a message sent while the page was closing, so a reloaded app says it again.
  if (reloaded) send();
  for (const [name, storage] of [
    ['localStorage', create(kept.local, keep('local'))],
    ['sessionStorage', create(kept.session, keep('session'))],
  ] as const) {
    Object.defineProperty(window, name, { value: storage, configurable: true });
  }
}

/** Without a project the app gets an empty storage that nobody keeps; the layout check uses that. */
export function injectPreviewStorage(html: string, project?: string, token?: string): string {
  if (!html) return html;
  const args = [
    token ?? null,
    PREVIEW_STORAGE_TYPE,
    (project && contents.get(project)) || {},
    PREVIEW_STORAGE_MAX_KEYS,
    PREVIEW_STORAGE_MAX_BYTES,
  ]
    .map(arg => JSON.stringify(arg).replaceAll('<', '\\u003c'))
    .join(',');
  return insertFirst(html, `<script>(${installStorage.toString()})(${args});</script>`);
}

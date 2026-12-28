/* Náhrada localStorage pre izolovaný náhľad.
   Iframe nemá allow-same-origin, preto natívny localStorage hádže SecurityError. Dáta drží rodičovská
   stránka, oddelene podľa účtu a projektu. Do dokumentu ich vloží pred prvý skript appky (localStorage
   je synchrónny, na odpoveď cez postMessage sa čakať nedá) a zmeny dostáva cez postMessage.
   Dokument s dátami sa používa iba v náhľade; zdieľanie, publikovanie a export berú pôvodné HTML. */

export const PREVIEW_STORAGE_MESSAGE_TYPE = 'VORKEI_PREVIEW_STORAGE' as const;
/** Limit na projekt (kľúče + hodnoty). Úložisko rodiča má približne 5 MB pre všetky projekty spolu. */
export const PREVIEW_STORAGE_MAX_CHARS = 512 * 1024;
const PREVIEW_STORAGE_MAX_KEYS = 1000;
const KEY_PREFIX = 'vorkei:preview-storage:';

export type PreviewStorageEntries = Array<[string, string]>;
export interface PreviewStorageConfig { token: string; entries: PreviewStorageEntries; parentOrigin: string }

/** databaseName už obsahuje identitu účtu (services/persistence/db.ts). */
export const previewStorageKey = (databaseName: string, projectId: string): string =>
  KEY_PREFIX + JSON.stringify([databaseName, projectId]);

const isEntry = (value: unknown): value is [string, string] =>
  Array.isArray(value) && value.length === 2 && typeof value[0] === 'string' && typeof value[1] === 'string';

export function readPreviewStorage(storageKey: string): PreviewStorageEntries {
  try {
    const parsed: unknown = JSON.parse(window.localStorage.getItem(storageKey) ?? '[]');
    return Array.isArray(parsed) ? parsed.filter(isEntry) : [];
  } catch { return []; }
}

/** Overí a uloží jednu zmenu z náhľadu. Obsah správy je nedôveryhodný; odosielateľa overuje volajúci. */
export function applyPreviewStorageMessage(storageKey: string, token: string, data: unknown): 'saved' | 'ignored' | 'failed' {
  if (!data || typeof data !== 'object') return 'ignored';
  const message = data as { type?: unknown; token?: unknown; op?: unknown; key?: unknown; value?: unknown };
  if (message.type !== PREVIEW_STORAGE_MESSAGE_TYPE || message.token !== token) return 'ignored';
  const entries = new Map(readPreviewStorage(storageKey));
  if (message.op === 'clear') entries.clear();
  else if (message.op === 'remove' && typeof message.key === 'string') entries.delete(message.key);
  else if (message.op === 'set' && typeof message.key === 'string' && typeof message.value === 'string') entries.set(message.key, message.value);
  else return 'ignored';
  let size = 0;
  for (const [key, value] of entries) size += key.length + value.length;
  if (message.op === 'set' && (size > PREVIEW_STORAGE_MAX_CHARS || entries.size > PREVIEW_STORAGE_MAX_KEYS)) return 'ignored';
  try {
    if (entries.size) window.localStorage.setItem(storageKey, JSON.stringify([...entries]));
    else window.localStorage.removeItem(storageKey);
    return 'saved';
  } catch { return 'failed'; }
}

/** JSON do inline <script>: '<' a oddeľovače riadkov sa zapíšu ako unicode úniky. */
const embedJson = (value: unknown): string =>
  JSON.stringify(value).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');

function previewStorageScript(config: PreviewStorageConfig): string {
  return `<script id="__vorkei_preview_storage">
(function() {
  var config = ${embedJson({ token: config.token, entries: config.entries, parentOrigin: config.parentOrigin })};
  var saved = new Map(config.entries);
  // Reload vyvolaný appkou načíta ten istý dokument; novší stav prenáša window.name tohto okna.
  try {
    var carried = JSON.parse(window.name);
    if (carried && carried.token === config.token && Array.isArray(carried.entries)) saved = new Map(carried.entries);
  } catch (e) { /* prvé načítanie */ }

  function report(message) {
    try { window.name = JSON.stringify({ token: config.token, entries: Array.from(saved) }); } catch (e) { /* iba pre reload */ }
    message.type = '${PREVIEW_STORAGE_MESSAGE_TYPE}';
    message.token = config.token;
    window.parent.postMessage(message, config.parentOrigin);
  }

  function createStorage(map, onChange) {
    var api = {
      getItem: function(key) { key = String(key); return map.has(key) ? map.get(key) : null; },
      setItem: function(key, value) {
        key = String(key); value = String(value);
        if (map.get(key) === value) return;
        var size = key.length + value.length;
        map.forEach(function(v, k) { if (k !== key) size += k.length + v.length; });
        if (size > ${PREVIEW_STORAGE_MAX_CHARS} || (!map.has(key) && map.size >= ${PREVIEW_STORAGE_MAX_KEYS})) {
          throw new DOMException('Úložisko náhľadu je plné.', 'QuotaExceededError');
        }
        map.set(key, value);
        onChange({ op: 'set', key: key, value: value });
      },
      removeItem: function(key) { key = String(key); if (map.delete(key)) onChange({ op: 'remove', key: key }); },
      clear: function() { if (map.size) { map.clear(); onChange({ op: 'clear' }); } },
      key: function(index) { var keys = Array.from(map.keys()); return index >= 0 && index < keys.length ? keys[index] : null; }
    };
    var isApi = function(name) { return Object.prototype.hasOwnProperty.call(api, name); };
    return new Proxy(Object.create(typeof Storage === 'function' ? Storage.prototype : Object.prototype), {
      get: function(target, name) {
        if (name === 'length') return map.size;
        if (typeof name !== 'string') return undefined;
        if (isApi(name)) return api[name];
        return map.has(name) ? map.get(name) : target[name];
      },
      set: function(target, name, value) { api.setItem(name, value); return true; },
      has: function(target, name) { return name === 'length' || isApi(name) || map.has(name) || name in target; },
      deleteProperty: function(target, name) { api.removeItem(name); return true; },
      ownKeys: function() { return Array.from(map.keys()); },
      getOwnPropertyDescriptor: function(target, name) {
        return map.has(name) ? { value: map.get(name), writable: true, enumerable: true, configurable: true } : undefined;
      }
    });
  }

  function install(name, storage) {
    Object.defineProperty(window, name, { configurable: true, enumerable: true, get: function() { return storage; } });
  }
  install('localStorage', createStorage(saved, report));
  install('sessionStorage', createStorage(new Map(), function() {}));
})();
</script>`;
}

/** Vloží náhradu ako prvý prvok <head>, teda pred všetky skripty appky. */
export function injectPreviewStorage(html: string, config: PreviewStorageConfig): string {
  const script = previewStorageScript(config);
  // Funkcia, nie reťazec: '$&' v uložených dátach by sa inak vyhodnotilo ako vzor náhrady.
  return /<head[^>]*>/.test(html) ? html.replace(/<head[^>]*>/, match => match + script) : script + html;
}

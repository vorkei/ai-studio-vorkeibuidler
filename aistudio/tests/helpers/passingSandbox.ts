/* Testová náhrada sandboxu: build vždy uspeje. Používa sa tam, kde má generovanie skončiť udalosťou done. */
export const passingSandbox = {
  execute: async () => ({ ok: true, html: '<html></html>', errors: [], durationMs: 1, moduleCount: 1 }),
  ready: async () => ({ ready: true, mode: 'host' as const }),
} as never;

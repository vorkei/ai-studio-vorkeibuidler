/* Test double pre build krok brány pred done. Typová kontrola zostáva reálna; izolovaný
   sandbox nie je dostupný v CI jobe bez Dockeru ani v lokálnych testoch. */
export const passSandbox = {
  execute: async () => ({ ok: true, html: '<html></html>', errors: [] }),
  ready: async () => ({ ready: true, mode: 'host' as const }),
} as never;

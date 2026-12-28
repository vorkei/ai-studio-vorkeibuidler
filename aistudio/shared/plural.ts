/* Správne skloňovanie počtu v slovenčine. Tvary: [1, 2–4, 5+] (napr. ['súbor', 'súbory', 'súborov']).
   Pravidlo: končí na 1 (okrem 11) → prvý tvar; končí na 2–4 (okrem 12–14) → druhý; inak tretí. */
export function pluralSk(n: number, forms: readonly [string, string, string]): string {
  const abs = Math.abs(Math.trunc(n));
  const last = abs % 10;
  const lastTwo = abs % 100;
  if (last === 1 && lastTwo !== 11) return forms[0];
  if (last >= 2 && last <= 4 && (lastTwo < 12 || lastTwo > 14)) return forms[1];
  return forms[2];
}

/** Počet súborov s číslom: „1 súbor“, „2 súbory“, „5 súborov“. */
export function countFiles(n: number): string {
  return `${n} ${pluralSk(n, ['súbor', 'súbory', 'súborov'])}`;
}

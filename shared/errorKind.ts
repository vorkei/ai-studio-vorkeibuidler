/** What may go to a log: the kind of an error. Its message can hold an account id, an e-mail or a token. */
export function errorKind(err: unknown): string {
  const { name, status, code } = (err ?? {}) as { name?: unknown; status?: unknown; code?: unknown };
  const parts = [name, status, code].filter(part => typeof part === 'string' || typeof part === 'number');
  return parts.join(' ') || 'neznáma chyba';
}

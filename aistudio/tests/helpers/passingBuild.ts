/* Testový build check, ktorý vždy uspeje. Brána bez buildCheck zlyháva uzavreto, preto ho testy posielajú explicitne. */
export const passingBuild = async () => ({ ok: true as const, errors: [] as Array<{ file: string; message: string }> });

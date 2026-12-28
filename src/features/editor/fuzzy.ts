export type FuzzyMatch = { path: string; score: number; indices: number[] };

/**
 * Strips combining diacritical marks (Slovak/Czech friendly) and lowercases
 * while preserving 1:1 character positions against the original string.
 */
function normalizeText(input: string): string {
  let out = '';
  for (let i = 0; i < input.length; i++) {
    const ch = input[i]
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase();
    // Fallback to the first character if decomposition expanded weirdly so indices stay aligned.
    out += ch.length === 1 ? ch : input[i].toLowerCase();
  }
  return out;
}

const isBoundary = (text: string, i: number) =>
  i === 0 ||
  '/._- '.includes(text[i - 1]) ||
  (text[i] >= 'A' && text[i] <= 'Z' && text[i - 1] >= 'a' && text[i - 1] <= 'z');

function scan(query: string, path: string, normalizedPath: string, from: number): FuzzyMatch | null {
  const indices: number[] = [];
  let at = from;
  for (const char of query) {
    const found = normalizedPath.indexOf(char, at);
    if (found < 0) return null;
    indices.push(found);
    at = found + 1;
  }
  const baseStart = path.lastIndexOf('/') + 1;
  let score = 0;
  indices.forEach((index, n) => {
    score += 1;
    if (n > 0 && indices[n - 1] === index - 1) score += 5;
    if (isBoundary(path, index)) score += 8;
    if (index >= baseStart) score += 3;
  });
  score -= (indices[indices.length - 1] - indices[0]) * 0.1 + path.length * 0.01;
  return { path, score, indices };
}

/** Subsequence fuzzy match (case & diacritics-insensitive), preferring filename hits. */
export function fuzzyMatch(query: string, path: string): FuzzyMatch | null {
  const q = normalizeText(query.trim()).replace(/\s+/g, '');
  if (!q) return { path, score: 0, indices: [] };
  const normalizedPath = normalizeText(path);
  const whole = scan(q, path, normalizedPath, 0);
  const base = scan(q, path, normalizedPath, path.lastIndexOf('/') + 1);
  if (!whole || !base) return whole ?? base;
  return base.score >= whole.score ? base : whole;
}

/** Ranked path matches; empty query keeps the original project order. */
export function fuzzyFilter(query: string, paths: string[], limit = 50): FuzzyMatch[] {
  const matches = paths
    .map(path => fuzzyMatch(query, path))
    .filter((m): m is FuzzyMatch => m !== null);
  if (query.trim()) {
    matches.sort(
      (a, b) =>
        b.score - a.score || a.path.length - b.path.length || a.path.localeCompare(b.path),
    );
  }
  return matches.slice(0, limit);
}

/** Ranked generic item matcher for quick-open command modals. */
export function fuzzyFilterItems<T>(
  query: string,
  items: readonly T[],
  getText: (item: T) => string,
  limit = 50,
): Array<{ item: T; match: FuzzyMatch }> {
  const results: Array<{ item: T; match: FuzzyMatch }> = [];
  for (const item of items) {
    const match = fuzzyMatch(query, getText(item));
    if (match) results.push({ item, match });
  }
  if (query.trim()) {
    results.sort(
      (a, b) =>
        b.match.score - a.match.score ||
        a.match.path.length - b.match.path.length ||
        a.match.path.localeCompare(b.match.path),
    );
  }
  return results.slice(0, limit);
}

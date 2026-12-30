import crypto from 'node:crypto';
import type { GenerateRequestContract } from '../shared/contracts/schemas.ts';
import { checkDocument, readGeneratedHtml, type HtmlCheck, type OutputMarkers } from './generatedHtml.ts';

/** From this size AI returns only the changed places. A first guess: only the live measurement can tune it. */
export const PATCH_FROM_CHARS = 30_000;

const DATA_NAME = 'VORKEI_DATA_';
const DATA_URI = /data:[a-z0-9.+-]+\/[a-z0-9.+-]+(?:;[a-z0-9=._-]+)*,[^"'`)\s<>\\]{400,}/gi;
const ENCODED = /[A-Za-z0-9+/]{2000,}={0,2}/g;

const plainLines = (text: string) => text.replace(/\r\n?/g, '\n');
const countOf = (text: string, part: string) => text.split(part).length - 1;

/** The app as AI sees it: large embedded data is replaced by short names, the rest is untouched. */
export interface EditSource {
  text: string;
  /** Only the changed places are expected back. */
  patch: boolean;
  data: Map<string, string>;
}

const REBUILD = /[^a-z](?:prerob|nanovo|od zaciatku|od nuly|redizajn|kompletne|cely dizajn|uplne in)/;

export function readSource(data: GenerateRequestContract): EditSource | null {
  if (!data.currentHtml?.trim()) return null;
  const html = plainLines(data.currentHtml);
  const names = new Map<string, string>();
  const hide = (value: string) => {
    // The name comes from the content, so it stays the same in the next request and the cache holds.
    const name = DATA_NAME + crypto.createHash('sha256').update(value).digest('hex').slice(0, 16);
    names.set(name, value);
    return name;
  };
  // An app that already contains such a name is sent as it is, so the two can never be confused.
  const text = html.includes(DATA_NAME) ? html : html.replace(DATA_URI, hide).replace(ENCODED, hide);
  const prompt = ` ${data.prompt.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()}`;
  const rebuild = !data.autoRepair && REBUILD.test(prompt);
  return { text, patch: text.length >= PATCH_FROM_CHARS && !rebuild, data: names };
}

function restoreData(source: EditSource, html: string, mayDrop: boolean): HtmlCheck {
  let result = html;
  for (const [name, value] of source.data) {
    if (!mayDrop && countOf(html, name) < countOf(source.text, name)) {
      return { ok: false, reason: 'zmizli vložené dáta' };
    }
    result = result.split(name).join(value);
  }
  const names = html.match(/VORKEI_DATA_\w*/g) ?? [];
  if (source.data.size > 0 && names.some(name => !source.data.has(name))) {
    return { ok: false, reason: 'poškodený zástupca vložených dát' };
  }
  return { ok: true, html: result };
}

const withoutOuterBreaks = (text: string) => text.replace(/^\n/, '').replace(/\n$/, '');

/** Changes all places or none. Every searched text has to stand in the app exactly once. */
export function applyPatch(html: string, raw: string, markers: OutputMarkers): HtmlCheck {
  const refuse = (reason: string): HtmlCheck => ({ ok: false, reason });
  const answer = plainLines(raw);
  const end = answer.indexOf(markers.end);
  if (end === -1) return refuse('chýba koncový oddeľovač');
  const [before, ...blocks] = answer.slice(0, end).split(markers.search);
  if (before.trim() !== '' || blocks.length === 0) return refuse('odpoveď nemá predpísaný tvar');

  const changes: Array<{ from: number; to: number; text: string }> = [];
  for (const [i, block] of blocks.entries()) {
    const parts = block.split(markers.replace);
    const closed = parts.length === 2 ? parts[1].split(markers.blockEnd) : [];
    if (closed.length !== 2 || closed[1].trim() !== '') return refuse(`blok ${i + 1} nemá predpísaný tvar`);
    const search = withoutOuterBreaks(parts[0]);
    if (search.trim() === '') return refuse(`blok ${i + 1} nič nehľadá`);
    const from = html.indexOf(search);
    if (from === -1) return refuse(`úsek z bloku ${i + 1} v HTML nie je`);
    if (html.includes(search, from + 1)) return refuse(`úsek z bloku ${i + 1} je v HTML viackrát`);
    changes.push({ from, to: from + search.length, text: withoutOuterBreaks(closed[0]) });
  }
  changes.sort((a, b) => a.from - b.from);
  let result = '';
  let at = 0;
  for (const change of changes) {
    if (change.from < at) return refuse('dva bloky menia to isté miesto');
    result += html.slice(at, change.from) + change.text;
    at = change.to;
  }
  return checkDocument(result + html.slice(at));
}

/** Turns the text between the delimiters into one whole app, or says why it cannot be used. */
export function readAnswer(source: EditSource | null, raw: string, markers: OutputMarkers, mayDrop: boolean): HtmlCheck {
  const answer =
    source?.patch && !/^\s*(?:<!doctype\s+html|<html[\s>])/i.test(raw)
      ? applyPatch(source.text, raw, markers)
      : readGeneratedHtml(raw, markers.end);
  return answer.ok && source ? restoreData(source, answer.html, mayDrop) : answer;
}

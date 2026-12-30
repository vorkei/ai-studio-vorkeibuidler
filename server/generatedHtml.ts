import crypto from 'node:crypto';
import { parse as parseJs } from 'acorn';
import { defaultTreeAdapter, parse as parseHtml, type DefaultTreeAdapterTypes } from 'parse5';

export interface OutputMarkers {
  start: string;
  end: string;
  /** The three parts of one change in a patch. */
  search: string;
  replace: string;
  blockEnd: string;
}

/** Unpredictable for every request, so neither a prompt nor a generated page can contain them. */
export function createOutputMarkers(): OutputMarkers {
  const nonce = crypto.randomBytes(8).toString('hex');
  return {
    start: `<<<VORKEI_HTML_${nonce}>>>`,
    end: `<<<VORKEI_END_${nonce}>>>`,
    search: `<<<HLADAJ_${nonce}>>>`,
    replace: `<<<NAHRAD_${nonce}>>>`,
    blockEnd: `<<<KONIEC_BLOKU_${nonce}>>>`,
  };
}

/** Goes at the very end of the user's message; the system instruction stays identical and cacheable. */
export function formatOutputMarkers(markers: OutputMarkers): string {
  return `Začiatočný oddeľovač: ${markers.start}\nKoncový oddeľovač: ${markers.end}`;
}

const FALLBACK_HTML_PATTERNS: RegExp[] = [
  /```html\s*\n?\s*<!doctype\s+html/i,
  /```html\s*\n?\s*<html[\s>]/i,
  /<!doctype\s+html/i,
  /<html[\s>]/i,
];

/** Where the page starts: at the marker, or at the document itself when the model left the marker out. */
export function findHtmlBoundary(
  buffer: string,
  startMarker: string,
  firstBlock?: string,
): { markerIndex: number; skipLength: number } | null {
  const explicit = buffer.indexOf(startMarker);
  if (explicit !== -1) {
    return { markerIndex: explicit, skipLength: startMarker.length };
  }
  const block = firstBlock ? buffer.indexOf(firstBlock) : -1;
  if (block !== -1) return { markerIndex: block, skipLength: 0 };
  for (const pattern of FALLBACK_HTML_PATTERNS) {
    const match = pattern.exec(buffer);
    if (match) {
      return { markerIndex: match.index, skipLength: 0 };
    }
  }
  return null;
}

export type HtmlCheck = { ok: true; html: string } | { ok: false; reason: string };

// End tags that HTML itself allows to leave out, and formatting tags the parser repairs without harm.
const MAY_STAY_OPEN = new Set(
  (
    'area base br col embed hr img input link meta source track wbr param ' +
    'html head body li p dt dd option optgroup tr td th thead tbody tfoot colgroup caption rp rt ' +
    'a b big code em font i nobr s small strike strong tt u'
  ).split(' '),
);

const CLASSIC_SCRIPT = /^(?:text|application)\/(?:x-)?(?:java|ecma)script$/;
const JSON_SCRIPT = /^(?:application\/(?:[\w.-]+\+)?json|importmap|speculationrules)$/;

function checkScript(type: string, code: string): string | null {
  try {
    if (JSON_SCRIPT.test(type)) {
      JSON.parse(code);
    } else if (type === '' || type === 'module' || CLASSIC_SCRIPT.test(type)) {
      parseJs(code, {
        ecmaVersion: 'latest',
        sourceType: type === 'module' ? 'module' : 'script',
      });
    }
    // Any other type is an inert data block, for example a text template.
    return null;
  } catch (err) {
    return `chyba v skripte: ${err instanceof Error ? err.message : 'neznáma'}`;
  }
}

/** Finds the first reason why a generated document is cut off or broken. Never runs any of it. */
function findDefect(html: string): string | null {
  let defect: string | null = null;
  const document = parseHtml(html, {
    sourceCodeLocationInfo: true,
    onParseError: error => {
      if (error.code.startsWith('eof-')) defect ??= 'dokument sa končí uprostred značky';
    },
  });
  if (defect) return defect;

  const visit = (parent: DefaultTreeAdapterTypes.ParentNode): void => {
    for (const node of parent.childNodes) {
      if (defect) return;
      if (!defaultTreeAdapter.isElementNode(node)) continue;
      const location = node.sourceCodeLocation;
      const isHtml = node.namespaceURI === 'http://www.w3.org/1999/xhtml';
      const unclosed = location?.startTag && !location.endTag;
      if (unclosed && (node.tagName === 'html' || node.tagName === 'body')) {
        defect = `chýba koniec </${node.tagName}>`;
      } else if (unclosed && isHtml && !MAY_STAY_OPEN.has(node.tagName)) {
        defect = `značka <${node.tagName}> nie je ukončená`;
      } else if (node.tagName === 'script' && !node.attrs.some(attr => attr.name === 'src')) {
        const type = node.attrs.find(attr => attr.name === 'type')?.value ?? '';
        const code = node.childNodes.map(child => ('value' in child ? child.value : '')).join('');
        defect = checkScript(type.trim().toLowerCase(), code);
      }
      visit('content' in node ? node.content : node);
    }
  };
  visit(document);
  return defect;
}

/** Accepts the text after the start marker only when it holds one whole, well-formed document. */
export function readGeneratedHtml(raw: string, endMarker: string): HtmlCheck {
  const end = raw.indexOf(endMarker);
  if (end === -1) return { ok: false, reason: 'chýba koncový oddeľovač' };
  const text = raw.slice(0, end);
  const start = text.search(/<!doctype\s+html|<html[\s>]/i);
  if (start === -1) return { ok: false, reason: 'chýba začiatok dokumentu' };
  const html = text
    .slice(start)
    .trim()
    .replace(/\s*```$/, '');
  return checkDocument(html);
}

/** Accepts only one whole, well-formed document. */
export function checkDocument(html: string): HtmlCheck {
  if (!/<\/html\s*>\s*$/i.test(html)) return { ok: false, reason: 'chýba koniec </html>' };
  const reason = findDefect(html);
  return reason ? { ok: false, reason } : { ok: true, html };
}

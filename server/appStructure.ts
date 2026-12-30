import { parse as parseJs } from 'acorn';
import { defaultTreeAdapter, parse as parseHtml, type DefaultTreeAdapterTypes } from 'parse5';
import type { GenerateRequestContract, LostParts } from '../shared/contracts/schemas.ts';

/** The parts of an app that a small edit should not lose. Read from the code, nothing is run. */
export interface AppStructure {
  size: number;
  /** `data-testid` names and ids, also those that a script writes into the page. */
  names: Set<string>;
  storageKeys: Set<string>;
  forms: number;
  buttons: number;
}

const NAME_IN_TEXT = /\b(?:id|data-testid)\s*=\s*\\?["']([^"'\\${}<>\s]+)\\?["']/g;
const FORM_IN_TEXT = /<form[\s>]/gi;
const BUTTON_IN_TEXT = /<button[\s>]/gi;

const isNode = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const textOf = (node: unknown): string | null => {
  if (!isNode(node)) return null;
  if (node.type === 'Literal' && typeof node.value === 'string') return node.value;
  if (node.type === 'TemplateLiteral' && Array.isArray(node.quasis)) {
    return node.quasis.map(part => (isNode(part) && isNode(part.value) ? String(part.value.raw) : '')).join('${}');
  }
  return null;
};

const propertyName = (node: Record<string, unknown>): string | null => {
  if (!isNode(node.property)) return null;
  return node.computed ? textOf(node.property) : String(node.property.name ?? '');
};

function readScript(code: string, module: boolean, structure: AppStructure): void {
  const constants = new Map<string, string>();
  const keys: unknown[] = [];
  const pending: unknown[] = [parseJs(code, { ecmaVersion: 'latest', sourceType: module ? 'module' : 'script' })];
  while (pending.length > 0) {
    const node = pending.pop();
    if (Array.isArray(node)) {
      pending.push(...(node as unknown[]));
      continue;
    }
    if (!isNode(node)) continue;
    const text = textOf(node);
    if (text !== null) {
      for (const [, name] of text.matchAll(NAME_IN_TEXT)) structure.names.add(name);
      structure.forms += text.match(FORM_IN_TEXT)?.length ?? 0;
      structure.buttons += text.match(BUTTON_IN_TEXT)?.length ?? 0;
    }
    if (node.type === 'VariableDeclarator' && isNode(node.id) && typeof node.id.name === 'string') {
      const value = textOf(node.init);
      if (value !== null) constants.set(node.id.name, value);
    }
    if (node.type === 'CallExpression' && isNode(node.callee) && Array.isArray(node.arguments)) {
      const method = node.callee.type === 'MemberExpression' ? propertyName(node.callee) : null;
      const args = node.arguments as unknown[];
      if (method && ['getItem', 'setItem', 'removeItem'].includes(method)) keys.push(args[0]);
      if (method === 'setAttribute' && ['id', 'data-testid'].includes(textOf(args[0]) ?? '')) {
        const name = textOf(args[1]);
        if (name && !name.includes('$')) structure.names.add(name);
      }
      if (method === 'createElement') {
        if (textOf(args[0]) === 'button') structure.buttons += 1;
        if (textOf(args[0]) === 'form') structure.forms += 1;
      }
    }
    if (node.type === 'AssignmentExpression' && isNode(node.left) && node.left.type === 'MemberExpression') {
      const name = ['id', 'testid'].includes(propertyName(node.left) ?? '') ? textOf(node.right) : null;
      if (name && !name.includes('$')) structure.names.add(name);
    }
    for (const [field, value] of Object.entries(node)) if (field !== 'type') pending.push(value);
  }
  for (const key of keys) {
    const text = textOf(key) ?? (isNode(key) && key.type === 'Identifier' ? constants.get(String(key.name)) : null);
    if (text) structure.storageKeys.add(text);
  }
}

export function readStructure(html: string): AppStructure {
  const structure: AppStructure = { size: html.length, names: new Set(), storageKeys: new Set(), forms: 0, buttons: 0 };
  const visit = (parent: DefaultTreeAdapterTypes.ParentNode): void => {
    for (const node of parent.childNodes) {
      if (!defaultTreeAdapter.isElementNode(node)) continue;
      for (const { name, value } of node.attrs) {
        if ((name === 'id' || name === 'data-testid') && value) structure.names.add(value);
      }
      if (node.tagName === 'form') structure.forms += 1;
      if (node.tagName === 'button') structure.buttons += 1;
      if (node.tagName === 'script') {
        const type = node.attrs.find(attr => attr.name === 'type')?.value.trim().toLowerCase() ?? '';
        const code = node.childNodes.map(child => ('value' in child ? child.value : '')).join('');
        if (type === '' || type === 'module' || type.endsWith('javascript')) {
          try {
            readScript(code, type === 'module', structure);
          } catch {
            // A script that cannot be read is reported by readGeneratedHtml.
          }
        }
      }
      visit('content' in node ? node.content : node);
    }
  };
  visit(parseHtml(html));
  return structure;
}

/** A document that loses more than this much of its size has most likely lost a part of the app. */
const SHRINK_LIMIT = 0.3;

/** What the new version no longer has, or null when nothing important is missing. */
export function findLostParts(beforeHtml: string, afterHtml: string): LostParts | null {
  const before = readStructure(beforeHtml);
  const after = readStructure(afterHtml);
  const lost: LostParts = {
    names: [...before.names].filter(name => !after.names.has(name)),
    storageKeys: [...before.storageKeys].filter(key => !after.storageKeys.has(key)),
    forms: Math.max(0, before.forms - after.forms),
    buttons: Math.max(0, before.buttons - after.buttons),
    shrunkBy: Math.max(0, 1 - after.size / before.size),
  };
  const matters =
    lost.names.length > 0 ||
    lost.storageKeys.length > 0 ||
    lost.forms > 0 ||
    lost.buttons > 0 ||
    lost.shrunkBy > SHRINK_LIMIT;
  return matters ? lost : null;
}

const REMOVAL_ORDER =
  /(?:^|[^a-z])(?:odstran|vymaz|zmaz|zrus|odober|vyhod|skry|nahrad|vymen|zjednodus|prerob|nechcem)(?:te|me)?(?![a-z])/;
const REMOVAL_WISH =
  /(?:^|[^a-z])(?:chcem|chceme|treba|mozes|mozete|prosim|potrebujem)\s+(?:[a-z]+\s+){0,3}(?:odstranit|vymazat|zmazat|zrusit|odobrat|vyhodit|skryt|nahradit|vymenit|zjednodusit|prerobit)(?![a-z])/;

/** True for "odstráň tabuľku", false for "pridaj tlačidlo, ktorým sa dá úloha vymazať". */
export function asksForRemoval(prompt: string): boolean {
  const plain = prompt.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
  return REMOVAL_ORDER.test(plain) || REMOVAL_WISH.test(plain);
}

/** The version whose parts have to survive this request, or null when the person wants some of them gone. */
export function htmlToProtect(data: GenerateRequestContract): string | null {
  if (!data.currentHtml?.trim()) return null;
  return data.autoRepair || !asksForRemoval(data.prompt) ? data.currentHtml : null;
}

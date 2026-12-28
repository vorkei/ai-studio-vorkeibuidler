// Natívne dialógy (alert/confirm/prompt) vo vygenerovanom projekte. Beží v procese verify-worker.mjs, kód používateľa sa nespúšťa.
// Rozhoduje typ objektu: volanie je natívne, keď vlastnosť pochádza z knižnice DOM. Vlastná funkcia ani vlastný objekt sa nehlási.
import ts from 'typescript';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { parse } from 'parse5';

const DIALOGS = new Set(['alert', 'confirm', 'prompt']);
const squash = text => text.replace(/\s+/g, ' ').trim();

/* Typy udalostí Reactu. Balík react je v overovaní bez typov, takže event.view by bol `any`. Chyby z tohto programu sa nehlásia. */
const EVENTS = ['UI', 'Mouse', 'Pointer', 'Keyboard', 'Focus', 'Form', 'Change', 'Input', 'Touch', 'Drag', 'Wheel', 'Clipboard', 'Composition', 'Animation', 'Transition'];
const REACT_TYPES = `
type __DomUIEvent = UIEvent;
declare namespace React {
  interface SyntheticEvent<T = HTMLElement, E = __DomUIEvent> { view: Window; nativeEvent: E; currentTarget: EventTarget & T; target: EventTarget & T; preventDefault(): void; stopPropagation(): void }
  type EventHandler<E> = (event: E) => void;
  type ReactEventHandler<T = HTMLElement> = EventHandler<SyntheticEvent<T>>;
  ${EVENTS.map(e => `interface ${e}Event<T = HTMLElement, E = __DomUIEvent> extends SyntheticEvent<T, E> {} type ${e}EventHandler<T = HTMLElement> = EventHandler<${e}Event<T>>;`).join('\n  ')}
  function useRef<T>(value?: T | null): { current: T };
  function useState<T>(value?: T | (() => T)): [T, (next: T | ((old: T) => T)) => void];
  function useCallback<T>(callback: T, deps?: unknown[]): T;
  function useMemo<T>(factory: () => T, deps?: unknown[]): T;
}
declare module 'react' { export = React; }
interface __Props { [handler: \`on\${string}\`]: ((event: React.SyntheticEvent) => unknown) | undefined; [attribute: string]: any }
declare module 'react/jsx-runtime' { export namespace JSX { interface IntrinsicElements { [tag: string]: __Props } } }
`;
const TYPED_MODULES = new Set(['react', 'react/jsx-runtime']);

/** Spustiteľný kód z HTML: skripty, atribúty udalostí a odkazy javascript:. Prázdne riadky na začiatku zachovajú čísla riadkov. */
function htmlScripts(file, content) {
  const out = [];
  const at = (line, code) => '\n'.repeat(Math.max(0, line - 1)) + code;
  const textOf = node => node.nodeName === '#text' ? node.value : (node.childNodes ?? []).map(textOf).join('');
  const walk = node => {
    const attrs = new Map((node.attrs ?? []).map(a => [a.name, a.value]));
    const lineOf = name => node.sourceCodeLocation?.attrs?.[name]?.startLine ?? node.sourceCodeLocation?.startLine ?? 1;
    if (node.tagName === 'script') {
      const type = (attrs.get('type') ?? '').trim().toLowerCase();
      const isModule = type === 'module';
      if (!attrs.has('src') && (isModule || !type || /^(text|application)\/(x-)?(java|ecma)script$/.test(type)))
        for (const child of node.childNodes) if (child.nodeName === '#text') out.push({ file, module: isModule, owner: null, text: at(child.sourceCodeLocation?.startLine ?? 1, child.value) });
    }
    const name = squash(textOf(node)) || ['aria-label', 'title', 'id', 'name'].filter(a => attrs.has(a)).map(a => `${a}=${attrs.get(a)}`).join(' ');
    for (const [attr, value] of attrs) {
      const url = /^\s*javascript:/i.test(value) && ['href', 'src', 'action', 'formaction', 'xlink:href'].includes(attr);
      if (!url && !/^on[a-z]+$/.test(attr)) continue;
      let code = value;
      if (url) { code = value.replace(/^\s*javascript:/i, ''); try { code = decodeURIComponent(code); } catch { /* nechá pôvodný text */ } }
      out.push({ file, module: false, owner: `${node.tagName}[${name}].${attr}`, text: at(lineOf(attr), `/** @param {UIEvent} event */ function __handler${out.length}(event) { ${code}\n}`) });
    }
    for (const child of [...(node.childNodes ?? []), ...(node.content ? [node.content] : [])]) walk(child);
  };
  walk(parse(content, { sourceCodeLocationInfo: true }));
  return out;
}

/**
 * @param {{ files: Array<{path: string, content: string}>, ambientModules: string[], options: ts.CompilerOptions, host: ts.CompilerHost, vroot: string, libDir: string }} input
 */
export function findDialogs({ files, ...context }) {
  const dialogs = dialogsIn(files.map(f => ({ path: f.path, text: f.content })), context);
  // Každý HTML dokument je samostatná stránka: jeho skripty nevidia moduly appky a appka nevidí ich vlastné funkcie.
  for (const f of files) if (/\.html?$/i.test(f.path)) {
    const scripts = htmlScripts(f.path, f.content);
    if (scripts.some(s => /alert|confirm|prompt/.test(s.text))) dialogs.push(...dialogsIn(scripts.map((script, i) => ({ path: `__html__/${i}.js`, text: script.text, script })), context));
  }
  return dialogs;
}

/** Dialógy v súboroch, ktoré spolu bežia na jednej stránke. */
function dialogsIn(inputs, { ambientModules, options, host, vroot, libDir }) {
  const memory = new Map(), html = new Map();
  for (const f of inputs) {
    memory.set(`${vroot}/${f.path}`, f.text);
    if (f.script) html.set(`${vroot}/${f.path}`, f.script);
  }
  const ambient = `${vroot}/__dialogs__.d.ts`;
  memory.set(ambient, REACT_TYPES + ambientModules.filter(m => !TYPED_MODULES.has(m)).map(m => `declare module ${JSON.stringify(m)};`).join('\n'));
  const read = name => memory.has(name) ? memory.get(name) : name.startsWith(vroot + '/') ? undefined : host.readFile(name);
  const program = ts.createProgram({
    rootNames: [...memory.keys()].filter(k => /\.(tsx?|jsx?)$/.test(k) && k !== `${vroot}/vite.config.ts`),
    // Každý súbor je vlastný modul (tak ho zostaví aj builder), iba klasické skripty z HTML zdieľajú globálny priestor.
    options: { ...options, allowJs: true, esModuleInterop: true, isolatedModules: false, moduleDetection: ts.ModuleDetectionKind.Force },
    host: {
      ...host, readFile: read, fileExists: name => read(name) !== undefined,
      getSourceFile(name, language) {
        if (!name.startsWith(vroot + '/')) return host.getSourceFile(name, language);
        const text = read(name);
        const classic = html.has(name) && !html.get(name).module;
        return text === undefined ? undefined : ts.createSourceFile(name, text, classic ? options.target : language, true);
      },
    },
  });
  const checker = program.getTypeChecker();
  const sources = program.getSourceFiles().filter(sf => sf.fileName.startsWith(vroot + '/') && !sf.isDeclarationFile);

  const isLibSymbol = symbol => !!symbol?.declarations?.length && symbol.declarations.every(d => d.getSourceFile().fileName.startsWith(libDir + path.sep));
  /** Klasický skript v HTML, ktorý si definuje vlastný globálny confirm, nahradí natívny v tom istom dokumente. */
  const replaced = new Set();
  for (const sf of sources) if (html.has(sf.fileName) && !html.get(sf.fileName).module) for (const st of sf.statements) {
    if (ts.isFunctionDeclaration(st) && st.name) replaced.add(st.name.text);
    if (ts.isVariableStatement(st)) for (const d of st.declarationList.declarations) if (ts.isIdentifier(d.name)) replaced.add(d.name.text);
  }

  /* Pomenované obsluhy udalostí bez typu parametra: funkcia, na ktorú odkazuje onX na HTML prvku alebo addEventListener. */
  const handlers = new Set();
  const functionOf = node => {
    if (ts.isCallExpression(node) && node.arguments[0]) return functionOf(node.arguments[0]); // useCallback(fn, [])
    if (ts.isArrowFunction(node) || ts.isFunctionExpression(node)) return node;
    const declaration = ts.isIdentifier(node) ? checker.getSymbolAtLocation(node)?.valueDeclaration : undefined;
    if (declaration && ts.isFunctionDeclaration(declaration)) return declaration;
    return declaration && ts.isVariableDeclaration(declaration) && declaration.initializer && !ts.isIdentifier(declaration.initializer) ? functionOf(declaration.initializer) : undefined;
  };
  const collectHandlers = node => {
    if (ts.isJsxAttribute(node) && /^on[A-Z]/.test(node.name.getText()) && /^[a-z]/.test(node.parent.parent.tagName.getText()) && node.initializer && ts.isJsxExpression(node.initializer) && node.initializer.expression)
      handlers.add(functionOf(node.initializer.expression));
    if (ts.isCallExpression(node) && /(^|\.)addEventListener$/.test(node.expression.getText()) && node.arguments[1]) handlers.add(functionOf(node.arguments[1]));
    ts.forEachChild(node, collectHandlers);
  };
  sources.forEach(collectHandlers);
  const isEvent = node => {
    const declaration = ts.isIdentifier(node) ? checker.getSymbolAtLocation(node)?.valueDeclaration : undefined;
    return !!declaration && ts.isParameter(declaration) && declaration.parent.parameters[0] === declaration && handlers.has(declaration.parent);
  };

  const typeHasNative = (type, name) => {
    if (type.isUnion()) return type.types.some(t => typeHasNative(t, name));
    return !(type.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown)) && isLibSymbol(checker.getPropertyOfType(checker.getApparentType(type), name));
  };
  /* Volania podľa funkcie, na ktorú ich TypeScript naviaže (aj cez import, metódu či useCallback). Zostavia sa až pri prvej otázke na parameter. */
  let calls;
  const callsOf = fn => {
    if (!calls) {
      calls = new Map();
      const collect = node => {
        if ((ts.isCallExpression(node) || ts.isNewExpression(node)) && node.arguments?.length) {
          const target = checker.getResolvedSignature(node)?.declaration;
          if (target && !calls.get(target)?.push(node)) calls.set(target, [node]);
        }
        ts.forEachChild(node, collect);
      };
      sources.forEach(collect);
    }
    return calls.get(fn) ?? [];
  };
  /** Dostane parameter pri niektorom volaní v projekte okno? Každý parameter sa v jednej otázke prejde raz, preto rekurzia skončí. */
  const receivesWindow = (parameter, name, seen) => {
    if (seen.has(parameter)) return false;
    seen.add(parameter);
    if (parameter.initializer && isWindow(parameter.initializer, name, 0, seen)) return true;
    const list = parameter.parent.parameters;
    // Typový parameter `this` sa pri volaní neodovzdáva.
    const index = list.indexOf(parameter) - (list[0].name.getText() === 'this' ? 1 : 0);
    return !parameter.dotDotDotToken && callsOf(parameter.parent).some(({ arguments: args }) =>
      !!args[index] && !args.slice(0, index + 1).some(ts.isSpreadElement) && isWindow(args[index], name, 0, seen));
  };
  /** Je výraz okno prehliadača? Najprv typ; pri `any` alebo pretypovaní pôvod hodnoty. */
  function isWindow(node, name, depth = 0, seen = new Set()) {
    if (depth > 10) return false;
    if (typeHasNative(checker.getTypeAtLocation(node), name)) return true;
    const from = next => isWindow(next, name, depth + 1, seen);
    if (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isNonNullExpression(node) || ts.isSatisfiesExpression(node) || ts.isTypeAssertionExpression(node)) return from(node.expression);
    if (ts.isConditionalExpression(node)) return from(node.whenTrue) || from(node.whenFalse);
    if (ts.isBinaryExpression(node) && [ts.SyntaxKind.BarBarToken, ts.SyntaxKind.QuestionQuestionToken, ts.SyntaxKind.AmpersandAmpersandToken].includes(node.operatorToken.kind)) return from(node.left) || from(node.right);
    if (ts.isIdentifier(node)) {
      const declaration = checker.getSymbolAtLocation(node)?.valueDeclaration;
      if (!declaration || !ts.isIdentifier(declaration.name ?? node)) return false;
      if (ts.isParameter(declaration)) return receivesWindow(declaration, name, seen);
      return ts.isVariableDeclaration(declaration) && !!declaration.initializer && from(declaration.initializer);
    }
    if (ts.isPropertyAccessExpression(node) && (node.name.text === 'view' || node.name.text === 'defaultView')) {
      let root = node.expression;
      if (node.name.text === 'defaultView') while (ts.isPropertyAccessExpression(root) || ts.isNonNullExpression(root)) root = root.expression;
      else if (ts.isPropertyAccessExpression(root) && root.name.text === 'nativeEvent') root = root.expression;
      return isEvent(root);
    }
    return false;
  }
  /** Priraďovacie rozloženie `({ confirm } = zdroj)`: výraz alebo typ zdroja. Obyčajný objekt vráti null. */
  function assignedFrom(literal) {
    let node = literal;
    while (ts.isParenthesizedExpression(node.parent)) node = node.parent;
    const { parent } = node;
    if (ts.isBinaryExpression(parent) && parent.operatorToken.kind === ts.SyntaxKind.EqualsToken && parent.left === node) {
      // `{ a: { confirm } = {} }` je predvolená hodnota vnoreného vzoru, nie jeho zdroj.
      const outer = ts.isPropertyAssignment(parent.parent) && parent.parent.initializer === parent ? nestedFrom(parent.parent) : null;
      return outer ?? { source: parent.right, type: checker.getTypeAtLocation(parent.right) };
    }
    return ts.isPropertyAssignment(parent) && parent.initializer === node ? nestedFrom(parent) : null;
  }
  function nestedFrom(property) {
    const outer = assignedFrom(property.parent);
    if (!outer) return null;
    const key = ts.isIdentifier(property.name) || ts.isStringLiteralLike(property.name) ? property.name.text : null;
    const symbol = key === null || !outer.type ? undefined : checker.getPropertyOfType(checker.getApparentType(outer.type), key);
    return { type: symbol && checker.getTypeOfSymbol(symbol) };
  }
  /** Druh natívneho dialógu, na ktorý uzol odkazuje, inak null. */
  function nativeDialog(node) {
    const { parent } = node;
    if (parent && ts.isElementAccessExpression(parent) && parent.argumentExpression === node) {
      const type = checker.getTypeAtLocation(node);
      const name = ts.isStringLiteralLike(node) ? node.text : type.isStringLiteral() ? type.value : '';
      if (DIALOGS.has(name)) return !replaced.has(name) && isWindow(parent.expression, name) ? name : null;
    }
    if (!(ts.isIdentifier(node) || ts.isStringLiteralLike(node)) || !DIALOGS.has(node.text) || replaced.has(node.text)) return null;
    let native;
    if (ts.isPropertyAccessExpression(parent) && parent.name === node) native = isWindow(parent.expression, node.text);
    else if (ts.isBindingElement(parent) && ts.isObjectBindingPattern(parent.parent) && (parent.propertyName ?? parent.name) === node) {
      const pattern = parent.parent, source = pattern.parent.initializer;
      native = typeHasNative(checker.getTypeAtLocation(pattern), node.text)
        || (ts.isParameter(pattern.parent) ? receivesWindow(pattern.parent, node.text, new Set()) : !!source && isWindow(source, node.text));
    } else if ((ts.isShorthandPropertyAssignment(parent) || ts.isPropertyAssignment(parent)) && parent.name === node && assignedFrom(parent.parent)) {
      const { source, type } = assignedFrom(parent.parent);
      native = (!!type && typeHasNative(type, node.text)) || (!!source && isWindow(source, node.text));
    } else native = ts.isIdentifier(node) && isLibSymbol(ts.isShorthandPropertyAssignment(parent) ? checker.getShorthandAssignmentValueSymbol(parent) : checker.getSymbolAtLocation(node));
    return native ? node.text : null;
  }

  const dialogs = [];
  for (const sf of sources) {
    const script = html.get(sf.fileName);
    const found = [];
    const visit = node => {
      if (ts.isTypeNode(node) || ts.isTypeOfExpression(node)) return;
      const kind = nativeDialog(node);
      if (kind) {
        let shown = node.parent;
        while (shown.parent && (ts.isParenthesizedExpression(shown.parent) || (ts.isCallExpression(shown.parent) && shown.parent.expression === shown))) shown = shown.parent;
        found.push({ node, kind, shown });
      }
      ts.forEachChild(node, visit);
    };
    visit(sf);
    const masks = found.map(({ node, kind, shown }) => {
      const whole = ts.isCallExpression(shown) && node.end <= shown.expression.end ? shown : node;
      return { start: whole.getStart(sf), end: whole.end, kind };
    });
    for (const { node, kind, shown } of found) {
      const owner = ownerOf(node, sf);
      if (script?.owner) owner[0] = script.owner;
      dialogs.push({
        file: script?.file ?? sf.fileName.slice(vroot.length + 1), kind,
        text: squash(shown.getText(sf)).slice(0, 200),
        line: sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1,
        owner, ...actionOf(node, masks, sf),
      });
    }
  }
  return dialogs;
}

/** Popis prvku, na ktorom je obsluha udalosti: viditeľný text, inak pomenovanie z atribútov. */
function elementLabel(opening, sf) {
  const children = ts.isJsxElement(opening.parent) ? squash(opening.parent.children.map(c => c.getText(sf)).join('')) : '';
  const named = opening.attributes.properties.filter(a => ts.isJsxAttribute(a) && ['aria-label', 'title', 'id', 'name'].includes(a.name.getText(sf)));
  return `${opening.tagName.getText(sf)}[${children || named.map(a => squash(a.getText(sf))).join(' ')}]`;
}
/** Pomenované miesto volania od vonkajšieho po najbližšie, napr. App > remove alebo App > button[Zmazať].onClick. Funkcia bez mena je ''. */
function ownerOf(node, sf) {
  const owner = [];
  let anonymous = false; // prešli sme funkciou bez mena; meno jej dá premenná, vlastnosť alebo priradenie nad ňou
  for (let n = node.parent; n; n = n.parent) {
    if (ts.isJsxAttribute(n)) { owner.unshift(`${elementLabel(n.parent.parent, sf)}.${n.name.getText(sf)}`); anonymous = false; }
    else if (ts.isFunctionLike(n)) {
      if (anonymous) owner.unshift('');
      if (n.name) owner.unshift(n.name.getText(sf));
      anonymous = !n.name;
    } else if (anonymous) {
      const name = ts.isVariableDeclaration(n) || ts.isPropertyAssignment(n) || ts.isPropertyDeclaration(n) ? n.name.getText(sf)
        : ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.EqualsToken ? squash(n.left.getText(sf))
          : ts.isCallExpression(n) && n.arguments[0] && ts.isStringLiteralLike(n.arguments[0]) ? `${squash(n.expression.getText(sf))}(${n.arguments[0].text})` : null;
      if (name) { owner.unshift(name); anonymous = false; }
    }
  }
  if (anonymous) owner.unshift('');
  return owner;
}
/** Akcia, ku ktorej dialóg patrí: odtlačok najbližšej funkcie (mimo funkcie celého príkazu) bez samotných dialógov a bez mena funkcie.
 *  bare = okrem dialógu tam nič iné nebeží, odtlačok preto akciu sám neodlíši. */
function actionOf(node, masks, sf) {
  let scope = node;
  while (scope.parent && !ts.isFunctionLike(scope) && !ts.isSourceFile(scope.parent)) scope = scope.parent;
  const start = scope.getStart(sf);
  const cuts = masks.filter(m => m.start >= start && m.end <= scope.end);
  if (ts.isFunctionLike(scope) && scope.name) cuts.push({ start: scope.name.getStart(sf), end: scope.name.end, kind: 'name' });
  let text = '', at = start;
  for (const cut of cuts.sort((a, b) => a.start - b.start || b.end - a.end)) {
    if (cut.start < at) continue;
    text += sf.text.slice(at, cut.start) + `<${cut.kind}>`;
    at = cut.end;
  }
  let bare = true;
  const visit = n => {
    if (cuts.some(c => c.start === n.getStart(sf) && c.end === n.end)) return;
    if (ts.isCallExpression(n) || ts.isNewExpression(n) || ts.isDeleteExpression(n) || ts.isPostfixUnaryExpression(n) || ts.isTaggedTemplateExpression(n)
      || (ts.isPrefixUnaryExpression(n) && [ts.SyntaxKind.PlusPlusToken, ts.SyntaxKind.MinusMinusToken].includes(n.operator))
      || (ts.isBinaryExpression(n) && n.operatorToken.kind >= ts.SyntaxKind.FirstAssignment && n.operatorToken.kind <= ts.SyntaxKind.LastAssignment)) bare = false;
    else ts.forEachChild(n, visit);
  };
  visit(scope);
  return { scope: createHash('sha256').update(squash(text + sf.text.slice(at, scope.end))).digest('hex').slice(0, 32), bare };
}

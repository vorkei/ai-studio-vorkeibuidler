import ts from 'typescript';
import type { GeneratedFile } from './schemas';

/* Opravy exportov a CSS cez TypeScript AST (nie regex). Pri nejasnom výsledku súbor nemení. */

function parse(path: string, content: string): ts.SourceFile {
  return ts.createSourceFile(path, content, ts.ScriptTarget.ES2022, true, path.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
}

/** Má modul default export (vrátane `export default …`, `export { X as default }`)? Re-export `default as Other` sa nerátа. */
function hasDefaultExport(sf: ts.SourceFile): boolean {
  return sf.statements.some(st => {
    if (ts.canHaveModifiers(st) && ts.getModifiers(st)?.some(m => m.kind === ts.SyntaxKind.DefaultKeyword)) return true;
    if (ts.isExportAssignment(st) && !st.isExportEquals) return true;
    if (ts.isExportDeclaration(st) && !st.moduleSpecifier && st.exportClause && ts.isNamedExports(st.exportClause)) {
      return st.exportClause.elements.some(el => el.name.text === 'default');
    }
    return false;
  });
}

/** Deklaruje modul lokálne `App` (function, class alebo const)? Import App z iného súboru nestačí. */
function declaresLocalApp(sf: ts.SourceFile): boolean {
  return sf.statements.some(st => {
    if ((ts.isFunctionDeclaration(st) || ts.isClassDeclaration(st)) && st.name?.text === 'App') return true;
    if (ts.isVariableStatement(st)) return st.declarationList.declarations.some(d => ts.isIdentifier(d.name) && d.name.text === 'App');
    return false;
  });
}

/** Importuje main.tsx default export App z ./App? */
function mainImportsDefaultApp(sf: ts.SourceFile): boolean {
  return sf.statements.some(st =>
    ts.isImportDeclaration(st) && ts.isStringLiteral(st.moduleSpecifier) &&
    /^\.\/App(\.tsx?)?$/.test(st.moduleSpecifier.text) &&
    st.importClause?.name?.text === 'App');
}

/** Pridá `export default App;` iba ak App je lokálne deklarovaný a modul nemá default export. */
export function ensureAppDefaultExportAst(files: GeneratedFile[]): GeneratedFile[] {
  const main = files.find(f => f.path === 'src/main.tsx');
  if (!main || !mainImportsDefaultApp(parse('main.tsx', main.content))) return files;
  return files.map(f => {
    if (f.path !== 'src/App.tsx') return f;
    const sf = parse('App.tsx', f.content);
    if (hasDefaultExport(sf) || !declaresLocalApp(sf)) return f;
    return { ...f, content: `${f.content.trimEnd()}\n\nexport default App;\n` };
  });
}

/** Zodpovedá import CSS index.css (import, side-effect import, @import v CSS)? Komentáre sa ignorujú. */
function importsIndexCss(path: string, content: string): boolean {
  if (path.endsWith('.css')) return /@import\s*(?:url\()?\s*['"][^'"]*index\.css['"]/.test(content) && /^\s*@import/m.test(content);
  const sf = parse(path, content);
  return sf.statements.some(st => ts.isImportDeclaration(st) && ts.isStringLiteral(st.moduleSpecifier) && /(^|\/)index\.css$/.test(st.moduleSpecifier.text));
}

/** Index in source where the import block may start: after the prologue directives ("use client" …). */
function insertionOffset(sf: ts.SourceFile): number {
  let pos = 0;
  for (const st of sf.statements) {
    if (ts.isExpressionStatement(st) && ts.isStringLiteral(st.expression)) pos = st.end;
    else break;
  }
  return pos;
}

/** Ak index.css existuje a nikto ho neimportuje, vloží `import './index.css';` do main.tsx za úvodné direktívy. */
export function ensureStylesImportedAst(files: GeneratedFile[]): GeneratedFile[] {
  if (!files.some(f => f.path === 'src/index.css')) return files;
  if (files.some(f => /\.(?:[jt]sx?|css)$/.test(f.path) && importsIndexCss(f.path, f.content))) return files;
  const main = files.find(f => f.path === 'src/main.tsx');
  if (!main) return files;
  const sf = parse('main.tsx', main.content);
  const at = insertionOffset(sf);
  const content = `${main.content.slice(0, at)}${at ? '\n' : ''}import './index.css';\n${main.content.slice(at).replace(/^\n/, '')}`;
  return files.map(f => f.path === 'src/main.tsx' ? { ...f, content } : f);
}

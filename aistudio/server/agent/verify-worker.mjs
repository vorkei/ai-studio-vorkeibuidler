// Samostatný proces: typová kontrola vygenerovaných súborov v pamäti. Kód používateľa sa nespúšťa.
// Čítanie zo súborového systému je povolené iba pre knižnice TypeScriptu; súbory servera sa nečítajú.
import ts from 'typescript';
import fs from 'node:fs';
import path from 'node:path';
import { findDialogs } from './verify-dialogs.mjs';

const VROOT = '/__project__';
const AMBIENT = VROOT + '/__ambient__.d.ts';
const libDir = path.dirname(ts.getDefaultLibFilePath({}));

let input = '';
process.stdin.setEncoding('utf8');
for await (const chunk of process.stdin) input += chunk;
const { files, ambientModules } = JSON.parse(input);

const memory = new Map();
for (const f of files) memory.set(VROOT + '/' + f.path, f.content);
memory.set(AMBIENT, ambientModules.map(m => `declare module ${JSON.stringify(m)};`).join('\n') + '\n');
const reads = new Set();

function readText(name) {
  if (memory.has(name)) { reads.add('memory'); return memory.get(name); }
  if (name.startsWith(libDir + path.sep)) {
    reads.add('typescript-lib');
    try { return fs.readFileSync(name, 'utf8'); } catch { return undefined; }
  }
  return undefined; // absolútne cesty, ../ a /// <reference> mimo projektu sa nečítajú
}

const options = {
  target: ts.ScriptTarget.ES2022,
  module: ts.ModuleKind.ESNext,
  moduleResolution: ts.ModuleResolutionKind.Bundler,
  jsx: ts.JsxEmit.ReactJSX,
  noEmit: true,
  strict: false,
  noImplicitAny: false,
  skipLibCheck: true,
  types: [],
  lib: ['lib.es2022.d.ts', 'lib.dom.d.ts'],
  isolatedModules: true,
};

const libSources = new Map(); // knižnice TypeScriptu číta aj kontrola dialógov, stačí ich spracovať raz
const host = {
  getSourceFile(name, language) {
    if (libSources.has(name)) return libSources.get(name);
    const text = readText(name);
    const source = text === undefined ? undefined : ts.createSourceFile(name, text, language, true);
    if (source && !memory.has(name)) libSources.set(name, source);
    return source;
  },
  getDefaultLibFileName: o => ts.getDefaultLibFilePath(o),
  writeFile() {},
  getCurrentDirectory: () => VROOT,
  getCanonicalFileName: f => f,
  useCaseSensitiveFileNames: () => true,
  getNewLine: () => '\n',
  fileExists: name => readText(name) !== undefined,
  readFile: name => readText(name),
  directoryExists: d => d === VROOT || d.startsWith(VROOT + '/') || d === libDir,
  getDirectories: () => [],
};

// vite.config.ts importuje balík vite, ktorý overovacie prostredie nemá (má iba React typy). Aplikačný kód sa kontroluje celý.
const rootNames = [...memory.keys()].filter(k => /\.(tsx?|jsx?)$/.test(k) && k !== VROOT + '/vite.config.ts');
const program = ts.createProgram({ rootNames, options, host });
const all = [...program.getSyntacticDiagnostics(), ...program.getSemanticDiagnostics(), ...program.getGlobalDiagnostics(), ...program.getOptionsDiagnostics()];
const diagnostics = all
  .filter(d => d.file ? d.file.fileName.startsWith(VROOT + '/') && d.file.fileName !== AMBIENT : true)
  .map(d => {
    const pos = d.file && d.start !== undefined ? d.file.getLineAndCharacterOfPosition(d.start) : null;
    return {
      file: d.file ? d.file.fileName.slice(VROOT.length + 1) : '-',
      code: d.code,
      message: ts.flattenDiagnosticMessageText(d.messageText, '\n').slice(0, 300),
      line: pos ? pos.line + 1 : null,
    };
  });

const dialogs = findDialogs({ files, ambientModules, options, host, vroot: VROOT, libDir });
process.stdout.write(JSON.stringify({ diagnostics, reads: [...reads], dialogs }));

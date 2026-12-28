// @vitest-environment node
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { verifyTypes, isFatalDiagnostic } from '../../../server/agent/verify';

const fixtures = resolve(__dirname, '../../fixtures/generated');
function load(name: string) {
  const dir = join(fixtures, name);
  const walk = (d: string): string[] => readdirSync(d).flatMap(e => statSync(join(d, e)).isDirectory() ? walk(join(d, e)) : [join(d, e)]);
  return walk(dir).map(p => ({ path: relative(dir, p), content: readFileSync(p, 'utf8') }));
}

describe('verify-types: fatálne chyby pred hotovo', () => {
  it.each([
    ['B1-medium-1', 2304, 'timeInSeconds'],
    ['B2-medium-2', 2304, 'minutes'],
    ['B1-large-1', 2614, 'Controls'],
    ['B2-small-2', 2614, 'AppLayout'],
    ['B1-small-1', 1232, ''],
  ])('%s zlyhá s TS%i', async (name, code) => {
    const r = await verifyTypes(load(name));
    expect(r.ok).toBe(false);
    expect(r.fatal.some(d => d.code === code)).toBe(true);
  });

  it('dobrý výstup B2-large-2 prejde (varovania nie sú fatálne)', async () => {
    const r = await verifyTypes(load('B2-large-2'));
    expect(r.fatal).toEqual([]);
    expect(r.ok).toBe(true);
  });

  it('klasifikácia: TS1xxx, TS2304, TS2614 sú fatálne; napr. TS6133 nie', () => {
    expect(isFatalDiagnostic({ code: 1005 })).toBe(true);
    expect(isFatalDiagnostic({ code: 2304 })).toBe(true);
    expect(isFatalDiagnostic({ code: 2614 })).toBe(true);
    expect(isFatalDiagnostic({ code: 6133 })).toBe(false);
  });
});

describe('verify-types: kód projektu nesmie čítať súbory servera', () => {
  it('absolútne cesty, ../ a /// <reference path> mimo projektu sa nečítajú', async () => {
    const serverFile = resolve(__dirname, '../../../server/index.ts');
    const r = await verifyTypes([{
      path: 'src/App.tsx',
      content: `/// <reference path="${serverFile}" />\nimport hosts from '/etc/hosts';\nimport pkg from '../../package.json';\nimport x from '${serverFile}';\nexport default function App(){ return null; }\n`,
    }]);
    expect(r.ok).toBe(false);
    for (const read of r.reads) expect(read === 'memory' || read === 'typescript-lib' || read.includes('node_modules/typescript')).toBe(true);
    expect(r.reads.some(read => read.includes('/server/'))).toBe(false);
    expect(existsSync(serverFile)).toBe(true);
  });

  it('chybný import mimo projektu je fatálny (TS2307) a neprečíta obsah', async () => {
    const r = await verifyTypes([{ path: 'src/App.tsx', content: `import s from '/etc/passwd';\nexport default function App(){ return s; }\n` }]);
    expect(r.fatal.some(d => d.code === 2307)).toBe(true);
  });
});

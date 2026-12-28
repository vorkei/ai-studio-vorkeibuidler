import { describe, expect, it } from 'vitest';
import { relaxUnusedChecks } from '../../src/services/export/zipExport';

describe('relaxUnusedChecks (TS6133 in exported projects)', () => {
  it('turns off noUnusedLocals and noUnusedParameters in every tsconfig and keeps the other options', () => {
    const out = relaxUnusedChecks([
      { path: 'tsconfig.json', content: JSON.stringify({ compilerOptions: { strict: true, noUnusedLocals: true, noUnusedParameters: true, target: 'ES2022' }, include: ['src'] }) },
      { path: 'tsconfig.app.json', content: JSON.stringify({ compilerOptions: { noUnusedLocals: true } }) },
    ]);
    const a = JSON.parse(out[0]!.content);
    expect(a.compilerOptions).toMatchObject({ strict: true, target: 'ES2022', noUnusedLocals: false, noUnusedParameters: false });
    expect(a.include).toEqual(['src']);
    expect(JSON.parse(out[1]!.content).compilerOptions).toMatchObject({ noUnusedLocals: false, noUnusedParameters: false });
  });

  it('leaves non-tsconfig files and unparsable tsconfig content untouched', () => {
    const files = [
      { path: 'src/main.tsx', content: 'const noUnusedLocals = true;' },
      { path: 'tsconfig.json', content: '{ not json' },
    ];
    expect(relaxUnusedChecks(files)).toEqual(files);
  });
});

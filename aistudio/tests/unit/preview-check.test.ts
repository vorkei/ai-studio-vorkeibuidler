import { describe, expect, it } from 'vitest';
import { describeIssue, parseProbeReport } from '../../src/features/workspace/previewCheck';

describe('správa z náhľadu je nedôveryhodný vstup', () => {
  it('prijme platný tvar a orezaný text', () => {
    expect(parseProbeReport([{ kind: 'covered', label: '  Objednávky\n\u0007 ', by: 'header' }, { kind: 'overflow', label: '' }]))
      .toEqual([{ kind: 'covered', label: 'Objednávky', by: 'header' }, { kind: 'overflow', label: '' }]);
    expect(parseProbeReport([{ kind: 'covered', label: 'x'.repeat(500), by: 'script' }])).toEqual([{ kind: 'covered', label: 'x'.repeat(60), by: 'other' }]);
  });
  it.each([
    ['nie je pole', { kind: 'empty' }], ['neznámy druh', [{ kind: 'eval', label: '' }]], ['text nie je text', [{ kind: 'empty', label: 5 }]],
    ['prázdna položka', [null]], ['priveľa nálezov', Array.from({ length: 51 }, () => ({ kind: 'overflow', label: '' }))],
  ])('odmietne: %s', (_name, value) => expect(parseProbeReport(value)).toBeNull());
});

describe('ľudský popis', () => {
  it.each([
    [{ kind: 'covered', label: 'Objednávky', by: 'header', widths: [360, 390, 412] }, 'Na telefóne hlavička zakrýva „Objednávky“.'],
    [{ kind: 'covered', label: 'Chat', by: 'other', widths: [1280] }, 'Na počítači iný prvok zakrýva „Chat“.'],
    [{ kind: 'overflow', label: '', widths: [360, 768, 1280] }, 'Na každej obrazovke je stránka širšia než displej.'],
    [{ kind: 'overflow', label: '', widths: [768] }, 'Na tablete je stránka širšia než displej.'],
    [{ kind: 'unreachable', label: 'Množstvo', widths: [390, 768] }, 'Na telefóne a tablete sa nedá dostať k „Množstvo“.'],
    [{ kind: 'empty', label: '', widths: [390] }, 'Appka sa otvorila, ale nič neukázala.'],
    [{ kind: 'covered', label: '', by: 'nav', widths: [390] }, 'Na telefóne menu zakrýva prvok bez názvu.'],
  ] as const)('%#', (issue, text) => expect(describeIssue({ ...issue, widths: [...issue.widths] })).toBe(text));
});

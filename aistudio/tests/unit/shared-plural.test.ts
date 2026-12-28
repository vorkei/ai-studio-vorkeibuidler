import { describe, it, expect } from 'vitest';
import { pluralSk, countFiles } from '../../shared/plural';

describe('pluralSk: slovenské skloňovanie počtu', () => {
  it.each([
    [0, 'súborov'], [1, 'súbor'], [2, 'súbory'], [3, 'súbory'], [4, 'súbory'], [5, 'súborov'],
    [10, 'súborov'], [11, 'súborov'], [12, 'súborov'], [14, 'súborov'], [15, 'súborov'],
    [21, 'súbor'], [22, 'súbory'], [25, 'súborov'], [101, 'súbor'], [111, 'súborov'], [112, 'súborov'], [122, 'súbory'],
  ])('%i → %s', (n, word) => {
    expect(pluralSk(n, ['súbor', 'súbory', 'súborov'])).toBe(word);
  });
  it('countFiles píše číslo a tvar', () => {
    expect(countFiles(1)).toBe('1 súbor');
    expect(countFiles(2)).toBe('2 súbory');
    expect(countFiles(5)).toBe('5 súborov');
  });
});

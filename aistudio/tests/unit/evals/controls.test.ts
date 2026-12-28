import { describe, expect, it } from 'vitest';
import {
  ControlMissingError,
  ControlUnrecognizedError,
  ResultMismatchError,
  amount,
  dateValue,
  diffControls,
  type ControlSnapshot,
} from '../../../tools/evals/browser-checks/controls';

describe('eval control value parsers', () => {
  it('compares amounts by value rather than currency or decimal format', () => {
    expect(amount('50 €')).toBe(50);
    expect(amount('50.00 €')).toBe(50);
    expect(amount('50,00 €')).toBe(50);
    expect(amount('0,10 €')).toBe(0.1);
    expect(amount('−50 €')).toBe(-50);
  });

  it('handles thousands separators, NBSP and narrow NBSP', () => {
    expect(amount('1 234,56 €', 'sk')).toBe(1234.56);
    expect(amount('1\u00a0234,56 €', 'cs')).toBe(1234.56);
    expect(amount('1\u202f234,56 €', 'sk')).toBe(1234.56);
    expect(amount('1,234.56 €', 'en')).toBe(1234.56);
    expect(amount('1.234,56 €', 'sk')).toBe(1234.56);
    expect(amount('1,234 €', 'en')).toBe(1234);
  });

  it('returns the same UTC day for ISO, localized and English dates', () => {
    const expected = Date.UTC(2026, 2, 4);
    expect(dateValue('2026-03-04')).toBe(expected);
    expect(dateValue('4. 3. 2026', 'sk')).toBe(expected);
    expect(dateValue('04.03.2026', 'cs')).toBe(expected);
    expect(dateValue('March 4, 2026', 'en')).toBe(expected);
    expect(dateValue('4 March 2026', 'en')).toBe(expected);
  });

  it('rejects invalid or unknown values', () => {
    expect(Number.isNaN(amount('no amount'))).toBe(true);
    expect(Number.isNaN(dateValue('31. 2. 2026', 'sk'))).toBe(true);
    expect(Number.isNaN(dateValue('not a date', 'en'))).toBe(true);
  });
});

describe('diffControls', () => {
  const baseline: ControlSnapshot = {
    entries: [{ role: 'button', name: 'A' }, { role: 'checkbox', name: 'Sound' }],
    raw: 'before',
  };

  it('returns only new role and accessible-name pairs', () => {
    const current: ControlSnapshot = {
      entries: [...baseline.entries, { role: 'button', name: 'B' }, { role: 'button', name: 'B' }],
      raw: 'after',
    };
    expect(diffControls(baseline, current)).toEqual([{ role: 'button', name: 'B' }]);
    expect(diffControls(baseline, baseline)).toEqual([]);
  });

  it('does not mutate either snapshot', () => {
    const current: ControlSnapshot = { entries: [{ role: 'button', name: 'New' }], raw: 'current' };
    const beforeEntries = [...baseline.entries];
    const currentEntries = [...current.entries];
    diffControls(baseline, current);
    expect(baseline.entries).toEqual(beforeEntries);
    expect(current.entries).toEqual(currentEntries);
  });
});

describe('control errors', () => {
  it('keeps missing, unrecognized and mismatched results distinct', () => {
    const missing = new ControlMissingError('missing control');
    const mismatch = new ResultMismatchError('wrong state');
    const unrecognized = new ControlUnrecognizedError('unknown control', [{ role: 'button', name: 'Mystery' }]);

    expect(missing).toBeInstanceOf(Error);
    expect(missing.name).toBe('ControlMissingError');
    expect(mismatch).toBeInstanceOf(Error);
    expect(mismatch.name).toBe('ResultMismatchError');
    expect(unrecognized).toBeInstanceOf(Error);
    expect(unrecognized.name).toBe('ControlUnrecognizedError');
    expect(unrecognized.message).toContain('button');
    expect(unrecognized.message).toContain('Mystery');
    expect(unrecognized.candidates).toEqual([{ role: 'button', name: 'Mystery' }]);
  });

  it('accepts a candidate list directly for diagnostics', () => {
    const error = new ControlUnrecognizedError([{ role: 'switch', name: 'Sound' }]);
    expect(error.message).toContain('switch');
    expect(error.message).toContain('Sound');
  });
});

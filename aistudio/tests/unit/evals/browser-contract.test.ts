import { describe, expect, it } from 'vitest';
import { CheckToolTimeoutError, classifyCheckError } from '../../../tools/evals/run-browser-checks';
import { EvalToolError, meetsExpectation } from '../../../tools/evals/results';
import { AmbiguousCheckError, ambiguous, numericValues } from '../../../tools/evals/browser-checks/helpers';

describe('browser check contract', () => {
  it('keeps actual results separate from expectation matching', () => {
    expect(meetsExpectation('NOT TESTED', 'PASS')).toBe(false);
    expect(meetsExpectation('PASS', 'NOT TESTED')).toBe(false);
    expect(meetsExpectation('FAIL', 'FAIL')).toBe(true);
    expect(meetsExpectation('PASS', 'FAIL')).toBe(false);
    expect(meetsExpectation('NOT TESTED', 'NOT TESTED')).toBe(true);
  });

  it('classifies tool timeout as BLOCKED and locator timeout as unclassified, never proven FAIL', () => {
    expect(classifyCheckError(new CheckToolTimeoutError()).actual).toBe('BLOCKED');
    expect(classifyCheckError(new EvalToolError('download read failed')).actual).toBe('BLOCKED');
    expect(classifyCheckError(new Error('locator.click: Timeout 2500ms exceeded')).actual).toBe('NOT TESTED');
    expect(classifyCheckError(new Error('Target closed')).actual).toBe('BLOCKED');
    expect(classifyCheckError(new Error('Expected: 2\nReceived: 1')).actual).toBe('FAIL');
  });

  it('has an explicit ambiguity error and compares numeric values rather than formats', () => {
    expect(() => ambiguous('two possible controls')).toThrow(AmbiguousCheckError);
    expect(numericValues('50.00 €; 50,00 €; 50 €')).toEqual([50, 50, 50]);
  });
});

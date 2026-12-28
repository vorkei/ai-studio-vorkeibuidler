import { expect, it } from 'vitest';
import { repairErrors } from '../../../tools/evals/repair-guard';

const file = (sha256: string) => [{ path: 'src/App.tsx', sha256 }];
const good = {
  solutionFiles: { reference: file('a'), 'reference-alt': file('b'), broken: file('c') },
  modes: {
    project: { build: 'PASS', steps: ['FAIL', 'NOT TESTED', 'PASS'] },
    reference: { build: 'PASS', steps: ['PASS', 'PASS', 'PASS'] },
    'reference-alt': { build: 'PASS', steps: ['PASS', 'PASS', 'PASS'] },
    broken: { build: 'PASS', steps: ['PASS', 'FAIL', 'PASS'] },
  },
};

it('accepts a repair with two different fixes and a wrong one', () => expect(repairErrors(good)).toEqual([]));

it.each([
  ['the original app does not show the fault', { ...good, modes: { ...good.modes, project: { build: 'PASS', steps: ['PASS', 'PASS', 'PASS'] } } }, /project must FAIL/],
  ['a second fix is missing', { ...good, solutionFiles: { reference: file('a'), broken: file('c') } }, /reference-alt is missing/],
  ['both fixes are the same', { ...good, solutionFiles: { ...good.solutionFiles, 'reference-alt': file('a') } }, /are identical/],
  ['a correct fix is expected to fail', { ...good, modes: { ...good.modes, reference: { build: 'PASS', steps: ['PASS', 'NOT TESTED', 'PASS'] } } }, /reference step 1 must be PASS/],
  ['no wrong fix fails', { ...good, modes: { ...good.modes, broken: { build: 'PASS', steps: ['PASS', 'PASS', 'PASS'] } } }, /broken must declare a FAIL/],
  ['a step is skipped before anything failed', { ...good, modes: { ...good.modes, broken: { build: 'PASS', steps: ['NOT TESTED', 'FAIL', 'PASS'] } } }, /NOT TESTED without an earlier FAIL/],
])('rejects a repair when %s', (_name, fixture, message) => expect(repairErrors(fixture).join('\n')).toMatch(message));

import { describe, expect, it } from 'vitest';
import { SYSTEM_GENERATE } from '../../../server/agent/prompts';

describe('generator layout rule for the header at 390 px', () => {
  it('forbids overlapping header controls and absolute positioning over the title', () => {
    expect(SYSTEM_GENERATE).toMatch(/390 px sa NESMÚ prekrývať/);
    expect(SYSTEM_GENERATE).toMatch(/flex-wrap/);
    expect(SYSTEM_GENERATE).toMatch(/nikdy nedávaj position:absolute ani fixed nad text nadpisu/);
  });
});

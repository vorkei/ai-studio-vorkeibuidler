import { describe, expect, it } from 'vitest';
import { lifecycleWarnings, modelStatus, redirectLegacyChoice, replacementFor, MODEL_LIFECYCLE } from '../../../server/providers/lifecycle';
import { configuredProviders } from '../../../server/providers/runtime';

const day = (iso: string) => new Date(iso + 'T12:00:00Z');

describe('Mistral model lifecycle', () => {
  it('codestral is deprecated until 31. 12. 2026 and retired after it, replaced by mistral-large-latest', () => {
    expect(modelStatus('codestral-latest', day('2026-12-01'))).toBe('deprecated');
    expect(modelStatus('codestral-latest', day('2026-12-31'))).toBe('retired');
    expect(replacementFor('codestral-latest', day('2027-01-02'))).toBe('mistral-large-latest');
    expect(replacementFor('codestral-latest', day('2026-12-01'))).toBe('codestral-latest');
  });

  it('devstral (Devstral 2) is retired since 31. 7. 2026 and is replaced by mistral-medium-latest', () => {
    expect(modelStatus('devstral-latest', day('2026-12-26'))).toBe('retired');
    expect(replacementFor('devstral-latest', day('2026-12-26'))).toBe('mistral-medium-latest');
  });

  it('an unverified retirement date only warns and never blocks', () => {
    expect(modelStatus('mistral-large-2512', day('2027-06-01'))).toBe('deprecated');
    expect(replacementFor('mistral-large-2512', day('2027-06-01'))).toBe('mistral-large-2512');
  });

  it('the current default and unknown models are active and never replaced', () => {
    expect(modelStatus('mistral-large-latest', day('2027-06-01'))).toBe('active');
    expect(replacementFor('some-new-model', day('2027-06-01'))).toBe('some-new-model');
  });

  it('warnings name the replacement and the date; retired models get an explicit message', () => {
    const warnings = lifecycleWarnings(['devstral-latest', 'mistral-large-latest'], day('2026-12-26'));
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatch(/devstral-latest je vypnutý od 2026-07-31; používa sa náhrada mistral-medium-latest/);
    const soon = lifecycleWarnings(['mistral-medium-3-5'], day('2027-03-15'));
    expect(soon[0]).toMatch(/zastaraný, vypne sa 2027-04-30/);
  });

  it('old UI choices are redirected to a supported model instead of failing', () => {
    expect(redirectLegacyChoice('devstral')).toBe('mistral-large');
    expect(redirectLegacyChoice('codestral')).toBe('mistral-large');
    expect(redirectLegacyChoice('mistral-small')).toBe('mistral-small');
  });

  it('every entry names a replacement and a source', () => {
    for (const entry of MODEL_LIFECYCLE) {
      expect(entry.replacement).toMatch(/^mistral-/);
      expect(entry.source.length).toBeGreaterThan(0);
    }
  });
});

describe('configured Mistral model after lifecycle', () => {
  it('a retired MISTRAL_MODEL is replaced at startup, not served', () => {
    const warn = console.warn; const warnings: string[] = [];
    console.warn = (...args: unknown[]) => { warnings.push(args.map(String).join(' ')); };
    try {
      const registry = configuredProviders({ MISTRAL_API_KEY: 'test-only', MISTRAL_MODEL: 'devstral-latest' });
      const ids = registry.catalog().models.map(model => model.id);
      expect(ids).not.toContain('devstral');
    } finally { console.warn = warn; }
  });
});

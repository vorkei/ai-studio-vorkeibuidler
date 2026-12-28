import { describe, expect, it } from 'vitest';
import { SYSTEM_GENERATE } from '../../../server/agent/prompts';

const rule = (name: string) => SYSTEM_GENERATE.split('\n').find(line => line.startsWith(`- ${name}:`)) ?? '';
describe('pravidlá správania vygenerovanej appky', () => {
  it('obmedzenia zobrazené v UI sa vynucujú vrátane konca termínu', () => {
    expect(rule('Obmedzenia')).toMatch(/vynucuj.*logike/);
    expect(rule('Obmedzenia')).toMatch(/koniec termínu.*nie iba začiatok/);
  });
  it('neplatný vstup ukáže chybu a nevyhodí výnimku', () => {
    expect(rule('Vstupy')).toMatch(/chyb.*pri poli.*nikdy nevyhodí výnimku/);
  });
  it('nevratná akcia má vlastný dialóg, natívne dialógy sú zakázané', () => {
    expect(rule('Potvrdenie')).toMatch(/vlastným dialógom/);
    expect(rule('Potvrdenie')).toMatch(/confirm.*alert.*prompt.*zablokované/);
  });
  it('deň sa určuje podľa miestneho času, nie UTC', () => {
    expect(rule('Dátumy')).toMatch(/miestneho času.*nie.*toISOString/);
  });
});

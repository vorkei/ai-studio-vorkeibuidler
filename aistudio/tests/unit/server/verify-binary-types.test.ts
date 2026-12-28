// @vitest-environment node
import { expect, it } from 'vitest';
import { verifyTypes } from '../../../server/agent/verify';

/* Od TypeScriptu 5.7 je `Uint8Array` generický a tieto bežné zápisy hlásia chybu typu. Za behu fungujú, appku preto nesmú zastaviť. */
it('binárne dáta v appke novšia typová kontrola nezablokuje', async () => {
  const result = await verifyTypes([{ path: 'src/bytes.ts', content: [
    'export const blob = (bytes: Uint8Array) => new Blob([bytes]);',
    "export const digest = (bytes: Uint8Array) => crypto.subtle.digest('SHA-256', bytes);",
    "export const send = (bytes: Uint8Array) => fetch('/x', { method: 'POST', body: bytes });",
    'export const wave = (node: AnalyserNode, bytes: Uint8Array) => node.getByteTimeDomainData(bytes);',
  ].join('\n') }]);
  expect(result.warnings.map(d => d.line)).toEqual([1, 2, 3, 4]);
  expect(result.fatal).toEqual([]);
  expect(result.ok).toBe(true);
}, 30_000);

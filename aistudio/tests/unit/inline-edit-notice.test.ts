// @vitest-environment node
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = resolve(__dirname, '../..');
const workspaceSrc = readFileSync(resolve(root, 'src/features/workspace/Workspace.tsx'), 'utf8');

const OLD_NOTICE = 'Text upravený v náhľade';
const NEW_NOTICE = 'Zmena je iba v náhľade a neuložila sa';

/** Vráti zdrojový kód bloku `if (<marker>) { ... }` (so správnym párovaním zátvoriek). */
function extractIfBlock(src: string, marker: string): string {
  const start = src.indexOf(marker);
  if (start === -1) throw new Error(`Marker not found: ${marker}`);
  const open = src.indexOf('{', start);
  let depth = 0;
  for (let i = open; i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}') {
      depth--;
      if (depth === 0) return src.slice(start, i + 1);
    }
  }
  throw new Error(`Unbalanced braces for marker: ${marker}`);
}

const inlineEditBlock = extractIfBlock(workspaceSrc, 'ev.data.type === INSPECTOR_TEXT_EDIT_TYPE');

describe('inline edit notice in Workspace.tsx', () => {
  it('inline edit handler shows the truthful warning (preview-only, not saved)', () => {
    expect(inlineEditBlock).toContain(`toast('${NEW_NOTICE}', 'warn')`);
  });

  it('old misleading notice is gone from Workspace.tsx', () => {
    expect(workspaceSrc).not.toContain(OLD_NOTICE);
    expect(inlineEditBlock).not.toContain(OLD_NOTICE);
  });

  it('inline edit handler does not call any save/persist function (stays preview-only)', () => {
    // Žiadne volania tvaru save…()/persist…(…) ani známe persist/save identifikátory zo store.
    expect(inlineEditBlock).not.toMatch(/\b\w*(?:save|persist)\w*\s*\(/i);
    expect(inlineEditBlock).not.toMatch(/\b(?:persistNow|persistProjectState|saveMeta|saveProject|updateProject|setProject)\b/);
  });
});

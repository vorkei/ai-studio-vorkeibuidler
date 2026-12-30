import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { walkScreens } from './support/screens.ts';

const AXE = readFileSync('node_modules/axe-core/axe.min.js', 'utf8');

type Axe = {
  run: (
    context: object,
    options: object,
  ) => Promise<{ violations: Array<{ id: string; impact: string; nodes: Array<{ target: string[]; failureSummary?: string }> }> }>;
};

/** What is wrong on the screen that is shown now; apps made by people are not ours to judge. */
async function faults(page: Page, touch: boolean): Promise<string[]> {
  await page.evaluate(AXE);
  return page.evaluate(async isTouch => {
    const found: string[] = [];
    // A colour in the middle of a fade would be judged wrongly.
    await Promise.all(document.getAnimations().filter(a => a.effect?.getTiming().iterations !== Infinity).map(a => a.finished.catch(() => null)));
    const { violations } = await (window as unknown as { axe: Axe }).axe.run(
      { exclude: [['iframe']] },
      { resultTypes: ['violations'], iframes: false },
    );
    for (const { id, impact, nodes } of violations) {
      if (impact !== 'serious' && impact !== 'critical') continue;
      for (const node of nodes) found.push(`${impact} ${id}: ${node.target.join(' ')} ${node.failureSummary?.split('\n')[1] ?? ''}`);
    }

    const windows = document.querySelectorAll('[role="dialog"]');
    const top = windows[windows.length - 1];
    const visible = (el: Element) => {
      const box = el.getBoundingClientRect();
      return box.width > 1 && box.height > 1 && getComputedStyle(el).visibility === 'visible' && (!top || top.contains(el));
    };
    const name = (el: Element) => `${el.tagName.toLowerCase()} „${el.getAttribute('aria-label') ?? el.textContent?.trim().slice(0, 40)}“`;

    const headings = [...document.querySelectorAll('h1')].filter(h => h.getClientRects().length > 0);
    if (headings.length !== 1) found.push(`${headings.length} nadpisov h1`);
    if (document.documentElement.scrollWidth > window.innerWidth) found.push('stránka sa posúva do strán');

    if (isTouch) {
      for (const el of document.querySelectorAll('button, a[href], summary, select, input, textarea, [role="tab"], [role="radio"]')) {
        if (!visible(el) || (el instanceof HTMLInputElement && el.type === 'file')) continue;
        // The whole label can be pressed.
        const box = (el.closest('label') && el instanceof HTMLInputElement ? el.closest('label')! : el).getBoundingClientRect();
        // A link inside a sentence is an allowed exception.
        if (el.tagName === 'A' && el.closest('p, li')) continue;
        if (box.width < 43.5 || box.height < 43.5) found.push(`malá plocha ${Math.round(box.width)}×${Math.round(box.height)}: ${name(el)}`);
      }
      for (const el of document.querySelectorAll('input, textarea, select')) {
        if (!visible(el) || (el instanceof HTMLInputElement && ['checkbox', 'radio', 'file'].includes(el.type))) continue;
        const size = parseFloat(getComputedStyle(el).fontSize);
        if (size < 16) found.push(`písmo poľa ${size}px: ${name(el)}`);
      }
    }
    return found;
  }, touch);
}

for (const [width, height] of [[360, 740], [390, 844], [820, 1180], [1440, 900]]) {
  test(`F6: every screen can be read, pressed and heard (${width} px)`, async ({ browser }) => {
    test.setTimeout(110_000);
    const page = await browser.newPage({ viewport: { width, height }, hasTouch: width < 1024 });
    const all: Record<string, string[]> = {};
    await walkScreens(page, async name => {
      const found = await faults(page, width < 1024);
      if (found.length > 0) all[name] = found;
      // For looking at the screens by eye: SNIMKY=/some/folder npx playwright test e2e/design.spec.ts
      if (process.env.SNIMKY) await page.screenshot({ path: `${process.env.SNIMKY}/${width}/${name}.png` });
    });
    await page.close();
    expect(all).toEqual({});
  });
}

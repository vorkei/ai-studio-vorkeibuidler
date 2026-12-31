import type { Locator, Page } from '@playwright/test';

/** Says in plain words what an app does wrong. */
export class CheckFailed extends Error {}

export function expectThat(condition: boolean, problem: string): asserts condition {
  if (!condition) throw new CheckFailed(problem);
}

/** Every number in a text written the Slovak or the English way: „1 234,50 €“, „1,234.50“, „6.0“. */
export function numbersIn(text: string): number[] {
  const found = text.replace(/[\u00a0\u202f\u2009]/g, ' ').match(/[-−]?\d+(?: \d{3})*(?:[.,]\d+)*/g) ?? [];
  return found.map(raw => {
    const plain = raw.replace(/ /g, '').replace('−', '-');
    const decimal = Math.max(plain.lastIndexOf(','), plain.lastIndexOf('.'));
    if (decimal === -1) return Number(plain);
    return Number(`${plain.slice(0, decimal).replace(/[.,]/g, '')}.${plain.slice(decimal + 1)}`);
  });
}

const STEP_MS = 3_000;

/** Works with one app the way a person does, through the `data-testid` names given in the task. */
export class App {
  constructor(readonly page: Page) {
    page.setDefaultTimeout(STEP_MS);
  }

  part(name: string, inside?: Locator): Locator {
    return (inside ?? this.page).locator(`[data-testid="${name}"]`);
  }

  /** The visible parts of this name. */
  async shown(name: string, inside?: Locator): Promise<Locator[]> {
    const visible: Locator[] = [];
    for (const item of await this.part(name, inside).all()) if (await item.isVisible()) visible.push(item);
    return visible;
  }

  /** The visible rows or cards that contain the text. */
  async withText(name: string, text: string): Promise<Locator[]> {
    const found: Locator[] = [];
    for (const item of await this.shown(name)) if (((await item.textContent()) ?? '').includes(text)) found.push(item);
    return found;
  }

  async set(name: string, value: string): Promise<void> {
    const field = this.part(name).first();
    await this.act(`vyplniť „${name}“`, async () => {
      const tag = await field.evaluate(el => el.tagName);
      if (tag === 'SELECT') {
        await field.selectOption(value);
      } else {
        await field.fill(value);
        await field.blur();
      }
    });
    await this.settle();
  }

  /** Number fields refuse text that is not a number, so there the text cannot be typed at all. */
  async trySet(name: string, value: string): Promise<void> {
    const field = this.part(name).first();
    if ((await field.getAttribute('type')) === 'number' && !/^-?\d+(\.\d+)?$/.test(value)) {
      await field.fill('');
      await field.pressSequentially(value);
      await field.blur();
      await this.settle();
    } else {
      await this.set(name, value);
    }
  }

  async click(name: string, inside?: Locator): Promise<void> {
    await this.act(`kliknúť na „${name}“`, () => this.part(name, inside).first().click());
    await this.settle();
  }

  async text(name: string, inside?: Locator): Promise<string> {
    let text = '';
    await this.act(`prečítať „${name}“`, async () => {
      const part = this.part(name, inside).first();
      const isField = await part.evaluate(el => /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName));
      text = isField ? await part.inputValue() : ((await part.textContent()) ?? '');
    });
    return text.replace(/\s+/g, ' ').trim();
  }

  async number(name: string, inside?: Locator): Promise<number> {
    const text = await this.text(name, inside);
    const [first] = numbersIn(text);
    expectThat(first !== undefined, `„${name}“ neukazuje číslo, ale „${text.slice(0, 40)}“`);
    return first;
  }

  async options(name: string): Promise<string[]> {
    return (await this.part(name).first().locator('option').allTextContents()).map(text => text.trim());
  }

  /** What a broken calculation leaves on the screen. */
  async noBrokenNumbers(when: string): Promise<void> {
    const text = await this.page.locator('body').innerText();
    const broken = /\b(NaN|Infinity|undefined)\b/.exec(text);
    expectThat(!broken, `${when} appka ukáže „${broken?.[0]}“`);
  }

  async reload(): Promise<void> {
    await this.page.reload();
    await this.settle();
  }

  async settle(ms = 120): Promise<void> {
    await this.page.waitForTimeout(ms);
  }

  private async act(what: string, step: () => Promise<unknown>): Promise<void> {
    try {
      await step();
    } catch (err) {
      const reason = err instanceof Error ? err.message.split('\n')[0] : 'neznámy dôvod';
      throw new CheckFailed(`nedá sa ${what} (${reason.slice(0, 120)})`);
    }
  }
}

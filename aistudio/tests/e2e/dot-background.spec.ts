import { test, expect, type Page } from '@playwright/test';

/* Bodkované pozadie: mriežka stojí na mieste, hýbe sa iba obsah nad ňou. Overuje sa zo skutočných pixelov. */
const APP_URL = process.env.E2E_APP_URL ?? 'http://localhost:5174';
test.use({ deviceScaleFactor: 3 });

type Dots = { base: number[]; xs: number[]; ys: number[]; size: number };

/** Nájde bodky v prázdnom výreze stránky a vráti ich polohu v CSS pixeloch celej obrazovky. */
async function dotsIn(page: Page, clip: { x: number; y: number; width: number; height: number }): Promise<Dots> {
  const png = (await page.screenshot({ clip, scale: 'device', animations: 'disabled' })).toString('base64');
  return page.evaluate(async ({ png, clip }) => {
    const image = new Image();
    image.src = `data:image/png;base64,${png}`;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = image.width; canvas.height = image.height;
    const context = canvas.getContext('2d')!;
    context.drawImage(image, 0, 0);
    const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
    const scale = image.width / clip.width;
    const columns = new Set<number>(), rows = new Set<number>();
    let lit = 0;
    for (let y = 0; y < canvas.height; y++) for (let x = 0; x < canvas.width; x++) {
      const at = (y * canvas.width + x) * 4;
      if (data[at] > data[0] + 30) { columns.add(x); rows.add(y); lit++; }
    }
    const starts = (values: Set<number>, offset: number) => [...values].sort((a, b) => a - b)
      .filter((value, index, all) => index === 0 || value - all[index - 1] > 1).map(value => value / scale + offset);
    const xs = starts(columns, clip.x), ys = starts(rows, clip.y);
    return { base: [data[0], data[1], data[2]], xs, ys, size: lit / Math.max(1, xs.length * ys.length) };
  }, { png, clip });
}

const gaps = (values: number[]) => values.slice(1).map((value, index) => Math.round((value - values[index]) * 10) / 10);

for (const [width, height] of [[390, 844], [1280, 800]]) {
  test(`úvod ${width}px: jemné bodky po 10 px, pri posúvaní obsahu stoja`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.goto(APP_URL);
    await expect(page.locator('#homeInput')).toBeVisible();
    // Prázdny pás pri pravom okraji: okrem pozadia tam nič nie je.
    const main = page.locator('.lumen-main');
    await main.evaluate(el => { [...el.children].forEach(child => { (child as HTMLElement).style.visibility = 'hidden'; }); });
    const clip = { x: width - 110, y: 300, width: 90, height: 120 };
    const before = await dotsIn(page, clip);
    expect(before.xs.length).toBeGreaterThanOrEqual(8);
    expect(new Set(gaps(before.xs))).toEqual(new Set([10]));
    expect(new Set(gaps(before.ys))).toEqual(new Set([10]));
    expect(before.size, 'bodka má byť 2 × 2 fyzické pixely').toBe(4);

    await main.evaluate(el => { const spacer = document.createElement('div'); spacer.style.cssText = 'height:2000px;flex:none'; el.append(spacer); el.scrollTop = 137; });
    expect(await main.evaluate(el => el.scrollTop)).toBe(137);
    expect(await dotsIn(page, clip)).toEqual(before);
  });
}

test('pracovná plocha: bodky sú pod obsahom, karty a polia zostávajú plné', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(APP_URL);
  await page.fill('#homeInput', 'Web pre štúdio s ponukou služieb');
  await page.click('#homeSend');
  await expect(page.locator('.plan-step.done').first()).toBeVisible({ timeout: 10_000 });
  await expect(page.locator('.msg .content').last()).toBeVisible();
  await expect(page.locator('.device')).toBeVisible();
  const surface = await page.evaluate(() => {
    const color = (selector: string) => getComputedStyle(document.querySelector(selector)!).backgroundColor;
    const layer = getComputedStyle(document.body, '::before');
    return { chat: color('.chat-panel'), canvas: color('.canvas-panel'), message: color('.msg .content'), device: color('.device'),
      position: layer.position, events: layer.pointerEvents, animation: layer.animationName };
  });
  expect(surface).toEqual({ chat: 'rgba(0, 0, 0, 0)', canvas: 'rgba(0, 0, 0, 0)', message: 'rgb(32, 32, 32)', device: expect.stringMatching(/^rgb\(/),
    position: 'fixed', events: 'none', animation: 'none' });
});

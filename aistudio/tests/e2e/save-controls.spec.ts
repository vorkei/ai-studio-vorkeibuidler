import { expect, test, type Page } from '@playwright/test';

async function workspace(page: Page) {
  await page.goto('http://localhost:5174/');
  await expect(page.locator('#homeInput')).toBeVisible({timeout:30000});
  await page.evaluate(async () => {
    const store = window.__forgeStore;
    store.getState().newProject();
    const snap = store.getState().createSnapshot('manual','Test','<p>Test</p>');
    store.setState({liveId:snap.id,liveHtml:snap.html});
    store.getState().setMode('work');
    if (!await store.getState().persistNow()) throw new Error('fixture save failed');
  });
}

for (const width of [390, 1024, 1280]) {
  for (const mode of ['conflict', 'recovery', 'error', 'offline'] as const) {
    test('navigation ' + width + ' ' + mode, async ({page,context}, info) => {
      await page.setViewportSize({width,height:844});
      await workspace(page);
      if (mode === 'offline') await context.setOffline(true);
      else await page.evaluate(mode => {
        const store = window.__forgeStore;
        if (mode === 'recovery') store.setState({recovery:{key:'test',time:1,projectId:store.getState().projectId,projectTitle:'Test',promptDraft:'Text'}});
        else store.setState({saveStatus:mode});
      },mode);
      const bar = page.locator('.save-indicator.expanded');
      await expect(bar).toBeVisible();
      const mobile = await page.locator('.mtabs button[data-view="chat"]').isVisible();
      const nav = page.locator(mobile ? '.mtabs' : '.canvas-tabs');
      const rect = await bar.boundingBox();
      expect(rect!.y + rect!.height).toBeLessThanOrEqual((await nav.boundingBox())!.y + 0.5);
      if (!mobile) {
        const tabs = page.locator('#ctTabs');
        expect.soft(await tabs.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
      }
      await page.screenshot({path:info.outputPath(mode+'-'+width+'.png')});
      if (mobile) {
        await page.locator('.mtabs button[data-view="chat"]').click();
        await page.locator('.mtabs button[data-view="canvas"]').click();
      }
      for (const tab of ['preview','raw','console','diff']) {
        const button = page.locator('.ct-tabs button[data-tab="'+tab+'"]');
        await button.click({timeout:5000});
        await expect(button).toHaveClass(/active/);
      }
      if (mobile) await page.locator('.mtabs button[data-view="chat"]').click();
      else await page.locator('#promptInput').click();
    });
  }
}

test('conflict offers explicit discard, copy or cancel and keeps chat', async ({page}) => {
  await workspace(page);
  await page.evaluate(() => {
    const store = window.__forgeStore;
    store.setState({saveStatus:'conflict'});
    store.getState().setPromptDraft('Môj ďalší krok');
  });
  const load = page.getByRole('button',{name:'Načítať novšiu'});
  await load.click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await expect(dialog.getByText('Uložiť kópiu')).toBeVisible();
  await dialog.getByText('Zrušiť').click();
  await expect(load).toBeVisible();
  await load.click();
  await dialog.getByText('Načítať a zahodiť').click();
  await expect(load).toHaveCount(0);
  await expect(page.locator('#promptInput')).toHaveValue('Môj ďalší krok');
});

test('quota preserves title and chat with a single warning for ten keystrokes', async ({page}) => {
  await workspace(page);
  await page.evaluate(() => {
    const store = window.__forgeStore;
    const source = store.getState().snapshots[0];
    const snapshots = Array.from({length:15}, (_,i) => ({
      ...source, id:i ? 'large-'+i : source.id, html:'a'.repeat(190000),
    }));
    localStorage.setItem('test-fill','x'.repeat(3500000));
    store.setState({snapshots,saveStatus:'error',projectTitle:'Rozpracovaný projekt'});
  });
  await page.locator('#promptInput').pressSequentially('1234567890');
  await expect(page.locator('.toast').filter({hasText:'Záloha obsahuje iba'})).toHaveCount(1);
  await page.reload();
  await page.getByRole('button',{name:'Obnoviť',exact:true}).click();
  await expect(page.locator('#promptInput')).toHaveValue('1234567890');
  await expect(page.locator('#sessionTitle')).toHaveText('Rozpracovaný projekt');
});

test('two tabs load the newer title and keep the older tab’s message', async ({page,context}) => {
  await workspace(page);
  const other = await context.newPage();
  await other.goto(page.url());
  await expect(other.locator('#promptInput')).toBeVisible();
  for (const [tab,title] of [[page,'Novšia verzia'],[other,'Moja verzia']] as const) {
    await tab.evaluate(async title => {
      const store = window.__forgeStore;
      store.getState().setTitle(title);
      await store.getState().persistNow();
    },title);
  }
  await other.locator('#promptInput').fill('Pokračuj tu');
  await other.getByRole('button',{name:'Načítať novšiu'}).click();
  await other.getByRole('button',{name:'Načítať a zahodiť'}).click();
  await expect(other.locator('#sessionTitle')).toHaveText('Novšia verzia');
  await expect(other.locator('#promptInput')).toHaveValue('Pokračuj tu');
});

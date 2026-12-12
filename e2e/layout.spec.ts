import { test, expect, type Page } from '@playwright/test';

/** The playground's first screen on desktops: everything in the window, nothing below it until scrolled. */

async function box(page: Page, selector: string) {
  return (await page.locator(selector).boundingBox())!;
}

for (const size of [{ width: 1280, height: 720 }, { width: 1366, height: 768 }, { width: 1440, height: 900 }, { width: 1920, height: 1080 }]) {
  test(`the playground fits the window, with the inventory filling its column (${size.width}x${size.height})`, async ({ page }) => {
    await page.setViewportSize(size);
    await page.goto('/api');
    await page.locator('#grid button').first().waitFor();

    // the preview, its toolbar and the whole inventory are on screen; the guide is not
    const toolbar = await box(page, '.toolbar');
    expect(toolbar.y + toolbar.height).toBeLessThanOrEqual(size.height);
    const inventory = await box(page, '.inventory');
    expect(inventory.y + inventory.height).toBeLessThanOrEqual(size.height);
    await expect(page.locator('#reference')).not.toBeInViewport();

    // the grid shows whole rows of 40 px slots, and the preview uses the height it has
    const grid = await box(page, '#grid');
    expect(Math.round(grid.height) % 40, `grid height ${grid.height}`).toBe(0); // (Firefox: 320.00003)
    expect(grid.height).toBeGreaterThanOrEqual(240);
    const stage = await box(page, '#stage-frame');
    expect(stage.height).toBeGreaterThan(size.height * 0.55);

    // the panel ends just below its note: whole rows leave no empty band inside it
    await expect(page.locator('#grid-note')).toContainText('Showing');
    await page.waitForTimeout(100);
    const note = await box(page, '#grid-note');
    const panel = await box(page, '.inventory');
    expect(panel.y + panel.height - (note.y + note.height), 'space below the note').toBeLessThanOrEqual(16);
    expect(note.y - (grid.y + grid.height), 'space between the grid and its note').toBeLessThanOrEqual(16);

    // Item / Player are the inventory's tabs, and the picked item's label doesn't repeat the tab
    await expect(page.locator('.creative-tabs [data-view="item"]')).toHaveAttribute('aria-selected', 'true');
    await expect(page.locator('#picker-title')).toHaveText('Selected item');
  });
}

test('form fields are consistent: one height and font, a page style and a Minecraft-panel style', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/api');
  await page.locator('#grid button').first().waitFor();
  type Look = { id: string; height: number; font: string; radius: string; border: string; arrow: string };
  const look = (selector: string) => page.locator(selector).evaluate((el): Look => {
    const s = getComputedStyle(el);
    return { id: el.id, height: Math.round(el.getBoundingClientRect().height), font: s.fontSize, radius: s.borderRadius, border: s.borderTopWidth, arrow: s.appearance };
  });
  await page.locator('#options-toggle').click();
  const page_ = [await look('#display'), await look('#opt-dye')];
  await page.keyboard.press('Escape');
  await page.locator('[data-view="player"]').click();
  const panel = [await look('#search'), await look('#skin'), await look('#model')];
  const all = [...page_, ...panel];
  expect(new Set(all.map((f) => f.height)), JSON.stringify(all)).toEqual(new Set([38]));
  expect(new Set(all.map((f) => f.font)), JSON.stringify(all)).toEqual(new Set([all[0].font]));
  // page fields: rounded; panel fields: square and bevelled, like Minecraft's search box
  for (const f of page_) expect(f.radius, f.id).toBe('8px');
  for (const f of panel) expect([f.radius, f.border], f.id).toEqual(['0px', '2px']);
  // dropdowns draw the same arrow (ours), not each browser's own
  for (const f of [...page_, ...panel].filter((x) => ['display', 'model'].includes(x.id))) expect(f.arrow, f.id).toBe('none');
});

test('the selected creative tab joins the panel: same colour, its outline ending on the panel\'s', async ({ page }) => {
  await page.goto('/api');
  await page.locator('#grid button').first().waitFor();
  for (const view of ['item', 'player']) {
    const tab = page.locator(`.creative-tabs [data-view="${view}"]`);
    await tab.click();
    await tab.hover(); // hovering doesn't recolour it either
    const join = await page.evaluate((v) => {
      const t = document.querySelector(`.creative-tabs [data-view="${v}"]`)!;
      const panel = document.querySelector('.inventory')!;
      return {
        tabBottom: t.getBoundingClientRect().bottom, panelTop: panel.getBoundingClientRect().top,
        tabColour: getComputedStyle(t).backgroundColor, panelColour: getComputedStyle(panel).backgroundColor,
      };
    }, view);
    expect(Math.abs(join.tabBottom - join.panelTop), `${view}: the tab's outline stops at the panel's`).toBeLessThan(0.5);
    expect(join.tabColour, view).toBe(join.panelColour);

    // the other (unselected) tab sits behind the panel: the panel's edge runs across its bottom
    const other = view === 'item' ? 'player' : 'item';
    const onTop = await page.evaluate((o) => {
      const t = document.querySelector(`.creative-tabs [data-view="${o}"]`)!.getBoundingClientRect();
      const panelTop = document.querySelector('.inventory')!.getBoundingClientRect().top;
      const hit = document.elementFromPoint(t.left + t.width / 2, panelTop + 1)!;
      return hit.closest('.inventory') ? 'panel' : hit.closest('.creative-tabs') ? 'tab' : hit.tagName;
    }, other);
    expect(onTop, `${other} tab is behind the panel`).toBe('panel');
  }
});

for (const width of [1440, 1280, 390]) {
  test(`every equipment slot's name fits on one line (${width} px wide)`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/api');
    await page.locator('#grid button').first().waitFor();
    await page.locator('[data-view="player"]').click();
    const lines = await page.locator('#slot-tabs button').evaluateAll((buttons) => buttons.map((b) => {
      const text = [...b.childNodes].find((n) => n.nodeType === Node.TEXT_NODE)!;
      const range = document.createRange();
      range.selectNodeContents(text);
      const tops = new Set([...range.getClientRects()].map((r) => Math.round(r.top)));
      return `${text.textContent}: ${tops.size}`;
    }));
    expect(lines).toEqual(['Helmet: 1', 'Chest: 1', 'Legs: 1', 'Boots: 1', 'Main hand: 1', 'Off hand: 1']);
  });
}

test('a taller window shows more inventory rows', async ({ page }) => {
  const rowsAt = async (height: number) => {
    await page.setViewportSize({ width: 1440, height });
    await page.waitForTimeout(200);
    return (await box(page, '#grid')).height / 40;
  };
  await page.goto('/api');
  await page.locator('#grid button').first().waitFor();
  const short = await rowsAt(800);
  const tall = await rowsAt(1100);
  expect(tall).toBeGreaterThan(short);
});

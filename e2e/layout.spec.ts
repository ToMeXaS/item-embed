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

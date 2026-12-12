import { test, expect, type Page } from '@playwright/test';

/** The "How to use" part under the playground: readable at desktop and phone widths. */
const WIDTHS = [
  { name: 'desktop', width: 1440, height: 900 },
  { name: 'phone', width: 390, height: 844 },
];

/** Inline code that wraps onto a second line (a parameter name split mid-word reads as two names). */
async function brokenCode(page: Page, selector: string): Promise<string[]> {
  const els = page.locator(selector);
  expect(await els.count(), `${selector} finds code to check`).toBeGreaterThan(3);
  return els.evaluateAll((list) => list.filter((el) => el.getClientRects().length > 1).map((el) => el.textContent ?? ''));
}

// the playground fills the first screen: the guide starts below it, one scroll (or the top bar's link) away
for (const size of [{ width: 1366, height: 768 }, { width: 1440, height: 900 }, { width: 1920, height: 1080 }, { width: 2560, height: 1440 }, { width: 390, height: 844 }]) {
  test(`the guide is out of sight on the playground's screen, below it (${size.width}x${size.height})`, async ({ page }) => {
    await page.setViewportSize(size);
    await page.goto('/api');
    await page.locator('#grid button').first().waitFor();
    await expect(page.locator('#reference')).not.toBeInViewport();
    await expect(page.locator('#reference')).toBeVisible(); // still on the page: scrolling reaches it
    await page.locator('.topnav a[href="#how-to-use"]').click();
    await expect(page.locator('#how-to-use')).toBeInViewport();
  });
}

for (const vp of WIDTHS) {
  test.describe(`how to use (${vp.name})`, () => {
    test.use({ viewport: { width: vp.width, height: vp.height } });

    test('starts with the steps, linked from the top bar', async ({ page }) => {
      await page.goto('/api');
      const section = page.locator('#how-to-use');
      await expect(section.locator('h2')).toHaveText('How to use');
      await expect(section.locator('ol.steps > li')).toHaveCount(3);
      // how to handle the preview: rotate, zoom, move
      await expect(section).toContainText('drag to rotate');
      await expect(section).toContainText('scroll to zoom');
      await expect(section).toContainText('Shift');
      await page.locator('.topnav a[href="#how-to-use"]').click();
      await expect(section).toBeInViewport();
    });

    test('the section menu marks the section being read, and leads back to the playground', async ({ page }) => {
      await page.goto('/api');
      await page.locator('#grid button').first().waitFor();
      const menu = page.locator('nav.toc');
      await expect(menu.locator('.toc-title')).toHaveText('On this page');
      const current = menu.locator('a[aria-current="location"]');
      // scrolled to a section: its link (only) is marked
      await page.locator('#packs h2').evaluate((h) => h.scrollIntoView({ block: 'start' }));
      await expect(current).toHaveCount(1);
      await expect(current).toHaveAttribute('href', '#packs');
      // following a link marks it; the last, short section too (the page ends before it reaches the top)
      await menu.locator('a[href="#notes"]').click();
      await expect(current).toHaveAttribute('href', '#notes');
      await menu.locator('a[href="#parameters"]').click();
      await expect(current).toHaveAttribute('href', '#parameters');
      // and back up to the playground (desktop: on a phone it is right above, and the menu stays short)
      if (vp.name === 'desktop') {
        await menu.locator('a.toc-top').click();
        await expect(page.locator('#grid')).toBeInViewport();
        await expect.poll(() => page.evaluate(() => scrollY), { message: 'back at the very top of the page' }).toBe(0);
      } else {
        await expect(menu.locator('a.toc-top')).toBeHidden();
      }
    });

    test('parameter names and defaults never break mid-word', async ({ page }) => {
      await page.goto('/api');
      const tables = '#parameters, #player';
      const cells = tables.split(', ').flatMap((t) => [`${t} td:first-child code`, `${t} td:last-child code`]).join(', ');
      expect(await brokenCode(page, cells)).toEqual([]);
      // a message's own code stays whole too
      expect(await brokenCode(page, '#to-embed td:first-child code, #from-embed td:first-child code')).toEqual([]);
    });

    test('code examples keep their lines: they scroll instead of breaking words', async ({ page }) => {
      await page.goto('/api');
      const wraps = await page.locator('.ref-body pre').evaluateAll((pres) =>
        pres.filter((p) => getComputedStyle(p).wordBreak === 'break-all').length);
      expect(wraps).toBe(0);
    });

    test('the page never scrolls sideways, and every section link is reachable', async ({ page }) => {
      await page.goto('/api');
      await page.locator('#grid button').first().waitFor();
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(vp.width);
      // every link in the section menu is fully inside the viewport's width (not cut off)
      const cut = await page.locator('.toc a').evaluateAll((as, w) =>
        as.filter((a) => { const r = a.getBoundingClientRect(); return r.left < 0 || r.right > (w as number); }).map((a) => a.textContent), vp.width);
      expect(cut).toEqual([]);
    });
  });
}

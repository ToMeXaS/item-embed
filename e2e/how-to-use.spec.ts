import { test, expect, type Page } from '@playwright/test';

/** The page's two views, the playground and the "How to use" guide: readable at desktop and phone widths. */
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

for (const vp of WIDTHS) {
  test.describe(`how to use (${vp.name})`, () => {
    test.use({ viewport: { width: vp.width, height: vp.height } });

    test('the playground and the guide are two views: one shows at a time', async ({ page }) => {
      const playground = page.locator('#playground');
      const guide = page.locator('#reference');
      const tab = (name: string) => page.locator('.topnav a', { hasText: name });
      await page.goto('/api');
      await expect(playground).toBeVisible();
      await expect(guide).toBeHidden();
      await expect(tab('Playground')).toHaveAttribute('aria-current', 'page');

      await tab('How to use').click();
      await expect(guide).toBeVisible();
      await expect(playground).toBeHidden();
      await expect(tab('How to use')).toHaveAttribute('aria-current', 'page');
      await expect(tab('Playground')).not.toHaveAttribute('aria-current', 'page');
      await expect(page).toHaveURL(/\/api#how-to-use$/);

      // the browser's back button returns to the playground, which kept its state (the embed was not reloaded)
      await page.goBack();
      await expect(playground).toBeVisible();
      await expect(guide).toBeHidden();
      await expect(page.locator('#log li', { hasText: '"type":"mcr:ready"' })).toHaveCount(1);

      // a link into the guide opens it at that section
      await page.goto('/api#packs');
      await expect(guide).toBeVisible();
      await expect(playground).toBeHidden();
      await expect(page.locator('#packs h2')).toBeInViewport();
    });

    test('starts with the steps, linked from the top bar', async ({ page }) => {
      await page.goto('/api');
      await page.locator('.topnav a[href="#how-to-use"]').click();
      const section = page.locator('#how-to-use');
      await expect(section).toBeInViewport();
      await expect(section.locator('h2')).toHaveText('How to use');
      await expect(section.locator('ol.steps > li')).toHaveCount(3);
      // how to handle the preview: rotate, zoom, move
      await expect(section).toContainText('drag to rotate');
      await expect(section).toContainText('scroll to zoom');
      await expect(section).toContainText('Shift');
    });

    test('the section menu marks the section being read, and leads back to the playground', async ({ page }) => {
      await page.goto('/api#how-to-use');
      const menu = page.locator('nav.toc');
      await expect(menu.locator('.toc-title')).toHaveText('On this page');
      const current = menu.locator('a[aria-current="location"]');
      await expect(current).toHaveAttribute('href', '#how-to-use');
      // scrolled to a section: its link (only) is marked
      await page.locator('#packs h2').evaluate((h) => h.scrollIntoView({ block: 'start' }));
      await expect(current).toHaveCount(1);
      await expect(current).toHaveAttribute('href', '#packs');
      // following a link marks it; the last, short section too (the page ends before it reaches the top)
      await menu.locator('a[href="#notes"]').click();
      await expect(current).toHaveAttribute('href', '#notes');
      await menu.locator('a[href="#parameters"]').click();
      await expect(current).toHaveAttribute('href', '#parameters');
      // and back to the playground: the menu's own link on desktop, the view tab on a phone (the menu stays short)
      if (vp.name === 'desktop') await menu.locator('a.toc-top').click();
      else await page.locator('.view-tabs a', { hasText: 'Playground' }).click();
      await expect(page.locator('#stage-frame')).toBeInViewport(); // the playground, from its top
      expect(await page.evaluate(() => scrollY)).toBe(0);
      await expect(page.locator('#reference')).toBeHidden();
    });

    test('parameter names and defaults never break mid-word', async ({ page }) => {
      await page.goto('/api#how-to-use');
      const tables = '#parameters, #player';
      const cells = tables.split(', ').flatMap((t) => [`${t} td:first-child code`, `${t} td:last-child code`]).join(', ');
      expect(await brokenCode(page, cells)).toEqual([]);
      // a message's own code stays whole too
      expect(await brokenCode(page, '#to-embed td:first-child code, #from-embed td:first-child code')).toEqual([]);
    });

    test('code examples keep their lines: they scroll instead of breaking words', async ({ page }) => {
      await page.goto('/api#how-to-use');
      const wraps = await page.locator('.ref-body pre').evaluateAll((pres) =>
        pres.filter((p) => getComputedStyle(p).wordBreak === 'break-all').length);
      expect(wraps).toBe(0);
    });

    test('neither view scrolls sideways, and every section link is reachable', async ({ page }) => {
      await page.goto('/api');
      await page.locator('#grid button').first().waitFor();
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(vp.width);
      await page.locator('.topnav a[href="#how-to-use"]').click();
      await expect(page.locator('#reference')).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(vp.width);
      // every link in the section menu is fully inside the viewport's width (not cut off)
      const cut = await page.locator('.toc a:visible').evaluateAll((as, w) =>
        as.filter((a) => { const r = a.getBoundingClientRect(); return r.left < 0 || r.right > (w as number); }).map((a) => a.textContent), vp.width);
      expect(cut).toEqual([]);
    });
  });
}

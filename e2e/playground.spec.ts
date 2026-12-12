import { test, expect, type Page } from '@playwright/test';
import { existsSync, readFileSync } from 'node:fs';

const MC_VERSION = JSON.parse(readFileSync('minecraft-version.json', 'utf8')).minecraft as string;

test.skip(!existsSync(`.cache/vanilla-${MC_VERSION}/assets/minecraft/items`), 'run `pnpm fetch-vanilla` first');

/**
 * Types into the item search and waits until the grid shows the matches. The grid re-renders after a short pause: a
 * click before then can land on whichever slot takes the old position.
 */
async function search(page: Page, text: string): Promise<void> {
  await page.fill('#search', text);
  await expect(page.locator('#grid-note')).toHaveText(/^\d+ shown$/);
}

/** Picks a scene in the preview toolbar's scene picker ('' for none). */
async function chooseScene(page: Page, name: string): Promise<void> {
  await page.locator('#scene-button').click();
  await page.locator(`#scene-list [data-scene="${name}"]`).click();
  await expect(page.locator('#scene-list')).toBeHidden();
}

/** Picks a resource pack in the pack picker. */
async function choosePack(page: Page, id: string): Promise<void> {
  await page.locator('#pack-button').click();
  await page.locator(`#pack-list [data-pack="${id}"]`).click();
  await expect(page.locator('#pack-button')).toHaveAttribute('data-pack', id);
}

test('the pack picker shows the current pack and lists the server’s packs', async ({ page }) => {
  await page.goto('/api');
  const button = page.locator('#pack-button');
  await expect(button).toContainText('Vanilla');
  await expect(page.locator('#pack-status')).toContainText(/\d+ items/);
  await expect(page.locator('#pack-icon')).toHaveAttribute('src', /grass_block/);

  // mouse: the list shows every pack with its icon, the current one marked
  await button.click();
  const list = page.locator('#pack-list');
  await expect(list).toBeVisible();
  await expect(button).toHaveAttribute('aria-expanded', 'true');
  await expect(list.locator('[role="option"]')).toHaveCount(3);
  await expect(list.locator('[data-pack="vanilla"]')).toHaveAttribute('aria-selected', 'true');
  await expect(list.locator('[data-pack="fixtures"] img')).toHaveAttribute('src', /chest/);
  await list.locator('[data-pack="fixtures"]').click();
  await expect(list).toBeHidden();
  await expect(button).toContainText('fixtures');
  await expect(page.locator('#pack-status')).toContainText('from this pack', { timeout: 30_000 });

  // keyboard: open, move, choose; Escape closes and gives focus back to the button
  await button.focus();
  await page.keyboard.press('Enter');
  await expect(list.locator('[data-pack="fixtures"]')).toBeFocused();
  await page.keyboard.press('Home');
  await expect(list.locator('[data-pack="vanilla"]')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(button).toHaveAttribute('data-pack', 'vanilla');
  await expect(button).toBeFocused();
  await page.keyboard.press('Enter');
  await page.keyboard.press('Escape');
  await expect(list).toBeHidden();
  await expect(button).toBeFocused();
  await expect(button).toHaveAttribute('data-pack', 'vanilla');
});

test('picking an item from the inventory grid updates the preview and the embed code', async ({ page }) => {
  await page.goto('/api');
  await expect(page.locator('#log')).toContainText('"type":"mcr:loaded"', { timeout: 30_000 }); // the first item is up
  await choosePack(page, 'fixtures');
  await expect(page.locator('#pack-status')).toContainText('from this pack', { timeout: 30_000 });
  await page.locator('#grid button[data-id="zf:packed_cube"]').click();
  await expect(page.locator('#picked-id')).toHaveText('zf:packed_cube');
  await expect(page.locator('#snippet')).toContainText('pack=fixtures&item=zf%3Apacked_cube');
  await expect(page.locator('#log')).toContainText('"type":"mcr:loaded","item":"zf:packed_cube"', { timeout: 30_000 });
  // changed in place (mcr:set): the embed page, its script and WebGL context were not loaded again
  await expect(page.locator('#log li', { hasText: '"type":"mcr:ready"' })).toHaveCount(1);
});

test('the preview starts loading at once, not after the item list', async ({ page }) => {
  let release!: () => void;
  const held = new Promise<void>((r) => (release = r));
  await page.route('**/api/items*', async (route) => {
    await held; // the item list (and its 240 icons) take as long as the test likes
    await route.continue();
  });
  await page.goto('/api');
  await expect(page.locator('#log')).toContainText('"type":"mcr:loaded","item":"minecraft:diamond_sword"', { timeout: 30_000 });
  release();
  await expect(page.locator('#pack-status')).not.toContainText('Loading');
});

test('a pack chosen while the first item list is still loading is not overwritten by it', async ({ page }) => {
  // vanilla's list (no ?pack=) is answered 4 s late: after the pack chosen meanwhile has shown its own
  await page.route(/\/api\/items$/, async (route) => {
    const response = await route.fetch();
    await new Promise((r) => setTimeout(r, 4000));
    await route.fulfill({ response });
  });
  const stale = page.waitForResponse(/\/api\/items$/);
  await page.goto('/api');
  await choosePack(page, 'fixtures');
  await expect(page.locator('#grid button[data-id="zf:packed_cube"]')).toBeVisible({ timeout: 30_000 });
  await stale;
  await page.waitForTimeout(300);
  await expect(page.locator('#grid button[data-id="zf:packed_cube"]')).toBeVisible();
  await expect(page.locator('#pack-status')).toContainText('from this pack');
});

test('player tab: clicking the equipped item again takes it off; the item tab keeps its item', async ({ page }) => {
  await page.goto('/api');
  await expect(page.locator('#log')).toContainText('"type":"mcr:loaded"', { timeout: 30_000 });
  await page.locator('[data-view="player"]').click(); // the chest slot is selected
  await search(page, 'iron_chestplate');
  const slot = page.locator('#grid button[data-id="minecraft:iron_chestplate"]');
  await slot.click();
  await expect(slot).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('#snippet')).toContainText('chestplate=iron_chestplate');
  await expect(page.locator('#clear-slot')).toBeVisible();

  await slot.click(); // again: off
  await expect(slot).toHaveAttribute('aria-selected', 'false');
  await expect(page.locator('#snippet')).not.toContainText('chestplate=');
  await expect(page.locator('#picked-id')).toHaveText('Empty: pick an item below');
  await expect(page.locator('#clear-slot')).toBeHidden();
  await slot.click(); // and on again
  await expect(page.locator('#snippet')).toContainText('chestplate=iron_chestplate');

  // the item tab always shows an item: a second click keeps it
  await page.locator('[data-view="item"]').click();
  await search(page, 'stick');
  const stick = page.locator('#grid button[data-id="minecraft:stick"]');
  await stick.click();
  await stick.click();
  await expect(stick).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('#snippet')).toContainText('item=stick');
});

test('picking an item only moves the selection: the grid is not rebuilt', async ({ page }) => {
  await page.goto('/api');
  const buttons = page.locator('#grid button[data-id]');
  await buttons.nth(40).waitFor();
  // tag a slot element: a rebuilt grid would have a fresh one without the tag
  await buttons.nth(3).evaluate((b) => ((b as any).kept = true));
  await buttons.nth(40).click();
  await expect(buttons.nth(40)).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('#grid button[aria-selected="true"]')).toHaveCount(1);
  expect(await buttons.nth(3).evaluate((b) => (b as any).kept === true)).toBe(true);
});

test('a link can choose the pack, and choosing one updates the link', async ({ page }) => {
  await page.goto('/api?pack=fixtures');
  await expect(page.locator('#pack-button')).toHaveAttribute('data-pack', 'fixtures');
  await expect(page.locator('#pack-status')).toContainText('from this pack');
  await expect(page.locator('#grid button[data-id="zf:packed_cube"]')).toBeVisible();
  await choosePack(page, 'vanilla');
  await expect(page).toHaveURL(/\/api$/);
  await choosePack(page, 'fixtures');
  await expect(page).toHaveURL(/\/api\?pack=fixtures$/);
});

test('a link to an unknown pack says so and shows vanilla', async ({ page }) => {
  await page.goto('/api?pack=nope');
  await expect(page.locator('#pack-status')).toContainText('no pack "nope"');
  await expect(page.locator('#pack-button')).toHaveAttribute('data-pack', 'vanilla');
});

test('item options are written as components', async ({ page }) => {
  await page.goto('/api');
  await page.locator('#grid button').first().waitFor();
  await page.locator('#options-toggle').click();
  await page.locator('#opt-enchanted').check();
  await expect(page.locator('#snippet')).toContainText('components=%7Benchantment_glint_override%3Atrue%7D');
  await expect(page.locator('#advanced-text')).toHaveValue('{enchantment_glint_override:true}');
});

test('in dark mode the embed stays transparent over the page', async ({ browser }) => {
  const context = await browser.newContext({ colorScheme: 'dark' });
  const page = await context.newPage();
  await page.goto('/api');
  await page.locator('#log li').first().waitFor({ state: 'attached', timeout: 30_000 }); // embed loaded (log is collapsed)
  const png = await page.locator('#stage-frame').screenshot();
  // sample the top-left corner (backdrop only, no item there): must be the dark checkerboard, not a white iframe
  const brightness = await page.evaluate(async (b64) => {
    const img = new Image();
    img.src = `data:image/png;base64,${b64}`;
    await img.decode();
    const c = document.createElement('canvas');
    c.width = img.width;
    c.height = img.height;
    const ctx = c.getContext('2d')!;
    ctx.drawImage(img, 0, 0);
    const d = ctx.getImageData(4, 4, 30, 30).data;
    let sum = 0;
    for (let i = 0; i < d.length; i += 4) sum += (d[i] + d[i + 1] + d[i + 2]) / 3;
    return sum / (d.length / 4);
  }, png.toString('base64'));
  expect(brightness).toBeLessThan(90);
  await context.close();
});

test('armour can be shown in 3D; items without a 3D form hide the toggle', async ({ page }) => {
  await page.goto('/api');
  await page.locator('#grid button').first().waitFor();
  await search(page, 'diamond_chestplate');
  await page.locator('#grid button[data-id="minecraft:diamond_chestplate"]').click();
  await page.locator('#options-toggle').click();
  await expect(page.locator('#form-field')).toBeVisible();
  const loaded = page.locator('#log li', { hasText: '"type":"mcr:loaded","item":"minecraft:diamond_chestplate"' });
  await expect(loaded).toHaveCount(1, { timeout: 30_000 });
  await page.locator('[data-form="3d"]').click();
  await expect(page.locator('#snippet')).toContainText('form=3d');
  await expect(loaded, 'the 3D form is loaded').toHaveCount(2, { timeout: 30_000 });
  await search(page, 'stick');
  await page.locator('#grid button[data-id="minecraft:stick"]').click();
  await expect(page.locator('#form-field')).toBeHidden();
  await expect(page.locator('#snippet')).not.toContainText('form=3d');
});

test('custom_model_data variants are listed and picking one fills in its components', async ({ page }) => {
  await page.goto('/api');
  await choosePack(page, 'fixtures');
  await expect(page.locator('#pack-status')).toContainText('from this pack');
  await page.locator('#grid button[data-id="minecraft:feather#3"]').click();
  await expect(page.locator('#picked-id')).toHaveText('feather #3');
  await expect(page.locator('#snippet')).toContainText('item=feather&components=%7Bcustom_model_data%3A%7Bfloats%3A%5B3.0f%5D%7D%7D');
  await expect(page.locator('#log')).toContainText('"type":"mcr:loaded","item":"minecraft:feather"', { timeout: 30_000 });
  // back to the plain item: its custom_model_data goes away
  await search(page, 'feather');
  await page.locator('#grid button[data-id="minecraft:feather"]').click();
  await expect(page.locator('#snippet')).not.toContainText('custom_model_data');
});

test('item options live in a popover: hidden until opened, closed by Esc, the badge counts what is set', async ({ page }) => {
  await page.goto('/api');
  await page.locator('#grid button').first().waitFor();
  await expect(page.locator('#options-group')).toBeHidden();
  await expect(page.locator('#options-count')).toBeHidden();
  await page.locator('#options-toggle').click();
  await expect(page.locator('#options-group')).toBeVisible();
  await expect(page.locator('#options-toggle')).toHaveAttribute('aria-expanded', 'true');
  await page.locator('#opt-enchanted').check();
  await expect(page.locator('#options-count')).toHaveText('1');
  await page.keyboard.press('Escape');
  await expect(page.locator('#options-group')).toBeHidden();
  await expect(page.locator('#options-toggle')).toBeFocused();
  await expect(page.locator('#snippet')).toContainText('enchantment_glint_override'); // closing keeps the options
});

test('embed code lives in a popover; a long link never makes the page taller', async ({ page }) => {
  await page.goto('/api');
  await page.locator('#grid button').first().waitFor();
  await expect(page.locator('#embed-popover')).toBeHidden();
  const before = await page.evaluate(() => document.documentElement.scrollHeight);
  // a very long components string → a very long embed link
  await page.locator('#options-toggle').click();
  await page.locator('#advanced summary').click();
  await page.fill('#advanced-text', `{custom_name:"${'x'.repeat(600)}"}`);
  await page.keyboard.press('Escape');
  await expect(page.locator('#snippet')).toContainText('xxxxxxxx');
  expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBe(before);
  // opening it shows the code; the options popover closes (one at a time)
  await page.locator('#options-toggle').click();
  await page.locator('#embed-toggle').click();
  await expect(page.locator('#embed-popover')).toBeVisible();
  await expect(page.locator('#options-group')).toBeHidden();
  await expect(page.locator('#snippet')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('#embed-popover')).toBeHidden();
  await expect(page.locator('#embed-toggle')).toBeFocused();
});

test('rotate and copy are icon buttons on the preview itself', async ({ page }) => {
  await page.goto('/api');
  await page.locator('#grid button').first().waitFor();
  for (const id of ['#rotate', '#copy']) {
    await expect(page.locator(`#stage-frame ${id}`)).toBeVisible();
    await expect(page.locator(`${id} svg`)).toHaveCount(1);
  }
  // rotation starts off: the preview holds still, and the embed code says so
  await expect(page.locator('#rotate')).toHaveAttribute('aria-pressed', 'false');
  await expect(page.locator('#rotate')).toHaveAttribute('aria-label', 'Rotate');
  await expect(page.locator('#snippet')).toContainText('auto_rotate=0');
  await expect(page.locator('#frame')).toHaveAttribute('src', /auto_rotate=0/);
  await page.locator('#rotate').click();
  await expect(page.locator('#rotate')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#rotate')).toHaveAttribute('aria-label', 'Stop rotating');
  await expect(page.locator('#snippet')).not.toContainText('auto_rotate');
  await expect(page.locator('#copy')).toHaveAttribute('aria-label', 'Copy embed code');
});

test('an uploaded pack with an item manifest shows real names and embeds the real item id', async ({ page, request }) => {
  const { zipSync, strToU8 } = await import('fflate');
  const json = (v: unknown) => strToU8(JSON.stringify(v));
  const zip = zipSync({
    'pack.mcmeta': json({ pack: { pack_format: 60, description: 'e2e upload' } }),
    'assets/test/items/gem.json': json({ model: { type: 'minecraft:model', model: 'minecraft:item/diamond' } }),
  });
  const manifest = { version: 1, items: [{ id: 'test:shiny', name: 'Shiny Gem', base: 'test:gem', components: '{enchantment_glint_override:true}' }] };
  const auth = { authorization: 'Bearer e2e-upload-token' };
  // pack and manifest in one request: each browser project runs this test against the same server and pack, and a
  // pack uploaded alone (by the other project, between two requests) would replace the pack without its manifest
  const upload = await request.put('/api/packs/uploads', {
    headers: auth,
    multipart: {
      pack: { name: 'pack.zip', mimeType: 'application/zip', buffer: Buffer.from(zip) },
      manifest: { name: 'manifest.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(manifest)) },
    },
  });
  expect(upload.status(), await upload.text()).toBe(200);

  await page.goto('/api');
  await choosePack(page, 'uploads');
  const slot = page.locator('#grid button[data-id="test:shiny"]');
  await expect(slot).toHaveAttribute('title', /Shiny Gem/);
  await search(page, 'shiny gem');
  await slot.click();
  await expect(page.locator('#picked-id')).toContainText('Shiny Gem');
  await expect(page.locator('#snippet')).toContainText('item=test%3Ashiny');
  await expect(page.locator('#snippet')).not.toContainText('components=');
  await expect(page.locator('#log')).toContainText('"item":"test:shiny"', { timeout: 30_000 });
});

test('boats and doors have a 3D form in the playground', async ({ page }) => {
  for (const item of ['oak_boat', 'oak_door']) {
    await page.goto('/api');
    await page.locator('#grid button').first().waitFor();
    await search(page, item);
    const slot = page.locator(`#grid button[data-id="minecraft:${item}"]`);
    await slot.waitFor();
    await slot.click();
    await page.locator('#options-toggle').click();
    const toggle = page.locator('[data-form="3d"]');
    await expect(toggle).toBeVisible();
    const loaded = `"type":"mcr:loaded","item":"minecraft:${item}"`;
    const loadsBefore = (((await page.locator('#log').textContent()) ?? '').split(loaded).length - 1);
    await toggle.click();
    await expect(page.locator('#snippet')).toContainText('form=3d');
    await expect.poll(async () => ((await page.locator('#log').textContent()) ?? '').split(loaded).length - 1, { timeout: 30_000 }).toBeGreaterThan(loadsBefore);
    await expect(page.locator('#log')).not.toContainText('NO_3D_FORM');
  }
});

/**
 * Pixel counts in the embed's WebGL canvas. `opaque` = alpha > 200 (something is drawn); `grey` = near-neutral
 * mid-brightness pixels, i.e. lit stone (the playground's backdrops are CSS, not in the canvas). Throws when the
 * embed or its canvas is missing, so a missing frame can never look like a zero baseline.
 */
async function embedPixels(page: Page): Promise<{ grey: number; opaque: number }> {
  const frame = page.frames().find((f) => f.url().includes('/embed/'));
  if (!frame) throw new Error('embed frame not found');
  return frame.evaluate(() => {
    const src = document.getElementById('view') as HTMLCanvasElement | null;
    if (!src) throw new Error('#view canvas not found');
    const c = document.createElement('canvas');
    c.width = src.width;
    c.height = src.height;
    const ctx = c.getContext('2d')!;
    ctx.drawImage(src, 0, 0);
    const d = ctx.getImageData(0, 0, c.width, c.height).data;
    let grey = 0;
    let opaque = 0;
    for (let i = 0; i < d.length; i += 4) {
      const [r, g, b, a] = [d[i], d[i + 1], d[i + 2], d[i + 3]];
      if (a <= 200) continue; // alpha > 200: a drawn pixel, not the transparent clear colour
      opaque++;
      // Lit vanilla stone (~#7d7d7d, scaled by the game's 0.5-1.0 face shade) lands in r 60-180 with near-equal
      // channels (diff < 14). The poll margins (+1000 / +500) are well above the item's own grey pixels and well
      // below the 9x9 floor's.
      if (Math.abs(r - g) < 14 && Math.abs(g - b) < 14 && r > 60 && r < 180) grey++;
    }
    return { grey, opaque };
  });
}

/** Pixels of the diamond sword's teal in the embed's canvas (the scene here is grey stone, the page backdrop CSS). */
async function tealPixels(page: Page): Promise<number> {
  const frame = page.frames().find((f) => f.url().includes('/embed/'));
  if (!frame) throw new Error('embed frame not found');
  return frame.evaluate(() => {
    const src = document.getElementById('view') as HTMLCanvasElement;
    const c = document.createElement('canvas');
    c.width = src.width;
    c.height = src.height;
    const ctx = c.getContext('2d')!;
    ctx.drawImage(src, 0, 0);
    const d = ctx.getImageData(0, 0, c.width, c.height).data;
    let teal = 0;
    for (let i = 0; i < d.length; i += 4) if (d[i + 3] > 200 && d[i + 1] > d[i] + 40 && d[i + 2] > d[i] + 40) teal++;
    return teal;
  });
}

test('a wall of the scene between the camera and the item hides the item; one behind it does not', async ({ page, request }) => {
  const { schemV3 } = await import('../packages/core/test/scene/nbt-writer');
  // 5 wide, 5 high, 3 deep; the origin (where the item is) is the middle cell. A 5x5 stone wall fills one z layer:
  // z = 2 is a block in front of the item (towards the camera, which looks down -z), z = 0 a block behind it.
  const wall = (z: number) => schemV3({
    size: [5, 5, 3], palette: ['minecraft:air', 'minecraft:stone'], offset: [-2, -2, -1],
    data: Array.from({ length: 5 * 5 * 3 }, (_, i) => (Math.floor(i / 5) % 3 === z ? 1 : 0)), // i = x + z*5 + y*15
  });
  for (const [name, z] of [['wall-front', 2], ['wall-behind', 0]] as const) {
    const res = await request.put(`/api/packs/uploads/scenes/${name}`, {
      data: Buffer.from(wall(z)),
      headers: { authorization: 'Bearer e2e-upload-token', 'content-type': 'application/octet-stream' },
    });
    expect(res.status()).toBe(200);
  }

  await page.goto('/api?pack=uploads');
  await search(page, 'diamond_sword');
  await page.locator('#grid button[data-id="minecraft:diamond_sword"]').click();
  await expect(page.locator('#scene-pick')).toBeVisible();
  await expect.poll(() => tealPixels(page), { timeout: 30_000 }).toBeGreaterThan(500); // the sword, on its own

  await chooseScene(page, 'wall-behind');
  await page.waitForTimeout(1500);
  expect(await tealPixels(page), 'a wall behind the item leaves it in view').toBeGreaterThan(500);

  await chooseScene(page, 'wall-front');
  await expect.poll(() => tealPixels(page), { timeout: 30_000, message: 'a wall in front hides the item' }).toBe(0);
});

test('an uploaded schematic is drawn behind the item when picked as the scene', async ({ page, request }) => {
  const { schemV3 } = await import('../packages/core/test/scene/nbt-writer');
  // a 9x9 stone floor directly under the item: the origin is the middle cell of the empty top layer
  const data = Array.from({ length: 9 * 2 * 9 }, (_, i) => (i < 81 ? 1 : 0));
  const schem = schemV3({ size: [9, 2, 9], palette: ['minecraft:air', 'minecraft:stone'], data, offset: [-4, -1, -4] });
  const res = await request.put('/api/packs/uploads/scenes/floor', {
    data: Buffer.from(schem),
    headers: { authorization: 'Bearer e2e-upload-token', 'content-type': 'application/octet-stream' },
  });
  expect(res.status()).toBe(200);
  expect(await res.json()).toMatchObject({ name: 'floor', size: [9, 2, 9], blocks: 81, warnings: [] });

  await page.goto('/api?pack=uploads');
  await expect(page.locator('#scene-pick')).toBeVisible();
  await expect(page.locator('#log')).toContainText('mcr:loaded', { timeout: 30_000 });
  // the baseline must be a rendered frame (mcr:loaded is posted just before the first draw)
  await expect.poll(async () => (await embedPixels(page)).opaque, { timeout: 30_000 }).toBeGreaterThan(0);
  const before = await embedPixels(page);

  // the picker: "None" until a scene is chosen; the list has None and each scene with its size
  await expect(page.locator('#scene-button')).toContainText('None');
  await page.locator('#scene-button').click();
  await expect(page.locator('#scene-list [data-scene=""]')).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('#scene-list [data-scene="floor"]')).toContainText('9×2×9, 81 blocks');
  await page.keyboard.press('Escape');
  await expect(page.locator('#scene-list')).toBeHidden();
  await chooseScene(page, 'floor');
  await expect(page.locator('#scene-button')).toContainText('floor');
  await expect.poll(async () => (await embedPixels(page)).grey, { timeout: 30_000 }).toBeGreaterThan(before.grey + 1000);

  // negative control: removing the scene takes the grey back down
  await chooseScene(page, '');
  await expect.poll(async () => (await embedPixels(page)).grey, { timeout: 30_000 }).toBeLessThan(before.grey + 500);
  await expect(page.locator('#log')).not.toContainText('"code":"SCENE"');
});

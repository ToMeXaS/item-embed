import { test, expect } from '@playwright/test';
import { existsSync, readFileSync } from 'node:fs';

const MC_VERSION = JSON.parse(readFileSync('minecraft-version.json', 'utf8')).minecraft as string;

test.skip(!existsSync(`.cache/vanilla-${MC_VERSION}/assets/minecraft/items`), 'run `pnpm fetch-vanilla` first');

test('embed loads diamond_sword and answers mcr:screenshot with a non-blank image', async ({ page, baseURL }) => {
  await page.setContent(`
    <script>window.msgs = []; addEventListener('message', (e) => msgs.push(e.data));</script>
    <iframe id="f" width="300" height="300" src="${baseURL}/embed/?item=diamond_sword&auto_rotate=0"></iframe>
  `);
  await page.waitForFunction(() => (window as any).msgs.some((m: any) => m.type === 'mcr:loaded'), null, { timeout: 30_000 });
  const loaded = await page.evaluate(() => (window as any).msgs.find((m: any) => m.type === 'mcr:loaded'));
  expect(loaded.item).toBe('minecraft:diamond_sword');
  expect(loaded.resolvedModels).toEqual(['minecraft:item/diamond_sword']);

  await page.evaluate(() => (document.getElementById('f') as HTMLIFrameElement).contentWindow!.postMessage({ type: 'mcr:screenshot', id: 'a', size: 128 }, '*'));
  await page.waitForFunction(() => (window as any).msgs.some((m: any) => m.type === 'mcr:screenshot'));

  const stats = await page.evaluate(async () => {
    const { dataUrl } = (window as any).msgs.find((m: any) => m.type === 'mcr:screenshot');
    const img = new Image();
    img.src = dataUrl;
    await img.decode();
    const canvas = document.createElement('canvas');
    canvas.width = img.width;
    canvas.height = img.height;
    const ctx = canvas.getContext('2d')!;
    ctx.drawImage(img, 0, 0);
    const data = ctx.getImageData(0, 0, img.width, img.height).data;
    let opaque = 0, cyan = 0, magenta = 0;
    for (let i = 0; i < data.length; i += 4) {
      const [r, g, b, a] = [data[i], data[i + 1], data[i + 2], data[i + 3]];
      if (a === 0) continue;
      opaque++;
      if (b > r + 40 && g > r + 40) cyan++;
      if (r > 200 && b > 200 && g < 60) magenta++;
    }
    return { opaque, cyan, magenta };
  });
  expect(stats.opaque).toBeGreaterThan(300);
  expect(stats.cyan).toBeGreaterThan(100); // diamond colours, not a magenta missing-texture
  expect(stats.magenta).toBeLessThan(10);
});

test('embed reports UNKNOWN_ITEM', async ({ page, baseURL }) => {
  await page.setContent(`
    <script>window.msgs = []; addEventListener('message', (e) => msgs.push(e.data));</script>
    <iframe src="${baseURL}/embed/?item=not_an_item"></iframe>
  `);
  await page.waitForFunction(() => (window as any).msgs.some((m: any) => m.type === 'mcr:error'));
  const err = await page.evaluate(() => (window as any).msgs.find((m: any) => m.type === 'mcr:error'));
  expect(err.code).toBe('UNKNOWN_ITEM');
});

async function playerShot(page: import('@playwright/test').Page, baseURL: string | undefined, query: string) {
  await page.setContent(`
    <script>window.msgs = []; addEventListener('message', (e) => msgs.push(e.data));</script>
    <iframe id="f" width="320" height="320" src="${baseURL}/embed/?view=player&auto_rotate=0&${query}"></iframe>
  `);
  await page.waitForFunction(() => (window as any).msgs.some((m: any) => m.type === 'mcr:loaded' || m.type === 'mcr:error'), null, { timeout: 30_000 });
  const loaded = await page.evaluate(() => (window as any).msgs.find((m: any) => m.type === 'mcr:loaded' || m.type === 'mcr:error'));
  await page.evaluate(() => (document.getElementById('f') as HTMLIFrameElement).contentWindow!.postMessage({ type: 'mcr:screenshot', id: 'p', size: 256 }, '*'));
  await page.waitForFunction(() => (window as any).msgs.some((m: any) => m.type === 'mcr:screenshot'));
  const stats = await page.evaluate(async () => {
    const { dataUrl } = (window as any).msgs.find((m: any) => m.type === 'mcr:screenshot');
    const img = new Image();
    img.src = dataUrl;
    await img.decode();
    const c = document.createElement('canvas');
    c.width = img.width;
    c.height = img.height;
    const ctx = c.getContext('2d')!;
    ctx.drawImage(img, 0, 0);
    const d = ctx.getImageData(0, 0, img.width, img.height).data;
    let opaque = 0, cyan = 0, magenta = 0;
    for (let i = 0; i < d.length; i += 4) {
      if (d[i + 3] === 0) continue;
      opaque++;
      if (d[i + 2] > d[i] + 40 && d[i + 1] > d[i] + 40) cyan++;
      if (d[i] > 200 && d[i + 2] > 200 && d[i + 1] < 60) magenta++;
    }
    return { opaque, cyan, magenta, dataUrl };
  });
  return { loaded, ...stats };
}

test('player view renders default skin in diamond armour holding a sword', async ({ page, baseURL }) => {
  const r = await playerShot(page, baseURL, 'helmet=diamond_helmet&chestplate=diamond_chestplate&leggings=diamond_leggings&boots=diamond_boots&mainhand=diamond_sword');
  expect(r.loaded.type).toBe('mcr:loaded');
  expect(r.loaded.warnings).toEqual([]);
  expect(r.opaque).toBeGreaterThan(3000);
  expect(r.cyan).toBeGreaterThan(500);
  expect(r.magenta).toBeLessThan(10);
});

test('wheel zoom goes toward the pointer over the model, toward the centre elsewhere', async ({ page, baseURL }) => {
  await page.setViewportSize({ width: 600, height: 600 });
  /** Centre of the drawn model's pixels, relative to the canvas centre, after zooming in with the pointer at (x, y). */
  const zoomedCentroid = async (x: number, y: number) => {
    await page.goto(`${baseURL}/embed/?item=hopper_minecart&form=3d&auto_rotate=0`);
    await page.waitForTimeout(2000); // mesh loaded and drawn
    await page.mouse.move(x, y);
    for (let i = 0; i < 6; i++) {
      await page.mouse.wheel(0, -120);
      await page.waitForTimeout(50);
    }
    await page.waitForTimeout(1000); // damping settles
    return page.evaluate(async () => {
      const canvas = document.querySelector('canvas')!;
      const img = new Image();
      img.src = canvas.toDataURL('image/png');
      await img.decode();
      const c = document.createElement('canvas');
      c.width = img.width;
      c.height = img.height;
      const ctx = c.getContext('2d')!;
      ctx.drawImage(img, 0, 0);
      const d = ctx.getImageData(0, 0, c.width, c.height).data;
      let n = 0, sx = 0, sy = 0;
      for (let i = 0; i < d.length; i += 4) if (d[i + 3] > 0) { const p = i / 4; sx += p % c.width; sy += Math.floor(p / c.width); n++; }
      return { dx: sx / n / c.width - 0.5, dy: sy / n / c.height - 0.5 };
    });
  };
  const onModel = await zoomedCentroid(230, 380); // lower-left part of the cart
  const offModel = await zoomedCentroid(40, 40); // empty background
  // over the model, the point under the pointer stays put: the model grows away from it (up and right)
  expect(onModel.dx).toBeGreaterThan(offModel.dx + 0.03);
  expect(onModel.dy).toBeLessThan(offModel.dy - 0.03);
  // elsewhere, it zooms into the centre
  expect(Math.abs(offModel.dx)).toBeLessThan(0.05);
});

test('shift + drag moves the item up, down, left and right', async ({ page, baseURL }) => {
  await page.setViewportSize({ width: 600, height: 600 });
  await page.goto(`${baseURL}/embed/?item=hopper_minecart&form=3d&auto_rotate=0`);
  await page.waitForTimeout(2000); // mesh loaded and drawn
  /** Centre of the drawn model's pixels, relative to the canvas centre (fractions of its size). */
  const centroid = () => page.evaluate(async () => {
    const img = new Image();
    img.src = document.querySelector('canvas')!.toDataURL('image/png');
    await img.decode();
    const c = document.createElement('canvas');
    c.width = img.width;
    c.height = img.height;
    const ctx = c.getContext('2d')!;
    ctx.drawImage(img, 0, 0);
    const d = ctx.getImageData(0, 0, c.width, c.height).data;
    let n = 0, sx = 0, sy = 0;
    for (let i = 0; i < d.length; i += 4) if (d[i + 3] > 0) { const p = i / 4; sx += p % c.width; sy += Math.floor(p / c.width); n++; }
    return { dx: sx / n / c.width - 0.5, dy: sy / n / c.height - 0.5 };
  });
  const shiftDrag = async (fromX: number, fromY: number, toX: number, toY: number) => {
    await page.keyboard.down('Shift');
    await page.mouse.move(fromX, fromY);
    await page.mouse.down();
    await page.mouse.move(toX, toY, { steps: 10 });
    await page.mouse.up();
    await page.keyboard.up('Shift');
    await page.waitForTimeout(1000); // damping settles
  };
  const start = await centroid();
  await shiftDrag(300, 300, 400, 230); // right and up
  const moved = await centroid();
  expect(moved.dx).toBeGreaterThan(start.dx + 0.08);
  expect(moved.dy).toBeLessThan(start.dy - 0.05);
  await shiftDrag(300, 300, 200, 370); // back left and down
  const back = await centroid();
  expect(Math.abs(back.dx - start.dx)).toBeLessThan(0.03);
  expect(Math.abs(back.dy - start.dy)).toBeLessThan(0.03);
});

test('a moved item still rotates about its own centre', async ({ page, baseURL }) => {
  await page.setViewportSize({ width: 600, height: 600 });
  await page.goto(`${baseURL}/embed/?item=hopper_minecart&form=3d&auto_rotate=0`);
  await page.waitForTimeout(2000); // mesh loaded and drawn
  const centroid = () => page.evaluate(async () => {
    const img = new Image();
    img.src = document.querySelector('canvas')!.toDataURL('image/png');
    await img.decode();
    const c = document.createElement('canvas');
    c.width = img.width;
    c.height = img.height;
    const ctx = c.getContext('2d')!;
    ctx.drawImage(img, 0, 0);
    const d = ctx.getImageData(0, 0, c.width, c.height).data;
    let n = 0, sx = 0, sy = 0;
    for (let i = 0; i < d.length; i += 4) if (d[i + 3] > 0) { const p = i / 4; sx += p % c.width; sy += Math.floor(p / c.width); n++; }
    return { dx: sx / n / c.width - 0.5, dy: sy / n / c.height - 0.5 };
  });
  const drag = async (shift: boolean, fromX: number, fromY: number, toX: number, toY: number) => {
    if (shift) await page.keyboard.down('Shift');
    await page.mouse.move(fromX, fromY);
    await page.mouse.down();
    await page.mouse.move(toX, toY, { steps: 12 });
    await page.mouse.up();
    if (shift) await page.keyboard.up('Shift');
    await page.waitForTimeout(1200); // damping settles
  };
  await drag(true, 300, 300, 450, 300); // move it right
  const moved = await centroid();
  expect(moved.dx).toBeGreaterThan(0.15);
  await drag(false, 300, 450, 500, 450); // rotate it a quarter turn or so
  const turned = await centroid();
  // it turned where it stands: still on the right, not swung around the middle of the view
  expect(Math.abs(turned.dx - moved.dx)).toBeLessThan(0.05);
  expect(Math.abs(turned.dy - moved.dy)).toBeLessThan(0.05);
});

test('zooming deep into the edge of a model keeps that spot under the pointer (no jump)', async ({ page, baseURL }) => {
  await page.setViewportSize({ width: 600, height: 600 });
  await page.goto(`${baseURL}/embed/?item=hopper_minecart&form=3d&auto_rotate=0`);
  await page.waitForTimeout(2000); // mesh loaded and drawn
  /** The colour under (x, y) in CSS pixels. Textures are drawn pixel-exact, so a spot that stays under the pointer
   *  keeps its colour however far it is magnified; a slide shows a different texel. */
  const colourAt = (x: number, y: number) => page.evaluate(([px, py]) => {
    const c = document.querySelector('canvas')!;
    const g = document.createElement('canvas');
    g.width = c.width;
    g.height = c.height;
    const ctx = g.getContext('2d')!;
    ctx.drawImage(c, 0, 0);
    const k = c.width / c.clientWidth;
    return Array.from(ctx.getImageData(Math.round(px * k), Math.round(py * k), 1, 1).data).join(',');
  }, [x, y]);
  // a spot on the cart's left side, well inside it
  const X = 175, Y = 370;
  await page.mouse.move(X, Y);
  const zoom = async (steps: number) => {
    for (let i = 0; i < steps; i++) {
      await page.mouse.wheel(0, -120);
      await page.waitForTimeout(40);
    }
    await page.waitForTimeout(200);
  };
  await zoom(4); // the spot is now a few screen pixels wide: away from texel borders
  const spot = await colourAt(X, Y);
  expect(spot.split(',')[3]).not.toBe('0'); // on the model
  for (let round = 1; round <= 5; round++) {
    await zoom(5);
    expect(await colourAt(X, Y), `after ${4 + round * 5} steps the same spot is under the pointer`).toBe(spot);
  }
});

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

test('player view wears a URL-backed Nexo armour set when the nexo pack is registered', async ({ page, baseURL, request }) => {
  const { packs } = await (await request.get(`${baseURL}/api/packs`)).json();
  test.skip(!packs.includes('nexo'), 'nexo pack not registered/reachable');
  const r = await playerShot(page, baseURL, 'pack=nexo&helmet=nexo:forest_helmet&chestplate=nexo:forest_chestplate&leggings=nexo:forest_leggings&boots=nexo:forest_boots&mainhand=nexo:forest_sword');
  expect(r.loaded.warnings).toEqual([]);
  expect(r.opaque).toBeGreaterThan(3000);
  expect(r.magenta).toBeLessThan(10);
});

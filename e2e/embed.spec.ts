import { test, expect } from '@playwright/test';
import { existsSync } from 'node:fs';

test.skip(!existsSync('.cache/vanilla-1.21.11/assets/minecraft/items'), 'run `pnpm fetch-vanilla` first');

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

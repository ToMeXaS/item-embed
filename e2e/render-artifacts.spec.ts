import { test, expect, type Page } from '@playwright/test';
import { existsSync, readFileSync } from 'node:fs';

const MC_VERSION = JSON.parse(readFileSync('minecraft-version.json', 'utf8')).minecraft as string;

test.skip(!existsSync(`.cache/vanilla-${MC_VERSION}/assets/minecraft/items`), 'run `pnpm fetch-vanilla` first');

interface FrameStats { red: number; blue: number; magenta: number; green: number }

/** Renders an auto-rotating fixture item and returns colour counts for `n` frames at different angles. */
async function rotatingFrames(page: Page, baseURL: string | undefined, item: string, n: number): Promise<FrameStats[]> {
  await page.setContent(`
    <script>window.msgs = []; addEventListener('message', (e) => msgs.push(e.data));</script>
    <iframe id="f" width="320" height="320" src="${baseURL}/embed/?pack=fixtures&item=${item}&display=none&auto_rotate=4&bg=ffffff"></iframe>
  `);
  await page.waitForFunction(() => (window as any).msgs.some((m: any) => m.type === 'mcr:loaded'), null, { timeout: 30_000 });
  const frames: FrameStats[] = [];
  for (let i = 0; i < n; i++) {
    await page.waitForTimeout(180);
    await page.evaluate((id) => (document.getElementById('f') as HTMLIFrameElement).contentWindow!.postMessage({ type: 'mcr:screenshot', id, size: 320 }, '*'), `s${i}`);
    const stats = await page.evaluate(async (id) => {
      const w = window as any;
      await new Promise<void>((resolve) => {
        const check = () => (w.msgs.some((m: any) => m.type === 'mcr:screenshot' && m.id === id) ? resolve() : setTimeout(check, 20));
        check();
      });
      const { dataUrl } = w.msgs.find((m: any) => m.type === 'mcr:screenshot' && m.id === id);
      const img = new Image();
      img.src = dataUrl;
      await img.decode();
      const c = document.createElement('canvas');
      c.width = img.width;
      c.height = img.height;
      const ctx = c.getContext('2d')!;
      ctx.drawImage(img, 0, 0);
      const d = ctx.getImageData(0, 0, img.width, img.height).data;
      const s = { red: 0, blue: 0, magenta: 0, green: 0 };
      for (let p = 0; p < d.length; p += 4) {
        const [r, g, b] = [d[p], d[p + 1], d[p + 2]];
        if (r > g + 50 && b > g + 50 && Math.abs(r - b) < 60) s.magenta++; // magenta, also when blended with the background
        else if (r > b + 60 && r > g + 60) s.red++;
        else if (b > r + 60 && b > g + 30) s.blue++;
        else if (g > r + 40 && g > b + 40) s.green++;
      }
      return s;
    }, `s${i}`);
    frames.push(stats);
  }
  return frames;
}

test('coplanar overlapping faces: the later element always wins (no z-fighting)', async ({ page, baseURL }) => {
  // Two elements whose south/north faces lie in the same planes; the blue one is defined later and covers
  // 10×10 of the red 16×16 face, so blue must be ~39% of the plate from every angle (Minecraft draws it on top).
  const frames = await rotatingFrames(page, baseURL, 'zf:plate', 12);
  const visible = frames.filter((f) => f.red + f.blue > 3000);
  expect(visible.length).toBeGreaterThan(4);
  for (const f of visible) {
    const share = f.blue / (f.red + f.blue);
    expect(share, JSON.stringify(f)).toBeGreaterThan(0.3);
    expect(share, JSON.stringify(f)).toBeLessThan(0.5);
  }
});

test('packed textures do not bleed neighbouring texels at face edges', async ({ page, baseURL }) => {
  // Every face samples the green 8×8 region of a texture whose surrounding texels are magenta.
  const frames = await rotatingFrames(page, baseURL, 'zf:packed_cube', 8);
  for (const f of frames) {
    expect(f.green).toBeGreaterThan(3000);
    expect(f.magenta, JSON.stringify(f)).toBe(0);
  }
});

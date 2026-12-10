import { describe, it, expect } from 'vitest';
import { packAtlas } from '../../src/scene/atlas';
import { decodePng, type RGBAImage } from '../../src/textures';

const solid = (w: number, h: number, v: number): RGBAImage => ({ width: w, height: h, data: new Uint8Array(w * h * 4).fill(v) });

describe('packAtlas', () => {
  it('packs 300 block textures into a roughly square atlas, well inside WebGL limits', () => {
    const images = new Map(Array.from({ length: 300 }, (_, i) => [`t${i}`, solid(16, 16, 255)] as const));
    const atlas = packAtlas(images);
    expect(atlas.width).toBeLessThanOrEqual(512);
    expect(atlas.height).toBeLessThanOrEqual(512);
    expect(atlas.rects.size).toBe(300);
  });

  it('places every image inside the atlas without overlaps, pixels copied', () => {
    const images = new Map<string, RGBAImage>([['big', solid(32, 32, 10)], ['a', solid(16, 16, 20)], ['b', solid(16, 8, 30)]]);
    const atlas = packAtlas(images);
    const png = decodePng(atlas.png);
    const px = (r: { u0: number; v0: number }) => png.data[(Math.round(r.v0 * atlas.height) * atlas.width + Math.round(r.u0 * atlas.width)) * 4];
    const rects = [...atlas.rects.values()];
    for (const r of rects) {
      expect(r.u0).toBeGreaterThanOrEqual(0);
      expect(r.u1).toBeLessThanOrEqual(1);
      expect(r.v1).toBeLessThanOrEqual(1);
    }
    for (let i = 0; i < rects.length; i++) for (let j = i + 1; j < rects.length; j++) {
      const [p, q] = [rects[i], rects[j]];
      const overlap = p.u0 < q.u1 && q.u0 < p.u1 && p.v0 < q.v1 && q.v0 < p.v1;
      expect(overlap).toBe(false);
    }
    expect(px(atlas.rects.get('big')!)).toBe(10);
    expect(px(atlas.rects.get('a')!)).toBe(20);
    expect(px(atlas.rects.get('b')!)).toBe(30);
  });
});

import { describe, it, expect } from 'vitest';
import { rasterize, itemBrightness } from '../src/raster';
import type { MeshQuad, Transform } from '../src/types';

/** A 2×1 atlas: left texel opaque white, right texel transparent. */
const atlas = { width: 2, height: 1, data: new Uint8Array([255, 255, 255, 255, 0, 0, 0, 0]) };
const WHITE_UV = [0.1, 0.1, 0.4, 0.1, 0.4, 0.9, 0.1, 0.9];
const CLEAR_UV = [0.6, 0.1, 0.9, 0.1, 0.9, 0.9, 0.6, 0.9];

/** Front-facing (+Z) quad covering model pixels x1..x2, y1..y2 at depth z (corners TL, TR, BR, BL). */
const front = (x1: number, y1: number, x2: number, y2: number, z: number, uvs = WHITE_UV, tint = 0xffffff): MeshQuad => ({
  positions: [x1, y2, z, x2, y2, z, x2, y1, z, x1, y1, z],
  uvs,
  normal: [0, 0, 1],
  tint,
  shade: false,
});
const px = (img: { width: number; data: Uint8Array }, x: number, y: number) => [...img.data.subarray((y * img.width + x) * 4, (y * img.width + x) * 4 + 4)];
const NONE: Transform = { rotation: [0, 0, 0], translation: [0, 0, 0], scale: [1, 1, 1] };

describe('rasterize (orthographic inventory icon)', () => {
  it('maps the 16×16 model square onto the whole icon, y up', () => {
    const img = rasterize({ quads: [front(0, 8, 16, 16, 8)], atlas, display: NONE, guiLight: 'front' }, 16);
    expect(px(img, 8, 2)).toEqual([255, 255, 255, 255]); // top half covered
    expect(px(img, 8, 13)[3]).toBe(0); // bottom half empty
  });

  it('keeps the nearest surface (depth buffer), whatever the draw order', () => {
    const red = front(0, 0, 16, 16, 12, WHITE_UV, 0xff0000);
    const blue = front(0, 0, 16, 16, 4, WHITE_UV, 0x0000ff);
    for (const quads of [[red, blue], [blue, red]]) {
      expect(px(rasterize({ quads, atlas, display: NONE, guiLight: 'front' }, 8), 4, 4)).toEqual([255, 0, 0, 255]);
    }
  });

  it('discards transparent texels (alpha test) so surfaces behind show through', () => {
    const glass = front(0, 0, 16, 16, 12, CLEAR_UV);
    const back = front(0, 0, 16, 16, 4, WHITE_UV, 0x00ff00);
    expect(px(rasterize({ quads: [glass, back], atlas, display: NONE, guiLight: 'front' }, 8), 4, 4)).toEqual([0, 255, 0, 255]);
  });

  it('culls faces that point away from the camera, like Minecraft and the viewer', () => {
    // same square, corners in the opposite order = facing −Z (its back is towards the camera)
    const back: MeshQuad = { ...front(0, 0, 16, 16, 8), positions: [16, 16, 8, 0, 16, 8, 0, 0, 8, 16, 0, 8], normal: [0, 0, -1] };
    expect(px(rasterize({ quads: [back], atlas, display: NONE, guiLight: 'front' }, 8), 4, 4)[3]).toBe(0);
  });

  it('applies the display transform (scale about the centre)', () => {
    const half: Transform = { rotation: [0, 0, 0], translation: [0, 0, 0], scale: [0.5, 0.5, 0.5] };
    const img = rasterize({ quads: [front(0, 0, 16, 16, 8)], atlas, display: half, guiLight: 'front' }, 16);
    expect(px(img, 8, 8)[3]).toBe(255);
    expect(px(img, 1, 1)[3]).toBe(0);
  });

  it('shades by face orientation with the inventory lights (top brighter than the sides)', () => {
    expect(itemBrightness([0, 1, 0], 'side')).toBeCloseTo(1, 5);
    expect(itemBrightness([0, -1, 0], 'side')).toBeCloseTo(0.4, 5);
    expect(itemBrightness([1, 0, 0], 'side')).toBeLessThan(itemBrightness([0, 1, 0], 'side'));
    expect(itemBrightness([0, 0, 1], 'front')).toBeGreaterThan(0.95);
  });
});

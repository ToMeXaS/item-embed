import { describe, it, expect } from 'vitest';
import { decodePng, loadTexture, missingImage, MISSING_TEXTURE } from '../src/textures';
import { buildAtlas } from '../src/atlas';
import { fixturePack, makePng } from './helpers';

const T = 'assets/minecraft/textures/';
const px = (img: { width: number; data: Uint8Array }, x: number, y: number) => [...img.data.subarray((y * img.width + x) * 4, (y * img.width + x) * 4 + 4)];

describe('textures', () => {
  it('builds the magenta/black missing texture', () => {
    const img = missingImage();
    expect([img.width, img.height]).toEqual([16, 16]);
    expect(px(img, 0, 0)).toEqual([0, 0, 0, 255]);
    expect(px(img, 8, 0)).toEqual([248, 0, 248, 255]);
    expect(px(img, 0, 8)).toEqual([248, 0, 248, 255]);
    expect(px(img, 8, 8)).toEqual([0, 0, 0, 255]);
  });

  it('loads a texture and flags missing ones', () => {
    const pack = fixturePack({ [`${T}item/a.png`]: makePng(2, 2, () => [10, 20, 30, 255]) });
    const a = loadTexture(pack, 'item/a');
    expect(a.missing).toBe(false);
    expect(px(a.image, 1, 1)).toEqual([10, 20, 30, 255]);
    const b = loadTexture(pack, 'item/b');
    expect(b.missing).toBe(true);
    expect(b.image.width).toBe(16);
    expect(loadTexture(pack, MISSING_TEXTURE).missing).toBe(false);
  });

  it('crops animated textures to frame 0', () => {
    const pack = fixturePack({
      [`${T}item/anim.png`]: makePng(2, 4, (_x, y) => (y < 2 ? [255, 0, 0, 255] : [0, 255, 0, 255])),
      [`${T}item/anim.png.mcmeta`]: { animation: {} },
    });
    const { image } = loadTexture(pack, 'item/anim');
    expect([image.width, image.height]).toEqual([2, 2]);
    expect(px(image, 0, 1)).toEqual([255, 0, 0, 255]);
  });
});

describe('buildAtlas', () => {
  it('stacks images vertically and returns normalized rects', () => {
    const a = { width: 2, height: 2, data: new Uint8Array(16).fill(255) };
    const b = { width: 4, height: 4, data: new Uint8Array(64).fill(128) };
    const atlas = buildAtlas(new Map([['b', b], ['a', a]]));
    expect([atlas.width, atlas.height]).toEqual([4, 6]);
    expect(atlas.rects.get('a')).toEqual({ u0: 0, v0: 0, u1: 0.5, v1: 2 / 6 });
    expect(atlas.rects.get('b')).toEqual({ u0: 0, v0: 2 / 6, u1: 1, v1: 1 });
    const decoded = decodePng(atlas.png);
    expect(px(decoded, 0, 0)).toEqual([255, 255, 255, 255]);
    expect(px(decoded, 3, 5)).toEqual([128, 128, 128, 128]);
  });
});

import { describe, it, expect } from 'vitest';
import { generatedQuads } from '../src/generated';
import { decodePng, loadTexture } from '../src/textures';
import { makePng, type Rgba } from './helpers';
import { hasVanilla, vanillaPack } from './vanilla';

const image = (w: number, h: number, pixel: (x: number, y: number) => Rgba) => decodePng(makePng(w, h, pixel));
const OPAQUE: Rgba = [255, 255, 255, 255];
const CLEAR: Rgba = [0, 0, 0, 0];

describe('generatedQuads', () => {
  it('one opaque pixel → front, back and four edges', () => {
    const img = image(2, 2, (x, y) => (x === 0 && y === 0 ? OPAQUE : CLEAR));
    const quads = generatedQuads([{ texture: 't', image: img, tint: 0x123456 }]);
    expect(quads).toHaveLength(6);
    expect(quads.every((q) => q.tint === 0x123456 && q.texture === 't')).toBe(true);
    const up = quads.find((q) => q.normal[1] === 1)!;
    expect(up.positions.every((p) => p[1] === 16)).toBe(true);
    expect(up.positions.every((p) => p[0] >= 0 && p[0] <= 8)).toBe(true);
  });

  it('fully opaque 2x2 → 2 faces + 8 outer edges, no inner edges', () => {
    const quads = generatedQuads([{ texture: 't', image: image(2, 2, () => OPAQUE), tint: 0xffffff }]);
    expect(quads).toHaveLength(10);
  });

  it('back face mirrors U so the texture lines up through the item', () => {
    const [front, back] = generatedQuads([{ texture: 't', image: image(1, 1, () => OPAQUE), tint: 0xffffff }]);
    expect(front.normal).toEqual([0, 0, 1]);
    expect(back.normal).toEqual([0, 0, -1]);
    expect(back.uvs[0]).toEqual([1, 0]); // TL of the back face sits at x=16
  });

  it('offsets later layers outward', () => {
    const img = image(1, 1, () => OPAQUE);
    const quads = generatedQuads([{ texture: 'a', image: img, tint: 0xffffff }, { texture: 'b', image: img, tint: 0xffffff }]);
    const frontB = quads.find((q) => q.texture === 'b' && q.normal[2] === 1)!;
    expect(frontB.positions[0][2]).toBeCloseTo(8.51);
  });
});

describe.skipIf(!hasVanilla)('generatedQuads (vanilla)', () => {
  it('extrudes the stick with in-bounds geometry', () => {
    const { image: img } = loadTexture(vanillaPack(), 'item/stick');
    const quads = generatedQuads([{ texture: 'minecraft:item/stick', image: img, tint: 0xffffff }]);
    let expected = 2;
    const opaque = (x: number, y: number) => x >= 0 && y >= 0 && x < img.width && y < img.height && img.data[(y * img.width + x) * 4 + 3] > 0;
    for (let y = 0; y < img.height; y++)
      for (let x = 0; x < img.width; x++)
        if (opaque(x, y)) expected += [opaque(x, y - 1), opaque(x, y + 1), opaque(x - 1, y), opaque(x + 1, y)].filter((n) => !n).length;
    expect(quads).toHaveLength(expected);
    expect(quads.flatMap((q) => q.positions.flat()).every((n) => n >= 0 && n <= 16)).toBe(true);
  });
});

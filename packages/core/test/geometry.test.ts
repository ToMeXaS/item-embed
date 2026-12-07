import { describe, it, expect } from 'vitest';
import { defaultUv, elementQuads, faceCorners, WHITE } from '../src/geometry';
import type { ModelElement, Vec3 } from '../src/types';

const allFaces = (texture: string) =>
  Object.fromEntries(['down', 'up', 'north', 'south', 'west', 'east'].map((f) => [f, { texture }]));
const close = (a: Vec3, b: Vec3) => a.forEach((n, i) => expect(n).toBeCloseTo(b[i], 5));

describe('faceCorners / defaultUv', () => {
  it('orders south corners TL, TR, BR, BL', () => {
    expect(faceCorners('south', [0, 0, 0], [16, 16, 16])).toEqual([[0, 16, 16], [16, 16, 16], [16, 0, 16], [0, 0, 16]]);
  });

  it('computes default UVs from element bounds', () => {
    expect(defaultUv('north', [2, 3, 4], [10, 11, 12])).toEqual([6, 5, 14, 13]);
    expect(defaultUv('up', [2, 3, 4], [10, 11, 12])).toEqual([2, 4, 10, 12]);
    expect(defaultUv('down', [2, 3, 4], [10, 11, 12])).toEqual([2, 4, 10, 12]);
  });
});

describe('elementQuads', () => {
  it('emits one quad per defined face with normalized UVs', () => {
    const el: ModelElement = { from: [0, 0, 0], to: [16, 16, 16], faces: allFaces('minecraft:block/stone') };
    const quads = elementQuads(el, []);
    expect(quads).toHaveLength(6);
    const south = quads.find((q) => q.normal[2] === 1)!;
    expect(south.uvs).toEqual([[0, 0], [1, 0], [1, 1], [0, 1]]);
    expect(south.tint).toBe(WHITE);
    expect(south.shade).toBe(true);
  });

  it('applies tintindex, explicit uv and face rotation', () => {
    const el: ModelElement = {
      from: [0, 0, 0], to: [16, 16, 16], shade: false,
      faces: { south: { texture: 't', uv: [0, 0, 8, 8], rotation: 90, tintindex: 1 } },
    };
    const [q] = elementQuads(el, [0x111111, 0x222222]);
    expect(q.tint).toBe(0x222222);
    expect(q.shade).toBe(false);
    // rotated 90° clockwise: TL vertex shows the texture's BL corner
    expect(q.uvs).toEqual([[0, 0.5], [0, 0], [0.5, 0], [0.5, 0.5]]);
  });

  it('rotates elements around their origin', () => {
    const el: ModelElement = {
      from: [8, 0, 8], to: [16, 16, 8],
      rotation: { origin: [8, 8, 8], axis: 'y', angle: 90 },
      faces: { south: { texture: 't' } },
    };
    const [q] = elementQuads(el, []);
    close(q.positions[1], [8, 16, 0]); // TR was (16,16,8)
    close(q.normal, [1, 0, 0]);
  });

  it('rescales across the rotation axis', () => {
    const el: ModelElement = {
      from: [0, 0, 8], to: [16, 16, 8],
      rotation: { origin: [8, 8, 8], axis: 'y', angle: 45, rescale: true },
      faces: { south: { texture: 't' } },
    };
    const [q] = elementQuads(el, []);
    // (16,_,8) → rotated to (8+5.657, _, 8-5.657), rescaled by √2 → (16, _, 0)
    close(q.positions[1], [16, 16, 0]);
  });
});

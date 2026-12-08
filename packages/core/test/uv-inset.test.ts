import { describe, it, expect } from 'vitest';
import { toMeshQuads, UV_INSET_TEXELS } from '../src/render';
import { buildAtlas } from '../src/atlas';
import { makeQuad } from '../src/geometry';

const img = (w: number, h: number) => ({ width: w, height: h, data: new Uint8Array(w * h * 4) });
// 16×16 texture 'a' stacked above 16×16 texture 'b' → atlas 16×32, 'a' occupies v ∈ [0, 0.5]
const atlas = buildAtlas(new Map([['a', img(16, 16)], ['b', img(16, 16)]]));
const quad = (uv: [number, number, number, number]) => makeQuad('south', [0, 0, 0], [16, 16, 1], uv, 'a', 0xffffff, true);

describe('toMeshQuads UV inset (Minecraft-style shrink toward the face centre)', () => {
  it('pulls each corner inside the face by a fraction of a texel so edges never sample neighbouring texels', () => {
    const [m] = toMeshQuads([quad([4 / 16, 4 / 16, 12 / 16, 12 / 16])], atlas);
    const du = UV_INSET_TEXELS / atlas.width;
    const dv = UV_INSET_TEXELS / atlas.height;
    // TL corner: u = 4/16 + inset, v = (4/16)·0.5 + inset; BR corner: u = 12/16 − inset, v = (12/16)·0.5 − inset
    expect(m.uvs[0]).toBeCloseTo(4 / 16 + du, 12);
    expect(m.uvs[1]).toBeCloseTo(4 / 32 + dv, 12);
    expect(m.uvs[4]).toBeCloseTo(12 / 16 - du, 12);
    expect(m.uvs[5]).toBeCloseTo(12 / 32 - dv, 12);
    expect(UV_INSET_TEXELS).toBeGreaterThan(0);
    expect(UV_INSET_TEXELS).toBeLessThan(0.1); // invisible
  });

  it('keeps flipped/rotated UV rects inside (inset is toward the centre, whatever the corner order)', () => {
    const [m] = toMeshQuads([quad([12 / 16, 12 / 16, 4 / 16, 4 / 16])], atlas);
    expect(m.uvs[0]).toBeCloseTo(12 / 16 - UV_INSET_TEXELS / atlas.width, 12);
    expect(m.uvs[4]).toBeCloseTo(4 / 16 + UV_INSET_TEXELS / atlas.width, 12);
  });

  it('never crosses the centre: zero-width UV faces stay degenerate', () => {
    const [m] = toMeshQuads([quad([0.5, 0, 0.5, 1])], atlas);
    expect(m.uvs[0]).toBe(m.uvs[2]);
    expect(m.uvs[0]).toBeCloseTo(0.5, 12);
  });
});

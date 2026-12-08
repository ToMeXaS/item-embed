import type { MeshQuad } from './types';
import type { Quad } from './geometry';
import type { Atlas } from './atlas';

/**
 * Texels each face's UV corners are pulled toward the face's UV centre (Minecraft's "UV shrink"). Pixels whose
 * centre lies exactly on a face edge otherwise sample the texel just outside the face — with packed
 * (Blockbench) textures that is a different colour, seen as lines along edges. 1/32 texel is invisible.
 */
export const UV_INSET_TEXELS = 1 / 32;

/** Moves `value` toward `centre` by `amount`, never past it. */
const toward = (value: number, centre: number, amount: number) =>
  value < centre ? Math.min(value + amount, centre) : value > centre ? Math.max(value - amount, centre) : value;

/** Maps quads' texture-space UVs into the atlas, inset by UV_INSET_TEXELS. */
export function toMeshQuads(quads: Quad[], atlas: Atlas): MeshQuad[] {
  const du = UV_INSET_TEXELS / atlas.width;
  const dv = UV_INSET_TEXELS / atlas.height;
  return quads.map((q) => {
    const r = atlas.rects.get(q.texture)!;
    const mapped = q.uvs.map(([u, v]) => [r.u0 + u * (r.u1 - r.u0), r.v0 + v * (r.v1 - r.v0)]);
    const cu = mapped.reduce((s, [u]) => s + u, 0) / mapped.length;
    const cv = mapped.reduce((s, [, v]) => s + v, 0) / mapped.length;
    return {
      positions: q.positions.flat(),
      uvs: mapped.flatMap(([u, v]) => [toward(u, cu, du), toward(v, cv, dv)]),
      normal: q.normal,
      tint: q.tint,
      shade: q.shade,
    };
  });
}

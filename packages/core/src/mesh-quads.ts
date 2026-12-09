import type { MeshQuad } from './types';
import type { Quad } from './geometry';
import type { Atlas } from './atlas';
import type { RGBAImage } from './textures';

/**
 * Texels each face's UV corners are pulled toward the face's UV centre (Minecraft's "UV shrink"). Pixels whose
 * centre lies exactly on a face edge otherwise sample the texel just outside the face — with packed
 * (Blockbench) textures that is a different colour, seen as lines along edges. 1/32 texel is invisible.
 */
export const UV_INSET_TEXELS = 1 / 32;

/** Moves `value` toward `centre` by `amount`, never past it. */
const toward = (value: number, centre: number, amount: number) =>
  value < centre ? Math.min(value + amount, centre) : value > centre ? Math.max(value - amount, centre) : value;

/**
 * Whether an image has partly transparent texels (stained glass, ice): alpha past the cutout threshold (0.1) but
 * clearly below opaque, so antialiased cutout edges don't count.
 */
export function isTranslucent(image: RGBAImage): boolean {
  for (let i = 3; i < image.data.length; i += 4) if (image.data[i] >= 26 && image.data[i] < 230) return true;
  return false;
}

/** Whether every texel is below the cutout threshold (0.1), so Minecraft draws nothing with it. */
export function isInvisible(image: RGBAImage): boolean {
  for (let i = 3; i < image.data.length; i += 4) if (image.data[i] >= 26) return false;
  return true;
}

/** Maps quads' texture-space UVs into the atlas, inset by UV_INSET_TEXELS; flags quads using a translucent texture. */
export function toMeshQuads(quads: Quad[], atlas: Atlas, translucent: ReadonlySet<string> = new Set()): MeshQuad[] {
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
      ...(translucent.has(q.texture) ? { translucent: true as const } : {}),
    };
  });
}

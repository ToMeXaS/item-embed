import { makeQuad, WHITE, type Quad } from '../geometry';
import { FACE_NAMES, type FaceName, type Vec3 } from '../types';

/** A Minecraft model box in our space (pixels, Y up, model faces +Z, its right side is −X). */
export interface BoxSpec { from: Vec3; size: Vec3; uv: [number, number]; inflate?: number; mirror?: boolean }
export interface TextureRef { id: string; width: number; height: number }

type Rect = [number, number, number, number];

/**
 * Minecraft's box UV unwrap for texture offset (u, v) and size (w, h, d):
 *   top (u+d, v) w×d · bottom (u+d+w, v) w×d, V flipped (its front edge is on row v+d, as in ModelPart.Cube)
 *   right side (u, v+d) d×h · front (u+d, v+d) w×h · left side (u+d+w, v+d) d×h · back (u+2d+w, v+d) w×h
 * With our face-corner order (TL, TR, BR, BL seen from outside) every other region maps unflipped.
 * Inflation grows the box but never moves UVs; mirror swaps the side regions and flips U.
 */
export function boxQuads(box: BoxSpec, tex: TextureRef, tint: number = WHITE): Quad[] {
  const [w, h, d] = box.size;
  const [u, v] = box.uv;
  const g = box.inflate ?? 0;
  const from: Vec3 = [box.from[0] - g, box.from[1] - g, box.from[2] - g];
  const to: Vec3 = [box.from[0] + w + g, box.from[1] + h + g, box.from[2] + d + g];
  const rects: Record<FaceName, Rect> = {
    up: [u + d, v, u + d + w, v + d],
    down: [u + d + w, v + d, u + d + 2 * w, v],
    west: [u, v + d, u + d, v + d + h],
    south: [u + d, v + d, u + d + w, v + d + h],
    east: [u + d + w, v + d, u + 2 * d + w, v + d + h],
    north: [u + 2 * d + w, v + d, u + 2 * d + 2 * w, v + d + h],
  };
  if (box.mirror) {
    [rects.west, rects.east] = [rects.east, rects.west];
    for (const f of FACE_NAMES) {
      const [a, b, c, e] = rects[f];
      rects[f] = [c, b, a, e];
    }
  }
  return FACE_NAMES.map((f) => {
    const [a, b, c, e] = rects[f];
    return makeQuad(f, from, to, [a / tex.width, b / tex.height, c / tex.width, e / tex.height], tex.id, tint, true);
  });
}

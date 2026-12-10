import type { Pack } from '../pack';
import type { ModelResolver } from '../resolver';
import type { Quad } from '../geometry';
import { blockStateModels, blockSolids } from '../blockstate';
import { loadTexture, type RGBAImage } from '../textures';
import { isInvisible } from '../mesh-quads';
import type { FaceName, Vec3 } from '../types';
import type { BlockState } from './schem';

/** How fully a block's quads cover one side's 16×16 square: not at all, fully, or fully with opaque textures. */
export type Cover = 'none' | 'any' | 'opaque';

export interface BlockShape {
  /** Namespaced block id (states of one block share it). */
  block: string;
  /** Quads in block pixels (0–16), after the blockstate's rotation. */
  quads: Quad[];
  /** Per quad: the side of the block it lies on, facing out, if any. Only these can be culled. */
  sides: (FaceName | undefined)[];
  covers: Record<FaceName, Cover>;
}

const SIDES: Record<FaceName, { axis: 0 | 1 | 2; at: 0 | 16; normal: Vec3 }> = {
  down: { axis: 1, at: 0, normal: [0, -1, 0] },
  up: { axis: 1, at: 16, normal: [0, 1, 0] },
  north: { axis: 2, at: 0, normal: [0, 0, -1] },
  south: { axis: 2, at: 16, normal: [0, 0, 1] },
  west: { axis: 0, at: 0, normal: [-1, 0, 0] },
  east: { axis: 0, at: 16, normal: [1, 0, 0] },
};
const FACES = Object.keys(SIDES) as FaceName[];
export const OPPOSITE: Record<FaceName, FaceName> = { down: 'up', up: 'down', north: 'south', south: 'north', west: 'east', east: 'west' };
const EPS = 1e-3;

/** Every texel (nearly) opaque, the translucency test's upper bound: nothing behind it ever shows. */
export function isOpaque(image: RGBAImage): boolean {
  for (let i = 3; i < image.data.length; i += 4) if (image.data[i] < 230) return false;
  return true;
}

/** The side of the block a quad lies on, facing out, if any. */
export function sideOf(q: Quad): FaceName | undefined {
  for (const face of FACES) {
    const s = SIDES[face];
    if (s.normal.some((c, i) => Math.abs(q.normal[i] - c) > EPS)) continue;
    if (q.positions.every((p) => Math.abs(p[s.axis] - s.at) < EPS)) return face;
  }
  return undefined;
}

/** Whether quads lying on one side cover its whole 16×16 square (sampled at texel centres). */
function coversSide(quads: Quad[], axis: number): boolean {
  if (!quads.length) return false;
  const [a, b] = [0, 1, 2].filter((i) => i !== axis);
  const rects = quads.map((q) => {
    const as = q.positions.map((p) => p[a]);
    const bs = q.positions.map((p) => p[b]);
    return [Math.min(...as), Math.max(...as), Math.min(...bs), Math.max(...bs)];
  });
  for (let i = 0; i < 16; i++) {
    for (let j = 0; j < 16; j++) {
      const u = i + 0.5;
      const v = j + 0.5;
      if (!rects.some(([a0, a1, b0, b1]) => u > a0 && u < a1 && v > b0 && v < b1)) return false;
    }
  }
  return true;
}

/**
 * A palette entry's shape: its quads after the blockstate's rotation (faces with fully invisible textures left
 * out), the side each lies on and how each side is covered. Textures are loaded into `images`, shared across
 * entries. Undefined when the pack has no blockstate for the block.
 */
export function blockShape(pack: Pack, state: BlockState, resolver: ModelResolver, images: Map<string, RGBAImage>): BlockShape | undefined {
  if (!blockStateModels(pack, state.name, state.props)) return undefined;
  const image = (id: string): RGBAImage => {
    let img = images.get(id);
    if (!img) {
      img = loadTexture(pack, id).image;
      images.set(id, img);
    }
    return img;
  };
  const quads = blockSolids(pack, state.name, state.props, resolver).solids.flat().filter((q) => !isInvisible(image(q.texture)));
  const sides = quads.map(sideOf);
  const covers = {} as Record<FaceName, Cover>;
  for (const face of FACES) {
    const on = quads.filter((_, i) => sides[i] === face);
    const axis = SIDES[face].axis;
    covers[face] = coversSide(on.filter((q) => isOpaque(image(q.texture))), axis) ? 'opaque' : coversSide(on, axis) ? 'any' : 'none';
  }
  return { block: state.name, quads, sides, covers };
}

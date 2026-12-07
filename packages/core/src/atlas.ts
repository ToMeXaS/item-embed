import { encodePng, type RGBAImage } from './textures';

export interface AtlasRect { u0: number; v0: number; u1: number; v1: number }
export interface Atlas { png: Uint8Array; width: number; height: number; rects: Map<string, AtlasRect> }

/** Stacks images vertically (sorted by id for determinism). Items use few textures, so packing efficiency is irrelevant. */
export function buildAtlas(images: Map<string, RGBAImage>): Atlas {
  const ids = [...images.keys()].sort();
  const width = Math.max(1, ...ids.map((id) => images.get(id)!.width));
  const height = Math.max(1, ids.reduce((sum, id) => sum + images.get(id)!.height, 0));
  const data = new Uint8Array(width * height * 4);
  const rects = new Map<string, AtlasRect>();
  let y = 0;
  for (const id of ids) {
    const img = images.get(id)!;
    for (let row = 0; row < img.height; row++) {
      data.set(img.data.subarray(row * img.width * 4, (row + 1) * img.width * 4), (y + row) * width * 4);
    }
    rects.set(id, { u0: 0, v0: y / height, u1: img.width / width, v1: (y + img.height) / height });
    y += img.height;
  }
  return { png: encodePng({ width, height, data }), width, height, rects };
}

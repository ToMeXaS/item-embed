import { encodePng, type RGBAImage } from '../textures';
import type { Atlas, AtlasRect } from '../atlas';

/**
 * Shelf-packs images into a roughly square atlas: tallest first, then by id, so the result is deterministic.
 * The item atlas stacks images in one column; a scene's hundreds of block textures would exceed WebGL's size limit.
 */
export function packAtlas(images: Map<string, RGBAImage>): Atlas {
  const ids = [...images.keys()].sort((a, b) => images.get(b)!.height - images.get(a)!.height || (a < b ? -1 : a > b ? 1 : 0));
  let area = 0;
  let maxWidth = 1;
  for (const id of ids) {
    const img = images.get(id)!;
    area += img.width * img.height;
    maxWidth = Math.max(maxWidth, img.width);
  }
  const width = Math.max(maxWidth, Math.ceil(Math.sqrt(area) / 16) * 16);
  const places = new Map<string, [number, number]>();
  let x = 0;
  let y = 0;
  let rowHeight = 0;
  for (const id of ids) {
    const img = images.get(id)!;
    if (x + img.width > width) {
      x = 0;
      y += rowHeight;
      rowHeight = 0;
    }
    places.set(id, [x, y]);
    x += img.width;
    rowHeight = Math.max(rowHeight, img.height);
  }
  const height = Math.max(1, y + rowHeight);
  const data = new Uint8Array(width * height * 4);
  const rects = new Map<string, AtlasRect>();
  for (const id of ids) {
    const img = images.get(id)!;
    const [px, py] = places.get(id)!;
    for (let row = 0; row < img.height; row++) {
      data.set(img.data.subarray(row * img.width * 4, (row + 1) * img.width * 4), ((py + row) * width + px) * 4);
    }
    rects.set(id, { u0: px / width, v0: py / height, u1: (px + img.width) / width, v1: (py + img.height) / height });
  }
  return { png: encodePng({ width, height, data }), width, height, rects };
}

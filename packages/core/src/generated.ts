import { makeQuad, type Quad } from './geometry';
import type { RGBAImage } from './textures';

export interface GeneratedLayer { texture: string; image: RGBAImage; tint: number }

/** Inset (in texels) so nearest sampling of one-pixel edge faces never bleeds into neighbours. */
const INSET = 0.01;

export function generatedQuads(layers: GeneratedLayer[]): Quad[] {
  const quads: Quad[] = [];
  layers.forEach((layer, index) => {
    const { width: w, height: h, data } = layer.image;
    const sx = 16 / w;
    const sy = 16 / h;
    const z1 = 7.5 - index * 0.01;
    const z2 = 8.5 + index * 0.01;
    const opaque = (x: number, y: number) => x >= 0 && y >= 0 && x < w && y < h && data[(y * w + x) * 4 + 3] > 0;
    const quad = (face: Parameters<typeof makeQuad>[0], from: [number, number, number], to: [number, number, number], uv: [number, number, number, number]) =>
      quads.push(makeQuad(face, from, to, uv, layer.texture, layer.tint, true));

    quad('south', [0, 0, z1], [16, 16, z2], [0, 0, 1, 1]);
    quad('north', [0, 0, z1], [16, 16, z2], [1, 0, 0, 1]);

    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        if (!opaque(x, y)) continue;
        const from: [number, number, number] = [x * sx, 16 - (y + 1) * sy, z1];
        const to: [number, number, number] = [(x + 1) * sx, 16 - y * sy, z2];
        const uv: [number, number, number, number] = [(x + INSET) / w, (y + INSET) / h, (x + 1 - INSET) / w, (y + 1 - INSET) / h];
        if (!opaque(x, y - 1)) quad('up', from, to, uv);
        if (!opaque(x, y + 1)) quad('down', from, to, uv);
        if (!opaque(x - 1, y)) quad('west', from, to, uv);
        if (!opaque(x + 1, y)) quad('east', from, to, uv);
      }
    }
  });
  return quads;
}

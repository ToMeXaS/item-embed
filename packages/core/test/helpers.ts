import pngjs from 'pngjs';
import { MemoryPack } from '../src/pack';

const { PNG } = pngjs;
const encoder = new TextEncoder();

/** Values that are Uint8Array are stored raw; anything else is JSON-encoded. */
export function fixturePack(files: Record<string, unknown>, id = 'fixture'): MemoryPack {
  const map = new Map<string, Uint8Array>();
  for (const [path, value] of Object.entries(files)) {
    map.set(path, value instanceof Uint8Array ? value : encoder.encode(JSON.stringify(value)));
  }
  return new MemoryPack(id, map, id);
}

export type Rgba = [number, number, number, number];

export function makePng(width: number, height: number, pixel: (x: number, y: number) => Rgba): Uint8Array {
  const png = new PNG({ width, height });
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) png.data.set(pixel(x, y), (y * width + x) * 4);
  }
  return new Uint8Array(PNG.sync.write(png));
}

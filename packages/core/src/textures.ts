import pngjs from 'pngjs';
import type { Pack } from './pack';
import { assetPath } from './ids';

const { PNG } = pngjs;

export const MISSING_TEXTURE = 'minecraft:missingno';

export interface RGBAImage { width: number; height: number; data: Uint8Array }

export function missingImage(): RGBAImage {
  const data = new Uint8Array(16 * 16 * 4);
  for (let y = 0; y < 16; y++) {
    for (let x = 0; x < 16; x++) {
      const magenta = (x < 8) !== (y < 8);
      data.set(magenta ? [248, 0, 248, 255] : [0, 0, 0, 255], (y * 16 + x) * 4);
    }
  }
  return { width: 16, height: 16, data };
}

export function decodePng(bytes: Uint8Array): RGBAImage {
  const png = PNG.sync.read(Buffer.from(bytes));
  return { width: png.width, height: png.height, data: new Uint8Array(png.data) };
}

export function encodePng(image: RGBAImage): Uint8Array {
  const png = new PNG({ width: image.width, height: image.height });
  png.data.set(image.data);
  return new Uint8Array(PNG.sync.write(png));
}

function cropTop(image: RGBAImage, height: number): RGBAImage {
  return { width: image.width, height, data: image.data.slice(0, image.width * height * 4) };
}

export function loadTexture(pack: Pack, id: string): { image: RGBAImage; missing: boolean } {
  if (id === MISSING_TEXTURE) return { image: missingImage(), missing: false };
  const path = assetPath(id, 'textures', '.png');
  const bytes = pack.read(path);
  if (!bytes) return { image: missingImage(), missing: true };
  let image: RGBAImage;
  try {
    image = decodePng(bytes);
  } catch {
    return { image: missingImage(), missing: true };
  }
  if (pack.read(`${path}.mcmeta`) && image.height > image.width) image = cropTop(image, image.width);
  return { image, missing: false };
}

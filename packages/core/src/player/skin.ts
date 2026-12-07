import type { RGBAImage } from '../textures';

/** Atlas key for the player's skin (not a pack texture). */
export const SKIN_TEXTURE = 'mcr:skin';

type Region = [number, number, number, number]; // x1, y1, x2, y2 (exclusive)
const OPAQUE_64: Region[] = [[0, 0, 32, 16], [0, 16, 64, 32], [16, 48, 48, 64]];
const OPAQUE_LEGACY: Region[] = [[0, 0, 32, 16], [0, 16, 64, 32]];

/**
 * Validates a skin and forces its base (non-overlay) regions opaque, as Minecraft does, so stray transparent
 * pixels in the base layer never show holes. Overlay regions keep their transparency.
 */
export function normalizeSkin(image: RGBAImage): { image: RGBAImage; legacy: boolean } {
  if (image.width !== 64 || (image.height !== 64 && image.height !== 32)) {
    throw new Error(`skin must be 64×64 or 64×32, got ${image.width}×${image.height}`);
  }
  const legacy = image.height === 32;
  const data = new Uint8Array(image.data);
  for (const [x1, y1, x2, y2] of legacy ? OPAQUE_LEGACY : OPAQUE_64) {
    for (let y = y1; y < y2; y++) for (let x = x1; x < x2; x++) data[(y * 64 + x) * 4 + 3] = 255;
  }
  return { image: { width: 64, height: image.height, data }, legacy };
}

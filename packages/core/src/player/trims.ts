import type { Pack } from '../pack';
import type { Warning } from '../types';
import { assetPath } from '../ids';
import { loadTexture, type RGBAImage } from '../textures';

const split = (id: string) => {
  const colon = id.indexOf(':');
  return [id.slice(0, colon), id.slice(colon + 1)] as const;
};

/** Replaces each key-palette colour with the same-index colour of `palette`; alpha is kept. */
export function recolor(image: RGBAImage, key: RGBAImage, palette: RGBAImage): RGBAImage {
  const map = new Map<number, number>();
  const n = Math.min(key.width * key.height, palette.width * palette.height);
  for (let i = 0; i < n; i++) {
    const k = (key.data[i * 4] << 16) | (key.data[i * 4 + 1] << 8) | key.data[i * 4 + 2];
    map.set(k, i);
  }
  const data = new Uint8Array(image.data);
  for (let p = 0; p < data.length; p += 4) {
    if (data[p + 3] === 0) continue;
    const i = map.get((data[p] << 16) | (data[p + 1] << 8) | data[p + 2]);
    if (i === undefined) continue;
    data[p] = palette.data[i * 4];
    data[p + 1] = palette.data[i * 4 + 1];
    data[p + 2] = palette.data[i * 4 + 2];
  }
  return { width: image.width, height: image.height, data };
}

/**
 * Armour trim overlay: `trims/entity/<type>/<pattern>.png` recoloured from `trim_palette` to the material's
 * palette — the `_darker` palette when the material matches the armour's own equipment asset (vanilla rule).
 */
export function trimLayer(
  pack: Pack,
  trim: { material: string; pattern: string },
  type: 'humanoid' | 'humanoid_leggings',
  armorAssetId: string | undefined,
  warnings: Warning[],
): { id: string; image: RGBAImage } | undefined {
  const [pns, ppath] = split(trim.pattern);
  const patternId = `${pns}:trims/entity/${type}/${ppath}`;
  const pattern = loadTexture(pack, patternId);
  if (pattern.missing) {
    warnings.push({ code: 'MISSING_TEXTURE', message: `missing trim pattern ${patternId}` });
    return undefined;
  }
  const [mns, mpath] = split(trim.material);
  let paletteId = `${mns}:trims/color_palettes/${mpath}`;
  if (armorAssetId && split(armorAssetId)[1] === mpath) {
    const darker = `${paletteId}_darker`;
    if (pack.read(assetPath(darker, 'textures', '.png'))) paletteId = darker;
  }
  const palette = loadTexture(pack, paletteId);
  const key = loadTexture(pack, 'minecraft:trims/color_palettes/trim_palette');
  if (palette.missing || key.missing) {
    warnings.push({ code: 'MISSING_TEXTURE', message: `missing trim palette ${palette.missing ? paletteId : 'minecraft:trims/color_palettes/trim_palette'}` });
    return undefined;
  }
  return { id: `mcr:trim/${type}/${trim.pattern}/${paletteId}`, image: recolor(pattern.image, key.image, palette.image) };
}

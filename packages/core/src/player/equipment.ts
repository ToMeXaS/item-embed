import { readJson, type Pack } from '../pack';
import { assetPath, withNs } from '../ids';
import { parseColor } from '../colors';
import { WHITE } from '../geometry';
import type { ArmorSlot } from './model';

export type LayerType = 'humanoid' | 'humanoid_leggings' | 'wings';

/** Layer types Minecraft draws for an item worn in each slot (chest draws both armour and wings layers). */
export const SLOT_LAYER_TYPES: Record<ArmorSlot, LayerType[]> = {
  helmet: ['humanoid'],
  chestplate: ['humanoid', 'wings'],
  leggings: ['humanoid_leggings'],
  boots: ['humanoid'],
};

export interface EquipmentLayer { texture: string; tint: number }

interface RawLayer { texture?: unknown; dyeable?: { color_when_undyed?: unknown } }

export function equipmentExists(pack: Pack, assetId: string): boolean {
  return pack.read(assetPath(assetId, 'equipment', '.json')) !== undefined;
}

/**
 * Layers of one type from `assets/<ns>/equipment/<id>.json`. Dyeable layers take the item's dye, else
 * `color_when_undyed`; a dyeable layer with neither is not drawn (as in vanilla).
 */
export function equipmentLayers(pack: Pack, assetId: string, type: LayerType, dyedColor?: number): EquipmentLayer[] {
  const raw = readJson(pack, assetPath(assetId, 'equipment', '.json')) as { layers?: Record<string, unknown> } | undefined;
  const list = raw?.layers?.[type];
  if (!Array.isArray(list)) return [];
  const out: EquipmentLayer[] = [];
  for (const layer of list as RawLayer[]) {
    if (typeof layer?.texture !== 'string') continue;
    const full = withNs(layer.texture);
    const colon = full.indexOf(':');
    const texture = `${full.slice(0, colon)}:entity/equipment/${type}/${full.slice(colon + 1)}`;
    if (layer.dyeable) {
      const tint = dyedColor ?? parseColor(layer.dyeable.color_when_undyed);
      if (tint === undefined) continue;
      out.push({ texture, tint });
    } else {
      out.push({ texture, tint: WHITE });
    }
  }
  return out;
}

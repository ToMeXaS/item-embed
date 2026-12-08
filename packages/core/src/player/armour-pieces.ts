import type { Pack } from '../pack';
import type { Components } from '../components';
import type { Warning } from '../types';
import type { RGBAImage } from '../textures';
import { WHITE, type Quad } from '../geometry';
import { armorPieces, wingPieces, type ArmorSlot, type Bone, type PieceGeometry } from './model';
import { equipmentLayers, hasEquipmentLayers, SLOT_LAYER_TYPES } from './equipment';
import { trimLayer } from './trims';

/** One worn armour box (a layer of an equipment asset on one bone), in player space. */
export interface ArmourPart { name: string; bone: Bone; quads: Quad[]; glint: boolean }

/** Trims sit a hair outside the armour layer so they never z-fight with it. */
const TRIM_INFLATE = 0.01;
/**
 * Humanoid, leggings and wings layers map UVs by the model's declared 64×32 texture size, whatever the image
 * resolution (HD packs, the 16×16 missing-texture checkerboard).
 */
const equipmentRef = (id: string) => ({ id, width: 64, height: 32 });

export const hasGlint = (c: Components) => c.enchantment_glint_override ?? Object.keys(c.enchantments ?? {}).length > 0;

/**
 * The boxes one armour item shows when worn in `slot`: every equipment layer (dyed), its trim, or elytra wings.
 * Textures are registered through `texture` (layers) or directly in `images` (generated trim palettes).
 */
export function armourSlotParts(
  pack: Pack,
  slot: ArmorSlot,
  assetId: string,
  components: Components,
  images: Map<string, RGBAImage>,
  texture: (id: string) => RGBAImage,
  warnings: Warning[],
): ArmourPart[] {
  const parts: ArmourPart[] = [];
  const glint = hasGlint(components);
  for (const type of SLOT_LAYER_TYPES[slot]) {
    if (!hasEquipmentLayers(pack, assetId, type)) continue;
    const pieces: PieceGeometry[] = type === 'wings' ? wingPieces() : armorPieces(slot);
    equipmentLayers(pack, assetId, type, components.dyed_color).forEach((layer, i) => {
      texture(layer.texture);
      const ref = equipmentRef(layer.texture);
      for (const piece of pieces) {
        parts.push({ name: `${slot}:${type}:${i}:${piece.bone}`, bone: piece.bone, quads: piece.quads(ref, layer.tint), glint });
      }
    });
    if (components.trim && type !== 'wings') {
      const trim = trimLayer(pack, components.trim, type, assetId, warnings);
      if (trim) {
        images.set(trim.id, trim.image);
        const ref = equipmentRef(trim.id);
        for (const piece of pieces) {
          parts.push({ name: `${slot}:trim:${piece.bone}`, bone: piece.bone, quads: piece.quads(ref, WHITE, TRIM_INFLATE), glint });
        }
      }
    }
  }
  return parts;
}

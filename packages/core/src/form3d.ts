import type { Pack } from './pack';
import type { Components } from './components';
import type { DisplayContext, Transform, Vec3, Warning } from './types';
import type { ItemMesh } from './render';
import { withNs, assetPath } from './ids';
import { loadTexture, type RGBAImage } from './textures';
import { buildAtlas } from './atlas';
import { separateCoplanar } from './coplanar';
import { toMeshQuads } from './mesh-quads';
import type { Quad } from './geometry';
import type { ArmorSlot } from './player/model';
import { equipmentExists, hasEquipmentLayers, SLOT_LAYER_TYPES } from './player/equipment';
import { resolveEquipment } from './player/equippable';
import { armourSlotParts, hasGlint } from './player/armour-pieces';

/** How an item is drawn: as its item model (`2d`, Minecraft's own look) or as its 3D form (worn armour). */
export type ItemForm = '2d' | '3d';

const SLOTS: ArmorSlot[] = ['helmet', 'chestplate', 'leggings', 'boots'];

/**
 * The slot an item is worn in, when wearing it shows humanoid armour or elytra wings — the items that have a 3D
 * form. Asset-less equippables (carved pumpkin) and animal armour (horse_body layers only) have none.
 */
export function armourSlotOf(pack: Pack, itemId: string, components: Components = {}): { slot: ArmorSlot; assetId: string } | undefined {
  for (const slot of SLOTS) {
    const { assetId } = resolveEquipment(pack, itemId, slot, components);
    if (assetId && equipmentExists(pack, assetId) && SLOT_LAYER_TYPES[slot].some((t) => hasEquipmentLayers(pack, assetId, t))) {
      return { slot, assetId };
    }
  }
  return undefined;
}

export const supportsForm3d = (pack: Pack, itemId: string, components: Components = {}): boolean =>
  armourSlotOf(pack, itemId, components) !== undefined;

const IDENTITY: Transform = { rotation: [0, 0, 0], translation: [0, 0, 0], scale: [1, 1, 1] };

/** Display transforms for floating armour: a ¾ view in the inventory (front visible), front-on elsewhere. */
export const ARMOUR_DISPLAY: Partial<Record<DisplayContext, Transform>> = {
  gui: { rotation: [20, 30, 0], translation: [0, 0, 0], scale: [0.8, 0.8, 0.8] },
  ground: { rotation: [0, 0, 0], translation: [0, 0, 0], scale: [0.5, 0.5, 0.5] },
  fixed: IDENTITY,
};

/** Elytra are worn on the back: the same views turned around, so the wings' outside faces the camera. */
const fromBehind = (display: Partial<Record<DisplayContext, Transform>>) =>
  Object.fromEntries(Object.entries(display).map(([k, t]) => [k, { ...t, rotation: [t!.rotation[0], t!.rotation[1] + 180, t!.rotation[2]] }])) as Partial<Record<DisplayContext, Transform>>;
const WINGS_DISPLAY = fromBehind(ARMOUR_DISPLAY);

/** An armour item as its worn pieces (no body inside), centred and fitted into item space (0–16). */
export function armourItemMesh(pack: Pack, itemId: string, components: Components, worn: { slot: ArmorSlot; assetId: string }): ItemMesh {
  const warnings: Warning[] = [];
  const images = new Map<string, RGBAImage>();
  const texture = (id: string): RGBAImage => {
    let img = images.get(id);
    if (!img) {
      const loaded = loadTexture(pack, id);
      if (loaded.missing) warnings.push({ code: 'MISSING_TEXTURE', message: `missing texture ${id}` });
      img = loaded.image;
      images.set(id, img);
    }
    return img;
  };

  const parts = armourSlotParts(pack, worn.slot, worn.assetId, components, images, texture, warnings);
  const solids = separateCoplanar(parts.map((p) => p.quads));

  // Fit: centre the bounding box at (8, 8, 8); shrink (never grow) so the largest side spans at most 16.
  const min: Vec3 = [Infinity, Infinity, Infinity], max: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (const q of solids.flat()) for (const p of q.positions) for (let a = 0; a < 3; a++) {
    min[a] = Math.min(min[a], p[a]);
    max[a] = Math.max(max[a], p[a]);
  }
  const centre = [0, 1, 2].map((a) => (min[a] + max[a]) / 2);
  const scale = Math.min(1, 16 / Math.max(max[0] - min[0], max[1] - min[1], max[2] - min[2]));
  const fitted: Quad[] = solids.flat().map((q) => ({
    ...q,
    positions: q.positions.map((p) => p.map((v, a) => (v - centre[a]) * scale + 8)) as Quad['positions'],
  }));
  // Minecraft draws armour without back-face culling (armorCutoutNoCull): through its transparent texels you see
  // the inside of the far side. Emit each face's reverse too, so culling renderers draw it from both sides.
  const twoSided = fitted.flatMap((q) => [q, {
    ...q,
    positions: [...q.positions].reverse() as Quad['positions'],
    uvs: [...q.uvs].reverse() as Quad['uvs'],
    normal: q.normal.map((n) => -n) as Vec3,
  }]);

  const atlas = buildAtlas(images);
  return {
    item: withNs(itemId),
    quads: toMeshQuads(twoSided, atlas),
    atlas: { png: atlas.png, width: atlas.width, height: atlas.height },
    glint: hasGlint(components),
    glintTexture: pack.read(assetPath('minecraft:misc/enchanted_glint_item', 'textures', '.png')),
    display: parts.every((p) => p.bone.startsWith('wing')) ? WINGS_DISPLAY : ARMOUR_DISPLAY,
    guiLight: 'side',
    resolvedModels: [`equipment:${worn.assetId}`],
    warnings,
  };
}

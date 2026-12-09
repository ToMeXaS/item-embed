import type { Pack } from './pack';
import type { Components } from './components';
import type { Warning } from './types';
import { elementQuads, type Quad } from './geometry';
import type { RGBAImage } from './textures';
import { stripNs, withNs } from './ids';
import { modelSolids } from './special';
import { itemSolids, transformQuads } from './item-solids';
import { ModelResolver } from './resolver';
import { blockItem, paintingSize } from './block-data';
import { blockSolids } from './blockstate';
import { compose, rotationY, scaling, translation, type Mat4 } from './player/mat4';

export type EntityForm =
  | { kind: 'model'; model: string; texture: string; transform: Mat4; contents?: { item: string; offset: number } }
  | { kind: 'block_model'; model: string }
  | { kind: 'painting' };

const DEG = Math.PI / 180;
/** AbstractBoatRenderer.submit: translate(0, 0.375, 0), Y 180°, scale(-1, -1, 1), Y 90°. */
const BOAT = compose(translation(0, 0.375, 0), rotationY(180 * DEG), scaling(-1, -1, 1), rotationY(90 * DEG));
/** AbstractMinecartRenderer.submit draws the cart under scale(-1, -1, 1). */
const CART = scaling(-1, -1, 1);
/** LivingEntityRenderer: scale(-1, -1, 1), translate(0, -1.501, 0). */
const LIVING = compose(scaling(-1, -1, 1), translation(0, -1.501, 0));
/** EndCrystalRenderer: scale(2), translate(0, -0.5, 0). */
const CRYSTAL = compose(scaling(2, 2, 2), translation(0, -0.5, 0));

const CART_CONTENTS: Record<string, [string, number]> = {
  chest_minecart: ['chest', 8], furnace_minecart: ['furnace', 6], tnt_minecart: ['tnt', 6],
  hopper_minecart: ['hopper', 1], command_block_minecart: ['command_block', 6],
};

export function entityFormOf(itemId: string): EntityForm | undefined {
  const full = withNs(itemId);
  if (!full.startsWith('minecraft:')) return undefined;
  const id = stripNs(full);
  // Every wood's boat follows the same naming (BoatRenderer: entity/boat/<wood>), so new woods (26.x poplar) need no list
  const chestBoat = /^([a-z0-9_]+)_chest_boat$/.exec(id);
  if (chestBoat) return { kind: 'model', model: 'chest_boat', texture: `minecraft:entity/chest_boat/${chestBoat[1]}`, transform: BOAT };
  const boat = /^([a-z0-9_]+)_boat$/.exec(id);
  if (boat) return { kind: 'model', model: 'boat', texture: `minecraft:entity/boat/${boat[1]}`, transform: BOAT };
  if (id === 'bamboo_raft') return { kind: 'model', model: 'raft', texture: 'minecraft:entity/boat/bamboo', transform: BOAT };
  if (id === 'bamboo_chest_raft') return { kind: 'model', model: 'chest_raft', texture: 'minecraft:entity/chest_boat/bamboo', transform: BOAT };
  if (id === 'minecart') return { kind: 'model', model: 'minecart', texture: 'minecraft:entity/minecart/minecart', transform: CART };
  if (CART_CONTENTS[id]) {
    const [item, offset] = CART_CONTENTS[id];
    return { kind: 'model', model: 'minecart', texture: 'minecraft:entity/minecart/minecart', transform: CART, contents: { item: `minecraft:${item}`, offset } };
  }
  if (id === 'armor_stand') return { kind: 'model', model: 'armor_stand', texture: 'minecraft:entity/armorstand/armorstand', transform: LIVING };
  if (id === 'end_crystal') return { kind: 'model', model: 'end_crystal', texture: 'minecraft:entity/end_crystal/end_crystal', transform: CRYSTAL };
  if (id === 'item_frame' || id === 'glow_item_frame') return { kind: 'block_model', model: `minecraft:block/${id}` };
  if (id === 'painting') return { kind: 'painting' };
  return undefined;
}

/** A W×H-block painting, 1 px deep, centred on x: the motif in front (south), painting/back elsewhere. */
function paintingQuads(variant: string, w: number, h: number): Quad[] {
  const W = w * 16, H = h * 16;
  const back = 'minecraft:painting/back';
  return elementQuads({
    from: [-W / 2 + 8, 0, 7.5], to: [W / 2 + 8, H, 8.5],
    faces: {
      south: { texture: `minecraft:painting/${variant}`, uv: [0, 0, 16, 16] },
      // explicit UVs: automatic ones scale with the box and would run past the sprite into its atlas neighbours
      north: { texture: back, uv: [0, 0, 16, 16] },
      up: { texture: back, uv: [0, 0, 16, 1] }, down: { texture: back, uv: [0, 0, 16, 1] },
      west: { texture: back, uv: [0, 0, 1, 16] }, east: { texture: back, uv: [0, 0, 1, 16] },
    },
  } as never, []);
}

/** Solids (item pixels) for an entity form; `texture` is called for every texture used so the caller can pack it. */
export function entitySolids(pack: Pack, form: EntityForm, components: Components, texture: (id: string) => RGBAImage, warnings: Warning[], images?: Map<string, RGBAImage>): Quad[][] {
  if (form.kind === 'painting') {
    const variant = withNs(components['painting/variant'] ?? 'minecraft:kebab');
    const size = paintingSize(variant);
    if (!size) warnings.push({ code: 'UNSUPPORTED_PROPERTY', message: `unknown painting variant ${variant}; showing kebab` });
    const [w, h] = size ?? [1, 1];
    const quads = paintingQuads(stripNs(size ? variant : 'minecraft:kebab'), w, h);
    for (const q of quads) texture(q.texture);
    return [quads];
  }
  if (form.kind === 'block_model') {
    const model = new ModelResolver(pack).resolve(form.model);
    if (!model) { warnings.push({ code: 'MISSING_MODEL', message: `missing model ${form.model}` }); return []; }
    const quads = model.elements.flatMap((el) => elementQuads(el, []));
    for (const q of quads) texture(q.texture);
    return [quads];
  }
  texture(form.texture);
  const solids = modelSolids(form.model, form.transform, form.texture);
  if (form.contents) {
    // AbstractMinecartRenderer: scale(0.75), translate(-0.5, (offset - 8)/16, 0.5), Y 90° (block space, before the cart's flip)
    const place = compose(scaling(0.75, 0.75, 0.75), translation(-0.5, (form.contents.offset - 8) / 16, 0.5), rotationY(90 * DEG));
    // The game draws the block's default state (a hopper's item icon is a flat sprite, its block is not). Blocks
    // drawn by an entity renderer (chest: particle-only block model) fall back to their item model.
    const b = blockItem(form.contents.item);
    const placed = b ? blockSolids(pack, b.block, b.state, new ModelResolver(pack)).solids.filter((s) => s.length > 0) : [];
    if (placed.length > 0) {
      for (const q of placed.flat()) texture(q.texture);
      solids.push(...placed.map((s) => transformQuads(s, place)));
    } else {
      const c = itemSolids(pack, form.contents.item, { components: {}, display: 'gui', use: 0 });
      // itemSolids already loaded (and warned about) these: adopt them instead of loading each a second time
      for (const [id, img] of c.images) { if (images) images.set(id, img); else texture(id); }
      warnings.push(...c.warnings);
      solids.push(...c.solids.map((s) => transformQuads(s, place)));
    }
  }
  return solids;
}

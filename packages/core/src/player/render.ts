import type { Pack } from '../pack';
import type { Components } from '../components';
import type { MeshQuad, Vec3, Warning } from '../types';
import { RenderError } from '../errors';
import { assetPath, ITEM_ID_RE, stripNs, withNs } from '../ids';
import { loadTexture, type RGBAImage } from '../textures';
import { buildAtlas } from '../atlas';
import { separateCoplanar } from '../coplanar';
import type { Quad } from '../geometry';
import { renderItem, toMeshQuads, type ItemMesh } from '../render';
import { evaluateItem } from '../evaluator';
import { ModelResolver } from '../resolver';
import { boxQuads } from './box';
import { normalizeSkin, SKIN_TEXTURE } from './skin';
import { bonePivots, skinParts, type ArmorSlot, type Bone } from './model';
import { equipmentExists } from './equipment';
import { armourSlotParts } from './armour-pieces';
import { resolveEquipment } from './equippable';
import { handTransform, headItemMatrix, heldItemMatrix } from './held';
import { wornHeadSolids, type SpecialResult } from '../special';
import { multiply, scaling, translation } from './mat4';

export const PLAYER_SLOTS = ['helmet', 'chestplate', 'leggings', 'boots', 'mainhand', 'offhand'] as const;
export type PlayerSlot = (typeof PLAYER_SLOTS)[number];
export interface SlotItem { item: string; components: Components }
export interface PlayerOptions { skin: { image: RGBAImage; slim: boolean }; slots: Partial<Record<PlayerSlot, SlotItem>> }
export interface PlayerPart { name: string; bone: Bone; pivot: Vec3; quads: MeshQuad[]; glint: boolean }
/** An item model attached to the player: in a hand, or worn on the head (helmet slot, vanilla CustomHeadLayer). */
export interface HeldItem { slot: 'mainhand' | 'offhand' | 'helmet'; bone: 'arm_r' | 'arm_l' | 'head'; matrix: number[]; mesh: ItemMesh }
export interface PlayerMesh {
  parts: PlayerPart[];
  held: HeldItem[];
  atlas: { png: Uint8Array; width: number; height: number };
  glintTexture?: Uint8Array;
  slim: boolean;
  warnings: Warning[];
}

const ARMOR_SLOTS: ArmorSlot[] = ['boots', 'leggings', 'chestplate', 'helmet'];
/**
 * The game's model space at the head bone (blocks, y down, facing -z) in the player's (blocks, feet at 0, y up,
 * facing +z): the neck joint 24 px up, then y and z turned around.
 */
const HEAD_BONE_TO_PLAYER = multiply(translation(0, 24 / 16, 0), scaling(1, -1, -1));

/**
 * What a helmet-slot item shows: an explicit `equippable` with an asset (or for another slot) → the armour path;
 * a skull (head or player head special model) → the skull model, worn as CustomHeadLayer wears it; another special
 * model → nothing, with a warning; `equippable{slot:head}` without an asset (carved pumpkin) or a 3D (elements) item
 * model → the item model on the head; anything else → the armour path (vanilla table, naming convention).
 */
function helmetKind(pack: Pack, entry: SlotItem): { kind: 'armour' | 'head_item' } | { kind: 'skull'; parts: SpecialResult } | { kind: 'special'; warnings: Warning[] } {
  const eq = entry.components.equippable;
  if (eq && (eq.asset_id || stripNs(eq.slot) !== 'head')) return { kind: 'armour' };
  const { parts } = evaluateItem(pack, entry.item, { components: entry.components, display: 'head', use: 0 });
  const special = parts.find((p) => p.kind === 'placeholder' && p.reason === 'special');
  if (special && special.kind === 'placeholder') {
    const worn = special.special ? wornHeadSolids(special.special, entry.components, HEAD_BONE_TO_PLAYER) : undefined;
    if (worn) return { kind: 'skull', parts: worn };
    const type = String(special.special?.type ?? 'unknown');
    return { kind: 'special', warnings: [{ code: 'UNSUPPORTED_SPECIAL', message: `special model "${type}" is not supported on the head` }] };
  }
  if (eq) return { kind: 'head_item' };
  const resolver = new ModelResolver(pack);
  for (const part of parts) {
    const model = part.kind === 'model' ? resolver.resolve(part.model) : undefined;
    if (model) return { kind: !model.generated && model.elements.length > 0 ? 'head_item' : 'armour' };
  }
  return { kind: 'armour' };
}

function renderSlotItem(pack: Pack, slot: PlayerSlot, entry: SlotItem, display: 'head' | 'thirdperson_lefthand' | 'thirdperson_righthand', warnings: Warning[]): ItemMesh {
  let mesh: ItemMesh;
  try {
    mesh = renderItem(pack, entry.item, { components: entry.components, display });
  } catch (e) {
    if (e instanceof RenderError) throw new RenderError(e.code, `${slot}: ${e.message}`);
    throw e;
  }
  warnings.push(...mesh.warnings.map((w) => ({ ...w, message: `${slot}: ${w.message}` })));
  return mesh;
}

function requireItem(pack: Pack, slot: PlayerSlot, item: string): void {
  const id = withNs(item);
  if (!ITEM_ID_RE.test(id) || id.includes('..') || !pack.read(assetPath(id, 'items', '.json'))) {
    throw new RenderError('UNKNOWN_ITEM', `${slot}: no item definition for ${id}`);
  }
}

export function renderPlayer(pack: Pack, options: PlayerOptions): PlayerMesh {
  const warnings: Warning[] = [];
  const images = new Map<string, RGBAImage>();
  const pending: { name: string; bone: Bone; quads: Quad[]; glint: boolean }[] = [];

  const { image: skinImage, legacy } = normalizeSkin(options.skin.image);
  const slim = options.skin.slim && !legacy;
  images.set(SKIN_TEXTURE, skinImage);
  const skinRef = { id: SKIN_TEXTURE, width: 64, height: skinImage.height };
  for (const part of skinParts(slim, legacy)) {
    pending.push({ name: part.name, bone: part.bone, quads: boxQuads(part.box, skinRef), glint: false });
  }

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

  const held: HeldItem[] = [];
  for (const slot of ARMOR_SLOTS) {
    const entry = options.slots[slot];
    if (!entry) continue;
    requireItem(pack, slot, entry.item);
    if (slot === 'helmet') {
      const head = helmetKind(pack, entry);
      if (head.kind === 'special') {
        warnings.push(...head.warnings.map((w) => ({ ...w, message: `helmet: ${w.message}` })));
        continue;
      }
      if (head.kind === 'skull') {
        warnings.push(...head.parts.warnings.map((w) => ({ ...w, message: `helmet: ${w.message}` })));
        const quads = head.parts.solids.flat();
        for (const id of new Set(quads.map((q) => q.texture))) texture(id); // into the atlas (a missing one warns)
        pending.push({ name: 'helmet:skull:head', bone: 'head', quads, glint: false });
        continue;
      }
      if (head.kind === 'head_item') {
        const mesh = renderSlotItem(pack, slot, entry, 'head', warnings);
        held.push({ slot, bone: 'head', matrix: headItemMatrix(mesh.display.head), mesh });
        continue;
      }
    }
    const { assetId, warning } = resolveEquipment(pack, entry.item, slot, entry.components);
    if (warning) warnings.push({ code: 'NOT_EQUIPPABLE', message: `${slot}: ${warning}` });
    if (!assetId) continue;
    if (!equipmentExists(pack, assetId)) {
      warnings.push({ code: 'NOT_EQUIPPABLE', message: `${slot}: equipment asset ${assetId} not found` });
      continue;
    }
    pending.push(...armourSlotParts(pack, slot, assetId, entry.components, images, texture, warnings));
  }

  for (const slot of ['mainhand', 'offhand'] as const) {
    const entry = options.slots[slot];
    if (!entry) continue;
    const left = slot === 'offhand';
    const mesh = renderSlotItem(pack, slot, entry, left ? 'thirdperson_lefthand' : 'thirdperson_righthand', warnings);
    held.push({ slot, bone: left ? 'arm_l' : 'arm_r', matrix: heldItemMatrix(left, handTransform(mesh.display, left), slim), mesh });
  }

  // Parts overlap like in Minecraft (armour arms over the armour body, legs over each other, sleeves over the
  // jacket…) with coplanar faces; resolve them across all parts in draw order so the later part wins, as it does
  // in game, instead of z-fighting.
  const separated = separateCoplanar(pending.map((p) => p.quads));
  const resolved = pending.map((p, i) => ({ ...p, quads: separated[i] }));

  const atlas = buildAtlas(images);
  const pivots = bonePivots(slim);
  return {
    parts: resolved.map((p) => ({ name: p.name, bone: p.bone, pivot: pivots[p.bone], quads: toMeshQuads(p.quads, atlas), glint: p.glint })),
    held,
    atlas: { png: atlas.png, width: atlas.width, height: atlas.height },
    glintTexture: pack.read(assetPath('minecraft:misc/enchanted_glint_item', 'textures', '.png')),
    slim,
    warnings,
  };
}

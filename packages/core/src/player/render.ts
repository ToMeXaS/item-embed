import type { Pack } from '../pack';
import type { Components } from '../components';
import type { MeshQuad, Vec3, Warning } from '../types';
import { RenderError } from '../errors';
import { assetPath, ITEM_ID_RE, stripNs, withNs } from '../ids';
import { loadTexture, type RGBAImage } from '../textures';
import { buildAtlas } from '../atlas';
import { separateCoplanar } from '../coplanar';
import { WHITE, type Quad } from '../geometry';
import { renderItem, toMeshQuads, type ItemMesh } from '../render';
import { evaluateItem } from '../evaluator';
import { ModelResolver } from '../resolver';
import { boxQuads } from './box';
import { normalizeSkin, SKIN_TEXTURE } from './skin';
import { armorPieces, bonePivots, skinParts, wingPieces, type ArmorSlot, type Bone, type PieceGeometry } from './model';
import { equipmentExists, equipmentLayers, hasEquipmentLayers, SLOT_LAYER_TYPES } from './equipment';
import { resolveEquipment } from './equippable';
import { trimLayer } from './trims';
import { handTransform, headItemMatrix, heldItemMatrix } from './held';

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
/** Trims sit a hair outside the armour layer so they never z-fight with it. */
const TRIM_INFLATE = 0.01;
/**
 * Humanoid, leggings and wings layers map UVs by the model's declared 64×32 texture size, whatever the image
 * resolution (HD packs, the 16×16 missing-texture checkerboard).
 */
const equipmentRef = (id: string) => ({ id, width: 64, height: 32 });

const hasGlint = (c: Components) => c.enchantment_glint_override ?? Object.keys(c.enchantments ?? {}).length > 0;

/**
 * What a helmet-slot item shows: an explicit `equippable` with an asset (or for another slot) → the armour path;
 * a special model (skulls, player heads) → nothing, with a warning; `equippable{slot:head}` without an asset
 * (carved pumpkin) or a 3D (elements) item model → the item model on the head; anything else → the armour path
 * (vanilla table, naming convention).
 */
function helmetKind(pack: Pack, entry: SlotItem): { kind: 'armour' | 'head_item' } | { kind: 'special'; warnings: Warning[] } {
  const eq = entry.components.equippable;
  if (eq && (eq.asset_id || stripNs(eq.slot) !== 'head')) return { kind: 'armour' };
  const { parts, warnings } = evaluateItem(pack, entry.item, { components: entry.components, display: 'head', use: 0 });
  if (parts.some((p) => p.kind === 'placeholder' && p.reason === 'special')) {
    return { kind: 'special', warnings: warnings.filter((w) => w.code === 'UNSUPPORTED_SPECIAL') };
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
    const glint = hasGlint(entry.components);
    for (const type of SLOT_LAYER_TYPES[slot]) {
      if (!hasEquipmentLayers(pack, assetId, type)) continue;
      const pieces: PieceGeometry[] = type === 'wings' ? wingPieces() : armorPieces(slot);
      equipmentLayers(pack, assetId, type, entry.components.dyed_color).forEach((layer, i) => {
        texture(layer.texture);
        const ref = equipmentRef(layer.texture);
        for (const piece of pieces) {
          pending.push({ name: `${slot}:${type}:${i}:${piece.bone}`, bone: piece.bone, quads: piece.quads(ref, layer.tint), glint });
        }
      });
      if (entry.components.trim && type !== 'wings') {
        const trim = trimLayer(pack, entry.components.trim, type, assetId, warnings);
        if (trim) {
          images.set(trim.id, trim.image);
          const ref = equipmentRef(trim.id);
          for (const piece of pieces) {
            pending.push({ name: `${slot}:trim:${piece.bone}`, bone: piece.bone, quads: piece.quads(ref, WHITE, TRIM_INFLATE), glint });
          }
        }
      }
    }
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

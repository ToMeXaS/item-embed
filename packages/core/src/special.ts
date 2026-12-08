import type { Vec3 } from './types';
import type { Quad } from './geometry';
import { WHITE } from './geometry';
import { stripNs, withNs } from './ids';
import { compose, multiply, rotationX, rotationY, rotationZ, scaling, transformPoint, translation, type Mat4 } from './player/mat4';
import ENTITY_MODELS from './entity-models.json';

/**
 * Minecraft's special item models (`"type": "minecraft:special"`): items drawn by an entity model the game builds
 * in code (chests, shulker boxes, beds, heads, shield, trident, conduit). The geometry is the game's own, baked
 * by scripts/entity-models.mjs; each renderer's placement is ported from its special renderer.
 */

interface BakedPolygon { v: number[][]; n: number[] }
interface BakedPart { pose: number[]; polygons: BakedPolygon[]; children: Record<string, BakedPart> }
interface BakedModel { texture: [number, number]; root: BakedPart }
const MODELS = (ENTITY_MODELS as unknown as { models: Record<string, BakedModel> }).models;

/** Part rotations a renderer sets before drawing (Minecraft's setupAnim), by part name, in radians. */
type PartOverrides = Record<string, { xRot?: number; yRot?: number; zRot?: number; y?: number }>;

export interface SpecialResult {
  /** One solid per model part, in item pixels (0–16 block space), in draw order. */
  solids: Quad[][];
}

const DEG = Math.PI / 180;
const T = translation, S = scaling;
const num = (v: unknown, fallback: number) => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);
/** `ns:path` → `ns:<prefix>/path`, the texture an entity material names (Minecraft's Sheets). */
const entityTexture = (prefix: string, id: unknown, fallback: string) => {
  const full = withNs(typeof id === 'string' && id ? id : fallback);
  const i = full.indexOf(':');
  return `${full.slice(0, i)}:${prefix}/${full.slice(i + 1)}`;
};

function det3(m: Mat4): number {
  return m[0] * (m[5] * m[10] - m[9] * m[6]) - m[4] * (m[1] * m[10] - m[9] * m[2]) + m[8] * (m[1] * m[6] - m[5] * m[2]);
}

/** Minecraft's ModelPart.translateAndRotate: offset (px → blocks), rotation Z·Y·X, then scale. */
function partMatrix(pose: number[], o: PartOverrides[string] | undefined): Mat4 {
  const [x, y0, z, xr0, yr0, zr0, sx, sy, sz] = pose;
  const y = o?.y ?? y0, xr = o?.xRot ?? xr0, yr = o?.yRot ?? yr0, zr = o?.zRot ?? zr0;
  let m = T(x / 16, y / 16, z / 16);
  if (xr || yr || zr) m = multiply(m, compose(rotationZ(zr), rotationY(yr), rotationX(xr)));
  if (sx !== 1 || sy !== 1 || sz !== 1) m = multiply(m, S(sx, sy, sz));
  return m;
}

/** A baked model's polygons, posed and placed by `transform` (blocks), as quads in item pixels. */
function modelSolids(name: string, transform: Mat4, texture: string, overrides: PartOverrides = {}, only?: string[]): Quad[][] {
  const model = MODELS[name];
  if (!model) throw new Error(`entity model ${name} missing from entity-models.json`);
  const solids: Quad[][] = [];
  const walk = (part: BakedPart, partName: string, parent: Mat4) => {
    const m = multiply(parent, partMatrix(part.pose, overrides[partName]));
    const mirrored = det3(m) < 0;
    const origin = transformPoint(m, [0, 0, 0]);
    const quads: Quad[] = part.polygons.map((poly) => {
      // Minecraft lists corners counter-clockwise seen from outside; ours run the other way (TL,TR,BR,BL)
      const corners = mirrored ? poly.v : [...poly.v].reverse();
      const n = transformPoint(m, poly.n).map((c, i) => c - origin[i]);
      const len = Math.hypot(n[0], n[1], n[2]) || 1;
      return {
        positions: corners.map((c) => transformPoint(m, [c[0] / 16, c[1] / 16, c[2] / 16]).map((v) => v * 16) as Vec3) as Quad['positions'],
        uvs: corners.map((c) => [c[3], c[4]]) as Quad['uvs'],
        normal: [n[0] / len, n[1] / len, n[2] / len],
        texture,
        tint: WHITE,
        shade: true,
      };
    });
    if (quads.length && (!only || only.includes(partName))) solids.push(quads);
    for (const [childName, child] of Object.entries(part.children)) walk(child, childName, m);
  };
  walk(model.root, '', transform);
  return solids;
}

const HEADS: Record<string, { model: string; texture: string; overrides?: PartOverrides }> = {
  skeleton: { model: 'skull_mob', texture: 'minecraft:entity/skeleton/skeleton' },
  wither_skeleton: { model: 'skull_mob', texture: 'minecraft:entity/skeleton/wither_skeleton' },
  creeper: { model: 'skull_mob', texture: 'minecraft:entity/creeper/creeper' },
  zombie: { model: 'skull_humanoid', texture: 'minecraft:entity/zombie/zombie' },
  // DragonHeadModel.setupAnim at animation 0: jaw xRot = (sin 0 + 1) · 0.2
  dragon: { model: 'dragon_head', texture: 'minecraft:entity/enderdragon/dragon', overrides: { jaw: { xRot: 0.2 } } },
  // PiglinHeadModel.setupAnim at animation 0: ears zRot = ∓(cos 0 + 2.5) · 0.2
  piglin: { model: 'piglin_head', texture: 'minecraft:entity/piglin/piglin', overrides: { left_ear: { zRot: -0.7 }, right_ear: { zRot: 0.7 } } },
};

/** Quads for a special model node, or undefined when its type is not supported (yet). */
export function specialSolids(node: Record<string, unknown>): SpecialResult | undefined {
  switch (stripNs(String(node.type ?? ''))) {
    case 'chest': {
      // ChestSpecialRenderer: the model as-is; ChestModel.setupAnim: lid xRot = −openness · π/2
      const openness = num(node.openness, 0);
      const lid = { xRot: -openness * Math.PI / 2 };
      return { solids: modelSolids('chest', T(0, 0, 0), entityTexture('entity/chest', node.texture, 'normal'), { lid, lock: lid }) };
    }
    case 'shulker_box': {
      // ShulkerBoxRenderer.prepareModel (orientation up): centre, 0.9995, flip, down a block; setupAnim opens the lid
      const openness = num(node.openness, 0);
      const m = compose(T(0.5, 0.5, 0.5), S(0.9995, 0.9995, 0.9995), S(1, -1, -1), T(0, -1, 0));
      return {
        solids: modelSolids('shulker_box', m, entityTexture('entity/shulker', node.texture, 'shulker'), {
          lid: { y: 24 - openness * 0.5 * 16, yRot: openness * 270 * DEG },
        }),
      };
    }
    case 'bed': {
      // BedRenderer.submitSpecial: head and foot facing south, each placed by preparePose
      const piece = (foot: boolean) => compose(T(0, 0.5625, foot ? -1 : 0), rotationX(90 * DEG), T(0.5, 0.5, 0.5), rotationZ(180 * DEG), T(-0.5, -0.5, -0.5));
      const texture = entityTexture('entity/bed', node.texture, 'white');
      return { solids: [...modelSolids('bed_head', piece(false), texture), ...modelSolids('bed_foot', piece(true), texture)] };
    }
    case 'head': {
      // SkullSpecialRenderer → SkullBlockRenderer.submitSkull(no facing, yRot 180): centre on the floor, flip
      const kind = String(node.kind ?? '');
      const head = HEADS[kind];
      if (!head) return undefined; // player heads (skins): not yet
      const texture = typeof node.texture === 'string' ? entityTexture('entity', node.texture, '') : head.texture;
      const overrides = { ...head.overrides, head: { yRot: 180 * DEG } };
      return { solids: modelSolids(head.model, compose(T(0.5, 0, 0.5), S(-1, -1, 1)), texture, overrides) };
    }
    case 'trident':
      return { solids: modelSolids('trident', S(1, -1, -1), 'minecraft:entity/trident') };
    case 'conduit':
      return { solids: modelSolids('conduit_shell', T(0.5, 0.5, 0.5), 'minecraft:entity/conduit/base') };
    case 'shield':
      // ShieldSpecialRenderer without banner patterns: the plain shield texture
      return { solids: modelSolids('shield', S(1, -1, -1), 'minecraft:entity/shield_base_nopattern') };
    default:
      return undefined;
  }
}

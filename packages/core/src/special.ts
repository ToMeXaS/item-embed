import type { Vec3, Warning } from './types';
import type { Components } from './components';
import { DYE_COLORS } from './colors';
import type { Quad } from './geometry';
import { WHITE } from './geometry';
import { stripNs, withNs } from './ids';
import { compose, multiply, rotationX, rotationY, rotationZ, scaling, transformPoint, translation, type Mat4 } from './player/mat4';
import ENTITY_MODELS from './entity-models.json';

/**
 * Minecraft's special item models (`"type": "minecraft:special"`): items drawn by an entity model the game builds
 * in code (chests, shulker boxes, banners, heads, shield, trident, conduit, pots, statues). The geometry is the game's own, baked
 * by scripts/entity-models.mjs; the item definition's transformation places it (26.x), and this file does only what the
 * game's special renderers still do in code (resting poses, textures, the shield and trident flip).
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
  warnings: Warning[];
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

/** Twice the area of a polygon's first triangle (model pixels): 0 for faces collapsed to a line. */
function polygonArea({ v }: BakedPolygon): number {
  const a = [v[1][0] - v[0][0], v[1][1] - v[0][1], v[1][2] - v[0][2]];
  const b = [v[2][0] - v[0][0], v[2][1] - v[0][1], v[2][2] - v[0][2]];
  return Math.hypot(a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]);
}

/** A baked model's polygons, posed and placed by `transform` (blocks), as quads in item pixels. */
export function modelSolids(name: string, transform: Mat4, texture: string, overrides: PartOverrides = {}, only?: string[], tint = WHITE): Quad[][] {
  const model = MODELS[name];
  if (!model) throw new Error(`entity model ${name} missing from entity-models.json`);
  const solids: Quad[][] = [];
  const walk = (part: BakedPart, partName: string, parent: Mat4) => {
    const m = multiply(parent, partMatrix(part.pose, overrides[partName]));
    const mirrored = det3(m) < 0;
    const origin = transformPoint(m, [0, 0, 0]);
    // Flat boxes (the decorated pot's 14×0×14 top and bottom) have side faces with no area: they draw nothing.
    const quads: Quad[] = part.polygons.filter((poly) => polygonArea(poly) > 1e-9).map((poly) => {
      // Minecraft lists corners counter-clockwise seen from outside; ours run the other way (TL,TR,BR,BL)
      const corners = mirrored ? poly.v : [...poly.v].reverse();
      const n = transformPoint(m, poly.n).map((c, i) => c - origin[i]);
      const len = Math.hypot(n[0], n[1], n[2]) || 1;
      return {
        positions: corners.map((c) => transformPoint(m, [c[0] / 16, c[1] / 16, c[2] / 16]).map((v) => v * 16) as Vec3) as Quad['positions'],
        uvs: corners.map((c) => [c[3], c[4]]) as Quad['uvs'],
        normal: [n[0] / len, n[1] / len, n[2] / len],
        texture,
        tint,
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

/**
 * The skull model a `head` or `player_head` special node draws: the model, its texture and its resting pose; undefined
 * for other types (and unknown kinds). PlayerHeadSpecialRenderer: the humanoid skull with the owner's skin; without one
 * (profiles are not resolved), the default (Steve).
 */
function headModel(node: Record<string, unknown>, components: Components, warnings: Warning[]): { model: string; texture: string; overrides?: PartOverrides } | undefined {
  switch (stripNs(String(node.type ?? ''))) {
    case 'head': {
      const head = HEADS[String(node.kind ?? '')];
      if (!head) return undefined;
      const texture = typeof node.texture === 'string' ? entityTexture('entity', node.texture, '') : head.texture;
      return { ...head, texture };
    }
    case 'player_head':
      if (components.profile) {
        warnings.push({ code: 'SKIN_FALLBACK', message: `player head skins are not resolved; showing the default skin${components.profile.name ? ` instead of ${components.profile.name}'s` : ''}` });
      }
      return { model: 'skull_humanoid', texture: 'minecraft:entity/player/wide/steve' };
    default:
      return undefined;
  }
}

/**
 * A skull worn on a player's head (CustomHeadLayer, 26.4): from the head bone, scaled 1.1875 and drawn as-is
 * (SkullBlockRenderer.submitSkull adds nothing). `toPlayer` maps the game's model space at the head bone (blocks,
 * y down, facing -z) into the player's; quads come out in the player's pixels. Undefined for special models that
 * aren't heads.
 */
export function wornHeadSolids(node: Record<string, unknown>, components: Components, toPlayer: Mat4): SpecialResult | undefined {
  const warnings: Warning[] = [];
  const head = headModel(node, components, warnings);
  if (!head) return undefined;
  return { solids: modelSolids(head.model, multiply(toPlayer, S(1.1875, 1.1875, 1.1875)), head.texture, head.overrides), warnings };
}

const dyeColor = (name: unknown, fallback = 'white') => DYE_COLORS[stripNs(String(name ?? fallback))] ?? DYE_COLORS[fallback];
const MAX_PATTERN_LAYERS = 16; // BannerRenderer.submitPatterns draws at most 16

/**
 * BannerRenderer.submitPatterns: the base layer in the base colour, then each pattern layer in its dye, on the
 * flag (banners) or plate (shields). `dir` is the pattern sheet: entity/banner or entity/shield.
 */
function patternLayers(model: string, m: Mat4, dir: string, base: number, patterns: Components['banner_patterns'], overrides?: PartOverrides, only?: string[]): Quad[][] {
  const layers = [{ texture: `minecraft:${dir}/base`, tint: base }];
  for (const p of (patterns ?? []).slice(0, MAX_PATTERN_LAYERS)) layers.push({ texture: entityTexture(dir, p.pattern, ''), tint: dyeColor(p.color) });
  return layers.flatMap((l) => modelSolids(model, m, l.texture, overrides, only, l.tint));
}

/** A sherd's pattern texture for a decorated pot side; anything else (bricks, nothing) shows the plain side. */
function potSide(item: string | undefined): string {
  const m = item && /^([^:]+):(.+)_pottery_sherd$/.exec(item);
  return m ? `${m[1]}:entity/decorated_pot/${m[2]}_pottery_pattern` : 'minecraft:entity/decorated_pot/decorated_pot_side';
}

const GOLEM_POSES: Record<string, string> = { standing: 'copper_golem', sitting: 'copper_golem_sitting', running: 'copper_golem_running', star: 'copper_golem_star' };

/**
 * Quads for a special model node, or undefined when its type is not supported (yet). Minecraft 26.x: a special
 * model's placement in the item comes from the item definition's `transformation` (applied by renderItem), so this
 * only does what the 26.x renderers still do in code: the model, its resting pose, its textures, and the flip the
 * shield and trident renderers keep.
 */
export function specialSolids(node: Record<string, unknown>, components: Components = {}): SpecialResult | undefined {
  const warnings: Warning[] = [];
  const done = (solids: Quad[][]): SpecialResult => ({ solids, warnings });
  const none = T(0, 0, 0);
  switch (stripNs(String(node.type ?? ''))) {
    case 'chest': {
      // ChestSpecialRenderer: the model as-is; ChestModel.setupAnim: lid xRot = −openness · π/2
      const openness = num(node.openness, 0);
      const lid = { xRot: -openness * Math.PI / 2 };
      return done(modelSolids('chest', none, entityTexture('entity/chest', node.texture, 'normal'), { lid, lock: lid }));
    }
    case 'shulker_box': {
      // ShulkerBoxRenderer.submit: no placement of its own; setupAnim opens the lid
      const openness = num(node.openness, 0);
      return done(modelSolids('shulker_box', none, entityTexture('entity/shulker', node.texture, 'shulker'), {
        lid: { y: 24 - openness * 0.5 * 16, yRot: openness * 270 * DEG },
      }));
    }
    case 'head':
    case 'player_head': {
      // SkullBlockRenderer.submitSkull: the model at its resting pose (dragon jaw, piglin ears), no turn of its own
      const head = headModel(node, components, warnings);
      if (!head) return undefined;
      return done(modelSolids(head.model, none, head.texture, head.overrides));
    }
    case 'banner': {
      // BannerRenderer.submitBanner: pole and bar in wood, then the flag's layers.
      // BannerFlagModel.setupAnim at time 0: xRot = (−0.0125 + 0.01 · cos 0) · π
      const flag = { flag: { xRot: (-0.0125 + 0.01) * Math.PI } };
      return done([
        ...modelSolids('banner_standing', none, 'minecraft:entity/banner/banner_base'),
        ...patternLayers('banner_flag_standing', none, 'entity/banner', dyeColor(node.color), components.banner_patterns, flag),
      ]);
    }
    case 'shield': {
      // ShieldSpecialRenderer: flipped; with patterns (or a base colour) the patterned base, else the plain shield
      const m = S(1, -1, -1);
      const patterned = (components.banner_patterns?.length ?? 0) > 0 || components.base_color !== undefined;
      const base = patterned ? 'minecraft:entity/shield/shield_base' : 'minecraft:entity/shield/shield_base_nopattern';
      const handle = modelSolids('shield', m, base, {}, ['handle']);
      const plate = modelSolids('shield', m, base, {}, ['plate']);
      if (!patterned) return done([...handle, ...plate]);
      return done([...handle, ...plate, ...patternLayers('shield', m, 'entity/shield', dyeColor(components.base_color), components.banner_patterns, {}, ['plate'])]);
    }
    case 'decorated_pot': {
      // DecoratedPotRenderer.submit: neck, top and bottom in the base texture; each side shows its sherd
      const [back, left, right, front] = components.pot_decorations ?? [];
      return done([
        ...modelSolids('decorated_pot_base', none, 'minecraft:entity/decorated_pot/decorated_pot_base'),
        ...modelSolids('decorated_pot_sides', none, potSide(front), {}, ['front']),
        ...modelSolids('decorated_pot_sides', none, potSide(back), {}, ['back']),
        ...modelSolids('decorated_pot_sides', none, potSide(left), {}, ['left']),
        ...modelSolids('decorated_pot_sides', none, potSide(right), {}, ['right']),
      ]);
    }
    case 'copper_golem_statue': {
      // CopperGolemStatueSpecialRenderer: the pose's body layer; CopperGolemStatueModel.setupAnim: root y 0, rolled over
      const model = GOLEM_POSES[String(node.pose ?? 'standing')] ?? GOLEM_POSES.standing;
      const path = typeof node.texture === 'string' ? withNs(node.texture).replace(/:textures\//, ':').replace(/\.png$/, '') : 'minecraft:entity/copper_golem/copper_golem';
      return done(modelSolids(model, none, path, { '': { y: 0, zRot: Math.PI } }));
    }
    case 'trident':
      // TridentSpecialRenderer: flipped
      return done(modelSolids('trident', S(1, -1, -1), 'minecraft:entity/trident/trident'));
    case 'conduit':
      return done(modelSolids('conduit_shell', none, 'minecraft:entity/conduit/base'));
    default:
      return undefined;
  }
}

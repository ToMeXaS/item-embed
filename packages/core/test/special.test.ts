import { describe, it, expect } from 'vitest';
import { renderItem, type ItemMesh } from '../src/render';
import { itemIcon } from '../src/icon';
import type { MeshQuad } from '../src/types';
import { fixturePack, makePng } from './helpers';
import { hasVanilla, vanillaPack } from './vanilla';

const A = 'assets/minecraft/';
/** A special item; 26.x places the model with the item definition's transformation (values as in vanilla 26.3 and 26.4). */
const special = (model: Record<string, unknown>, base: string, transformation?: Record<string, unknown>) => ({
  model: { type: 'minecraft:special', base, model, ...(transformation ? { transformation } : {}) },
});
const SHULKER_T = { left_rotation: [1, 0, 0, 0], scale: [0.9995, 0.9995, 0.9995], translation: [0.5, 1.4995, 0.5] };
const HEAD_T = { left_rotation: [1, 0, 0, 0], translation: [0.5, 0, 0.5] };
const BANNER_T = { scale: [0.6666667, -0.6666667, -0.6666667], translation: [0.5, 0, 0.5] };
const GUI = { rotation: [30, 45, 0], translation: [0, 0, 0], scale: [0.625, 0.625, 0.625] };
const tex = (w: number, h: number) => makePng(w, h, () => [150, 100, 50, 255]);
const pack = fixturePack({
  [`${A}items/chest.json`]: special({ type: 'minecraft:chest', texture: 'minecraft:normal' }, 'minecraft:item/chest'),
  [`${A}models/item/chest.json`]: { textures: { particle: 'block/oak_planks' }, display: { gui: GUI } },
  [`${A}textures/entity/chest/normal.png`]: tex(64, 64),
  [`${A}items/red_shulker_box.json`]: special({ type: 'minecraft:shulker_box', texture: 'minecraft:shulker_red' }, 'minecraft:item/shulker', SHULKER_T),
  [`${A}models/item/shulker.json`]: { display: { gui: GUI } },
  [`${A}textures/entity/shulker/shulker_red.png`]: tex(64, 64),
  [`${A}items/skeleton_skull.json`]: special({ type: 'minecraft:head', kind: 'skeleton' }, 'minecraft:item/skull', HEAD_T),
  [`${A}models/item/skull.json`]: { display: { gui: GUI } },
  [`${A}textures/entity/skeleton/skeleton.png`]: tex(64, 32),
  [`${A}items/mystery.json`]: special({ type: 'minecraft:mystery' }, 'minecraft:item/skull'),
  [`${A}textures/entity/banner/banner_base.png`]: tex(64, 64),
  [`${A}textures/entity/banner/base.png`]: tex(64, 64),
  [`${A}textures/entity/banner/creeper.png`]: tex(64, 64),
  [`${A}textures/entity/shield/shield_base.png`]: tex(64, 64),
  [`${A}textures/entity/shield/shield_base_nopattern.png`]: tex(64, 64),
  [`${A}textures/entity/shield/base.png`]: tex(64, 64),
  [`${A}textures/entity/shield/creeper.png`]: tex(64, 64),
  [`${A}textures/entity/decorated_pot/decorated_pot_base.png`]: tex(64, 64),
  [`${A}textures/entity/decorated_pot/decorated_pot_side.png`]: tex(64, 64),
  [`${A}textures/entity/decorated_pot/angler_pottery_pattern.png`]: tex(64, 64),
  [`${A}textures/entity/player/wide/steve.png`]: tex(64, 64),
  [`${A}textures/entity/copper_golem/copper_golem.png`]: tex(64, 64),
  [`${A}items/red_banner.json`]: special({ type: 'minecraft:banner', color: 'red' }, 'minecraft:item/skull', BANNER_T),
  [`${A}items/shield.json`]: special({ type: 'minecraft:shield' }, 'minecraft:item/skull'),
  [`${A}items/decorated_pot.json`]: special({ type: 'minecraft:decorated_pot' }, 'minecraft:item/skull'),
  [`${A}items/player_head.json`]: special({ type: 'minecraft:player_head' }, 'minecraft:item/skull', HEAD_T),
  [`${A}items/copper_golem_statue.json`]: special({ type: 'minecraft:copper_golem_statue', pose: 'sitting', texture: 'minecraft:textures/entity/copper_golem/copper_golem.png' }, 'minecraft:item/skull', { scale: [1, -1, -1], translation: [0.5, 1.5, 0.5] }),
});

function bounds(m: ItemMesh) {
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (const q of m.quads) for (let i = 0; i < 12; i++) {
    min[i % 3] = Math.min(min[i % 3], q.positions[i]);
    max[i % 3] = Math.max(max[i % 3], q.positions[i]);
  }
  return { min: min.map((v) => +v.toFixed(3)), max: max.map((v) => +v.toFixed(3)) };
}
/** Our corner order is TL,TR,BR,BL seen from outside: (p1−p0)×(p3−p0) points against the normal. */
function facesOutward(q: MeshQuad): boolean {
  const p = (i: number) => q.positions.slice(i * 3, i * 3 + 3);
  const a = p(1).map((v, i) => v - p(0)[i]), b = p(3).map((v, i) => v - p(0)[i]);
  const c = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  return c[0] * q.normal[0] + c[1] * q.normal[1] + c[2] * q.normal[2] < 0;
}

describe('special models (entity-model items)', () => {
  it('chest: bottom, lid and lock from the game model, in block space, with its entity texture', () => {
    const m = renderItem(pack, 'chest');
    expect(m.warnings).toEqual([]);
    expect(m.quads).toHaveLength(18);
    // 14×14 footprint, 14px high; the lock pokes out 1px in front (coplanar separation may grow parts by 0.01px)
    const b = bounds(m);
    [1, 0, 1].forEach((v, a) => expect(Math.abs(b.min[a] - v)).toBeLessThan(0.02));
    [15, 14, 16].forEach((v, a) => expect(Math.abs(b.max[a] - v)).toBeLessThan(0.02));
    expect(m.quads.every(facesOutward)).toBe(true);
    expect(m.resolvedModels).toEqual(['minecraft:item/chest']);
    expect(m.display.gui).toEqual(GUI); // display from the special model's base model
  });

  it('shulker box: base and lid fill the block (Minecraft scales them by 0.9995)', () => {
    const m = renderItem(pack, 'red_shulker_box');
    expect(m.warnings).toEqual([]);
    expect(m.quads).toHaveLength(12);
    const b = bounds(m);
    for (let a = 0; a < 3; a++) {
      expect(Math.abs(b.min[a] - 0.004)).toBeLessThan(0.02);
      expect(Math.abs(b.max[a] - 15.996)).toBeLessThan(0.02);
    }
    expect(m.quads.every(facesOutward)).toBe(true);
  });

  it('mob head: an 8px cube centred on the block floor', () => {
    const m = renderItem(pack, 'skeleton_skull');
    expect(m.warnings).toEqual([]);
    expect(bounds(m)).toEqual({ min: [4, 0, 4], max: [12, 8, 12] });
  });

  it('special types not supported yet keep the placeholder and say so', () => {
    expect(renderItem(pack, 'mystery').warnings.map((w) => w.code)).toEqual(['UNSUPPORTED_SPECIAL']);
  });

  it('special items get 3D inventory icons', () => {
    const icon = itemIcon(pack, 'chest', {}, { size: 32 });
    expect(icon.data[(16 * 32 + 16) * 4 + 3]).toBe(255);
    expect(icon.data[3]).toBe(0);
  });
});

const textures = (m: ItemMesh) => [...new Set(m.quads.map((q) => q.tint.toString(16)))];
describe('special models with layers (banners, shield patterns, pots, player heads, statues)', () => {
  it('banner: pole and bar, the flag in its base colour, then each pattern layer in its dye colour', () => {
    const plain = renderItem(pack, 'red_banner');
    expect(plain.warnings).toEqual([]);
    expect(textures(plain)).toEqual(expect.arrayContaining(['ffffff', 'b02e26'])); // wood untinted, flag red
    const m = renderItem(pack, 'red_banner', { components: { banner_patterns: [{ pattern: 'minecraft:creeper', color: 'black' }] } });
    expect(m.quads.length).toBe(plain.quads.length + 6); // one more flag layer
    expect(textures(m)).toContain('1d1d21');
    expect(m.quads.every(facesOutward)).toBe(true);
  });

  it('shield: with patterns it uses the base colour and pattern layers', () => {
    const plain = renderItem(pack, 'shield');
    const m = renderItem(pack, 'shield', { components: { base_color: 'blue', banner_patterns: [{ pattern: 'minecraft:creeper', color: 'black' }] } });
    expect(m.warnings).toEqual([]);
    expect(m.quads.length).toBe(plain.quads.length + 12); // base layer + one pattern over the plate
    expect(textures(m)).toEqual(expect.arrayContaining(['3c44aa', '1d1d21']));
  });

  it('decorated pot: neck, top, bottom and four sides', () => {
    const m = renderItem(pack, 'decorated_pot', { components: { pot_decorations: ['minecraft:brick', 'minecraft:angler_pottery_sherd'] } });
    expect(m.warnings).toEqual([]);
    expect(m.quads.length).toBeGreaterThanOrEqual(12);
    expect(m.quads.every(facesOutward)).toBe(true);
  });

  it('player head: the humanoid head with the default skin; a named profile is noted, not resolved', () => {
    const m = renderItem(pack, 'player_head');
    expect(m.warnings).toEqual([]);
    expect(m.quads).toHaveLength(12); // head + hat layer
    const named = renderItem(pack, 'player_head', { components: { profile: { name: 'Notch' } } });
    expect(named.warnings.map((w) => w.code)).toEqual(['SKIN_FALLBACK']);
  });

  it('copper golem statue: the posed golem standing on the block', () => {
    const m = renderItem(pack, 'copper_golem_statue');
    expect(m.warnings).toEqual([]);
    expect(m.quads.length).toBeGreaterThan(12);
    expect(m.quads.every(facesOutward)).toBe(true);
    expect(bounds(m).min[1]).toBeGreaterThanOrEqual(-0.05);
  });
});

describe.skipIf(!hasVanilla)('special models (vanilla)', () => {
  it('every vanilla special item renders, with no placeholder left', () => {
    const v = vanillaPack();
    const ids = v.list('assets/minecraft/items/').map((p) => p.slice('assets/minecraft/items/'.length, -'.json'.length));
    const unsupported = ids.filter((id) => renderItem(v, id).warnings.some((w) => w.code === 'UNSUPPORTED_SPECIAL'));
    expect(unsupported).toEqual([]);
  });

  it('chests, shulker boxes, beds, heads, trident, conduit and shield render without warnings', () => {
    const v = vanillaPack();
    for (const id of ['chest', 'trapped_chest', 'ender_chest', 'oxidized_copper_chest', 'shulker_box', 'lime_shulker_box', 'cyan_bed',
      'skeleton_skull', 'wither_skeleton_skull', 'zombie_head', 'creeper_head', 'piglin_head', 'dragon_head', 'trident', 'conduit', 'shield']) {
      const m = renderItem(v, id);
      expect(m.warnings, id).toEqual([]);
      expect(m.quads.length, id).toBeGreaterThanOrEqual(6);
    }
  });
});

import ENTITY_MODELS from '../src/entity-models.json';
it('has the vehicle and entity models 3D forms need', () => {
  const names = Object.keys((ENTITY_MODELS as { models: object }).models);
  for (const n of ['boat', 'chest_boat', 'raft', 'chest_raft', 'minecart', 'armor_stand', 'end_crystal']) expect(names).toContain(n);
});

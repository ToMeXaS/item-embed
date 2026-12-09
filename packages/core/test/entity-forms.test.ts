import { describe, it, expect } from 'vitest';
import { hasVanilla, vanillaPack } from './vanilla';
import { entityFormOf, entitySolids } from '../src/entity-forms';
import { fixturePack } from './helpers';
import { loadTexture } from '../src/textures';
import type { Warning } from '../src/types';

const WOODS = ['oak', 'spruce', 'birch', 'jungle', 'acacia', 'dark_oak', 'mangrove', 'cherry', 'pale_oak'];

describe('entityFormOf', () => {
  it('maps boats, rafts, minecarts and entities', () => {
    for (const w of WOODS) {
      expect(entityFormOf(`${w}_boat`)).toMatchObject({ kind: 'model', model: 'boat', texture: `minecraft:entity/boat/${w}` });
      expect(entityFormOf(`minecraft:${w}_chest_boat`)).toMatchObject({ model: 'chest_boat', texture: `minecraft:entity/chest_boat/${w}` });
    }
    expect(entityFormOf('bamboo_raft')).toMatchObject({ model: 'raft', texture: 'minecraft:entity/boat/bamboo' });
    expect(entityFormOf('hopper_minecart')).toMatchObject({ model: 'minecart', contents: { item: 'minecraft:hopper', offset: 1 } });
    expect(entityFormOf('chest_minecart')).toMatchObject({ contents: { item: 'minecraft:chest', offset: 8 } });
    expect(entityFormOf('tnt_minecart')).toMatchObject({ contents: { item: 'minecraft:tnt', offset: 6 } });
    expect(entityFormOf('item_frame')).toEqual({ kind: 'block_model', model: 'minecraft:block/item_frame' });
    expect(entityFormOf('painting')).toEqual({ kind: 'painting' });
    expect(entityFormOf('stone')).toBeUndefined();
  });
});

describe('painting UVs', () => {
  it('every face of a 4x3 painting stays inside its sprite', () => {
    const warnings: Warning[] = [];
    const out = entitySolids(fixturePack({}), entityFormOf('painting')!, { 'painting/variant': 'minecraft:skeleton' }, () => ({ width: 1, height: 1, data: new Uint8Array(4) }) as never, warnings).flat();
    expect(out.length).toBe(6);
    for (const q of out) for (const uv of q.uvs) for (const n of uv) { expect(n).toBeGreaterThanOrEqual(0); expect(n).toBeLessThanOrEqual(1); }
  });
});

describe.skipIf(!hasVanilla)('entitySolids (vanilla)', () => {
  const pack = vanillaPack();
  const solids = (id: string, components = {}) => {
    const warnings: Warning[] = [];
    const out = entitySolids(pack, entityFormOf(id)!, components, (t) => loadTexture(pack, t).image, warnings);
    return { quads: out.flat(), warnings };
  };
  const ys = (qs: { positions: number[][] }[]) => qs.flatMap((q) => q.positions.map((p) => p[1]));

  it('every vehicle and entity draws faces without warnings', () => {
    for (const id of ['oak_boat', 'oak_chest_boat', 'bamboo_raft', 'bamboo_chest_raft', 'minecart', 'chest_minecart', 'furnace_minecart', 'tnt_minecart', 'hopper_minecart', 'command_block_minecart', 'armor_stand', 'end_crystal', 'item_frame', 'glow_item_frame', 'painting']) {
      const { quads, warnings } = solids(id);
      expect(quads.length, id).toBeGreaterThan(0);
      expect(warnings, id).toEqual([]);
    }
  });

  it('minecarts stand upright with their block inside, above the floor', () => {
    const cart = solids('minecart').quads;
    const loaded = solids('furnace_minecart').quads;
    const block = loaded.filter((q) => !cart.some((c) => c.texture === q.texture));
    expect(Math.min(...ys(block))).toBeGreaterThan(Math.min(...ys(cart)));
  });

  it('every boat wood in the version has a boat form, including ones added after the list was written (poplar)', () => {
    const woods = pack.list('assets/minecraft/items/').map((p) => /items\/(.+)_chest_boat\.json$/.exec(p)?.[1]).filter((w): w is string => !!w && w !== 'bamboo');
    expect(woods).toContain('poplar');
    for (const w of woods) {
      expect(entityFormOf(`${w}_boat`), w).toMatchObject({ model: 'boat', texture: `minecraft:entity/boat/${w}` });
      expect(entityFormOf(`${w}_chest_boat`), w).toMatchObject({ model: 'chest_boat', texture: `minecraft:entity/chest_boat/${w}` });
      expect(solids(`${w}_boat`).warnings, w).toEqual([]);
    }
  });

  it('minecart contents are the placed block, not a flat item sprite (hopper)', () => {
    const cart = solids('minecart').quads;
    const block = solids('hopper_minecart').quads.filter((q) => !cart.some((c) => c.texture === q.texture));
    // the hopper block's own textures, and a real 3D shape (not one sprite plane)
    expect(new Set(block.map((q) => q.texture))).toContain('minecraft:block/hopper_outside');
    const normals = new Set(block.map((q) => q.normal.map(Math.round).join(',')));
    expect(normals.size).toBeGreaterThan(2);
  });

  it('paintings take their size from the variant', () => {
    const width = (qs: { positions: number[][] }[]) => Math.max(...qs.flatMap((q) => q.positions.map((p) => p[0]))) - Math.min(...qs.flatMap((q) => q.positions.map((p) => p[0])));
    expect(width(solids('painting').quads)).toBeCloseTo(16);
    expect(width(solids('painting', { 'painting/variant': 'minecraft:skeleton' }).quads)).toBeCloseTo(64);
  });

  it('the armor stand and end crystal are upright (base at the bottom)', () => {
    for (const id of ['armor_stand', 'end_crystal']) {
      const qs = solids(id).quads;
      const base = qs.filter((q) => q.normal[1] < -0.9); // downward faces
      expect(Math.min(...ys(base)), id).toBeCloseTo(Math.min(...ys(qs)), 0);
    }
  });
});

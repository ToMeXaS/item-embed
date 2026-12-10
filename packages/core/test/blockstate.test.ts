import { describe, it, expect } from 'vitest';
import { fixturePack, makePng } from './helpers';
import { hasVanilla, vanillaPack } from './vanilla';
import { ModelResolver } from '../src/resolver';
import { blockStateModels, blockSolids } from '../src/blockstate';

const A = 'assets/minecraft/';
const slab = (tex: string) => ({ textures: { all: tex }, elements: [{ from: [0, 0, 0], to: [16, 8, 16], faces: { up: { texture: '#all' }, north: { texture: '#all' } } }] });
const pack = fixturePack({
  [`${A}blockstates/door.json`]: { variants: {
    'facing=east,half=lower': { model: 'block/door_bottom', y: 90 },
    'facing=north,half=lower': { model: 'block/door_bottom' },
    'facing=north,half=upper': { model: 'block/door_top' },
  } },
  [`${A}blockstates/wire.json`]: { multipart: [
    { apply: { model: 'block/dot' } },
    { when: { north: 'side|up' }, apply: { model: 'block/n' } },
    { when: { OR: [{ east: 'side' }, { west: 'side' }] }, apply: { model: 'block/ew' } },
  ] },
  // 26.4 adds a z rotation (icicles pointing up are `z: 180`)
  [`${A}blockstates/spike.json`]: { variants: {
    'dir=up': { model: 'block/door_bottom', z: 180 },
    'dir=east': { model: 'block/door_bottom', z: 90 },
    'dir=xz': { model: 'block/door_bottom', x: 90, z: 90 },
  } },
  [`${A}blockstates/any.json`]: { variants: { '': [{ model: 'block/door_bottom' }, { model: 'block/door_top' }] } },
  [`${A}models/block/door_bottom.json`]: slab('block/t'),
  [`${A}models/block/door_top.json`]: slab('block/t'),
  [`${A}models/block/dot.json`]: slab('block/t'),
  [`${A}models/block/n.json`]: slab('block/t'),
  [`${A}models/block/ew.json`]: slab('block/t'),
  [`${A}textures/block/t.png`]: makePng(2, 2, () => [9, 9, 9, 255]),
});

describe('blockStateModels', () => {
  it('picks the variant whose properties all match', () => {
    expect(blockStateModels(pack, 'door', { facing: 'north', half: 'lower', open: 'false' })).toEqual([{ model: 'minecraft:block/door_bottom', x: 0, y: 0, z: 0, uvlock: false }]);
    expect(blockStateModels(pack, 'door', { facing: 'east', half: 'lower' })![0].y).toBe(90);
  });
  it('reads a variant\'s z rotation', () => {
    expect(blockStateModels(pack, 'spike', { dir: 'up' })![0].z).toBe(180);
  });
  it('takes the first of a weighted list and "" matches anything', () => {
    expect(blockStateModels(pack, 'any', { a: 'b' })!.map((m) => m.model)).toEqual(['minecraft:block/door_bottom']);
  });
  it('multipart: unconditional, value lists and OR', () => {
    expect(blockStateModels(pack, 'wire', { north: 'none', east: 'none', west: 'none' })!.map((m) => m.model)).toEqual(['minecraft:block/dot']);
    expect(blockStateModels(pack, 'wire', { north: 'up', east: 'side', west: 'none' })!.map((m) => m.model)).toEqual(['minecraft:block/dot', 'minecraft:block/n', 'minecraft:block/ew']);
  });
  it('is undefined without a blockstate file', () => {
    expect(blockStateModels(pack, 'nothing', {})).toBeUndefined();
  });
});

describe('blockSolids', () => {
  it('rotates a y:90 variant about the block centre', () => {
    const { solids } = blockSolids(pack, 'door', { facing: 'east', half: 'lower' }, new ModelResolver(pack));
    const north = solids.flat().find((q) => q.normal[1] === 0)!; // the face that was north
    expect(north.normal[0]).toBeCloseTo(1); // y:90 turns north to east
    expect(north.texture).toBe('minecraft:block/t');
  });
  /** The faces' directions after the variant's rotation (the slab has an up and a north face). */
  const normals = (dir: string) => blockSolids(pack, 'spike', { dir }, new ModelResolver(pack)).solids.flat()
    .map((q) => q.normal.map((c) => Math.round(c) + 0).join(',')).sort();
  it('z:180 turns a bottom slab upside down about the block centre', () => {
    const quads = blockSolids(pack, 'spike', { dir: 'up' }, new ModelResolver(pack)).solids.flat();
    const ys = quads.flatMap((q) => q.positions.map((p) => p[1]));
    expect(Math.min(...ys)).toBeCloseTo(8);
    expect(Math.max(...ys)).toBeCloseTo(16);
    expect(quads.some((q) => q.normal[1] < -0.99)).toBe(true); // the old up face now faces down
  });
  it('z:90 turns up to east, like the game\'s BLOCK_ROT_Z_90 (ROT_90_Z_NEG)', () => {
    expect(normals('east')).toEqual(['0,0,-1', '1,0,0']); // up → east, north stays
  });
  it('applies x before z, as Quadrant.fromXYZAngles does', () => {
    // x:90 sends up → north and north → down, then z:90 keeps north and sends down → west.
    // z first would give east and down instead.
    expect(normals('xz')).toEqual(['-1,0,0', '0,0,-1']);
  });
  it.skipIf(!hasVanilla)('vanilla: an icicle pointing up is the hanging one turned over (z: 180)', () => {
    const v = vanillaPack();
    // The tip is a full-height cross, so its extents don't change: its texture does. The texture's top row (v = 0)
    // sits at the top of a hanging tip (y = 16) and at the bottom of one pointing up.
    const heightOfTextureTop = (dir: string) => {
      const quads = blockSolids(v, 'icicle', { attached: 'false', thickness: 'tip', vertical_direction: dir }, new ModelResolver(v)).solids.flat();
      expect(quads.length).toBeGreaterThan(0);
      return quads.flatMap((q) => q.positions.filter((_, i) => q.uvs[i][1] === 0).map((p) => Math.round(p[1])));
    };
    expect(new Set(heightOfTextureTop('down'))).toEqual(new Set([16]));
    expect(new Set(heightOfTextureTop('up'))).toEqual(new Set([0]));
  });
  it('lifts by yOffset (a tall block\'s upper half)', () => {
    const { solids } = blockSolids(pack, 'door', { facing: 'north', half: 'upper' }, new ModelResolver(pack), 16);
    expect(Math.min(...solids.flat().flatMap((q) => q.positions.map((p) => p[1])))).toBeCloseTo(16);
  });
});

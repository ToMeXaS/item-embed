import { describe, it, expect } from 'vitest';
import { fixturePack, makePng } from './helpers';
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
    expect(blockStateModels(pack, 'door', { facing: 'north', half: 'lower', open: 'false' })).toEqual([{ model: 'minecraft:block/door_bottom', x: 0, y: 0, uvlock: false }]);
    expect(blockStateModels(pack, 'door', { facing: 'east', half: 'lower' })![0].y).toBe(90);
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
  it('lifts by yOffset (a tall block\'s upper half)', () => {
    const { solids } = blockSolids(pack, 'door', { facing: 'north', half: 'upper' }, new ModelResolver(pack), 16);
    expect(Math.min(...solids.flat().flatMap((q) => q.positions.map((p) => p[1])))).toBeCloseTo(16);
  });
});

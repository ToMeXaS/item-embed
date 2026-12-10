import { describe, it, expect } from 'vitest';
import { fixturePack, makePng } from '../helpers';
import { ModelResolver } from '../../src/resolver';
import { blockShape } from '../../src/scene/shapes';
import type { RGBAImage } from '../../src/textures';

const A = 'assets/minecraft/';
const cube = (tex: string) => ({ textures: { all: tex }, elements: [{ from: [0, 0, 0], to: [16, 16, 16], faces: Object.fromEntries(['down', 'up', 'north', 'south', 'west', 'east'].map((f) => [f, { texture: '#all' }])) }] });
const pack = fixturePack({
  [`${A}blockstates/stone.json`]: { variants: { '': { model: 'block/stone' } } },
  [`${A}models/block/stone.json`]: cube('block/stone'),
  [`${A}textures/block/stone.png`]: makePng(2, 2, () => [120, 120, 120, 255]),
  [`${A}blockstates/glass.json`]: { variants: { '': { model: 'block/glass' } } },
  [`${A}models/block/glass.json`]: cube('block/glass'),
  [`${A}textures/block/glass.png`]: makePng(2, 2, (x) => (x === 0 ? [255, 255, 255, 255] : [0, 0, 0, 0])),
  [`${A}blockstates/slab.json`]: { variants: { 'type=bottom': { model: 'block/slab' } } },
  [`${A}models/block/slab.json`]: { textures: { all: 'block/stone' }, elements: [{ from: [0, 0, 0], to: [16, 8, 16], faces: { down: { texture: '#all' }, up: { texture: '#all' }, north: { texture: '#all' } } }] },
  // the south half of a block; facing=east turns it 90° clockwise seen from above, so the full face moves to the west
  [`${A}blockstates/half.json`]: { variants: { 'facing=south': { model: 'block/half' }, 'facing=east': { model: 'block/half', y: 90 } } },
  [`${A}models/block/half.json`]: { textures: { all: 'block/stone' }, elements: [{ from: [0, 0, 8], to: [16, 16, 16], faces: { south: { texture: '#all' }, north: { texture: '#all' } } }] },
});
const shape = (name: string, props: Record<string, string> = {}) =>
  blockShape(pack, { name: `minecraft:${name}`, props }, new ModelResolver(pack), new Map<string, RGBAImage>());

describe('blockShape', () => {
  it('a full opaque cube covers every side opaquely; each quad lies on its side', () => {
    const s = shape('stone')!;
    expect(s.quads).toHaveLength(6);
    expect(Object.values(s.covers)).toEqual(['opaque', 'opaque', 'opaque', 'opaque', 'opaque', 'opaque']);
    expect(new Set(s.sides)).toEqual(new Set(['down', 'up', 'north', 'south', 'west', 'east']));
  });

  it('a see-through cube covers its sides, but not opaquely', () => {
    expect(shape('glass')!.covers.north).toBe('any');
  });

  it('a slab covers only its bottom; its top face is inside the block', () => {
    const s = shape('slab', { type: 'bottom' })!;
    expect(s.covers).toMatchObject({ down: 'opaque', up: 'none', north: 'none' });
    expect(s.sides).toEqual(['down', undefined, 'north']);
  });

  it('works on the rotated quads: a turned half block covers the side it now faces', () => {
    expect(shape('half', { facing: 'south' })!.covers).toMatchObject({ south: 'opaque', west: 'none' });
    expect(shape('half', { facing: 'east' })!.covers).toMatchObject({ west: 'opaque', south: 'none', east: 'none' });
  });

  it('is undefined when the pack has no blockstate', () => {
    expect(shape('ghost')).toBeUndefined();
  });
});

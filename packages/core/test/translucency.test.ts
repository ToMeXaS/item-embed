import { describe, it, expect } from 'vitest';
import { ModelResolver } from '../src/resolver';
import { renderItem } from '../src/render';
import { rasterize } from '../src/raster';
import type { MeshQuad, Transform } from '../src/types';
import { fixturePack, makePng } from './helpers';
import { hasVanilla, vanillaPack } from './vanilla';

const A = 'assets/minecraft/';
const cube = (tex: string) => ({
  textures: { all: tex },
  elements: [{ from: [0, 0, 0], to: [16, 16, 16], faces: Object.fromEntries(['down', 'up', 'north', 'south', 'west', 'east'].map((f) => [f, { texture: '#all' }])) }],
});
const pack = fixturePack({
  // heavy_core style: a face texture written without '#' is still a slot reference
  [`${A}models/block/core.json`]: { textures: { all: 'block/core' }, elements: [{ from: [0, 0, 0], to: [16, 16, 16], faces: { north: { texture: 'all' } } }] },
  [`${A}textures/block/core.png`]: makePng(2, 2, () => [90, 90, 90, 255]),
  [`${A}items/glass.json`]: { model: { type: 'minecraft:model', model: 'block/glass' } },
  [`${A}models/block/glass.json`]: cube('block/glass'),
  [`${A}textures/block/glass.png`]: makePng(2, 2, () => [255, 0, 0, 128]), // stained-glass-like: half transparent
  [`${A}items/stone.json`]: { model: { type: 'minecraft:model', model: 'block/stone' } },
  [`${A}models/block/stone.json`]: cube('block/stone'),
  [`${A}textures/block/stone.png`]: makePng(2, 2, (x) => (x === 0 ? [100, 100, 100, 255] : [0, 0, 0, 0])), // cutout
  // Nexo's invisible GUI buttons: every texel below the cutout (alpha 3/255)
  [`${A}items/ghost.json`]: { model: { type: 'minecraft:model', model: 'block/ghost' } },
  [`${A}models/block/ghost.json`]: cube('block/ghost'),
  [`${A}textures/block/ghost.png`]: makePng(2, 2, () => [255, 255, 255, 3]),
  [`${A}items/ghost_flat.json`]: { model: { type: 'minecraft:model', model: 'item/ghost_flat' } },
  [`${A}models/item/ghost_flat.json`]: { parent: 'builtin/generated', textures: { layer0: 'block/ghost' } },
});

describe('face texture references', () => {
  it("treats a face texture without '#' as a slot reference, as Minecraft does", () => {
    const model = new ModelResolver(pack).resolve('block/core')!;
    expect(model.elements[0].faces.north!.texture).toBe('minecraft:block/core');
  });
});

describe('translucency', () => {
  it('marks quads whose texture is partly transparent as translucent (cutout and opaque ones are not)', () => {
    expect(renderItem(pack, 'glass').quads.every((q) => q.translucent === true)).toBe(true);
    expect(renderItem(pack, 'stone').quads.some((q) => 'translucent' in q)).toBe(false);
  });

  it('drops faces whose whole texture is below the cutout: Minecraft draws nothing for them', () => {
    expect(renderItem(pack, 'ghost').quads).toEqual([]);
    expect(renderItem(pack, 'ghost_flat').quads).toEqual([]);
    expect(renderItem(pack, 'stone').quads.length).toBeGreaterThan(0);
  });

  it('the rasterizer blends translucent faces over what is behind them, whatever the draw order', () => {
    const atlas = { width: 2, height: 1, data: new Uint8Array([0, 0, 255, 255, 255, 0, 0, 128]) }; // blue | 50% red
    const quad = (z: number, u0: number, translucent: boolean): MeshQuad => ({
      positions: [0, 16, z, 16, 16, z, 16, 0, z, 0, 0, z],
      uvs: [u0 + 0.1, 0.1, u0 + 0.4, 0.1, u0 + 0.4, 0.9, u0 + 0.1, 0.9],
      normal: [0, 0, 1], tint: 0xffffff, shade: false, ...(translucent ? { translucent: true } : {}),
    });
    const NONE: Transform = { rotation: [0, 0, 0], translation: [0, 0, 0], scale: [1, 1, 1] };
    const back = quad(4, 0, false), glass = quad(12, 0.5, true);
    for (const quads of [[back, glass], [glass, back]]) {
      const img = rasterize({ quads, atlas, display: NONE, guiLight: 'front' }, 4);
      const [r, g, b, a] = img.data.subarray((2 * 4 + 2) * 4, (2 * 4 + 2) * 4 + 4);
      expect(a).toBe(255);
      expect(r).toBeGreaterThan(100); // red glass…
      expect(b).toBeGreaterThan(100); // …over blue
      expect(g).toBe(0);
    }
    // glass alone: partly transparent pixels in the icon
    const alone = rasterize({ quads: [glass], atlas, display: NONE, guiLight: 'front' }, 4);
    expect(alone.data[(2 * 4 + 2) * 4 + 3]).toBe(128);
  });
});

describe.skipIf(!hasVanilla)('translucency (vanilla)', () => {
  it('stained glass, ice and slime are translucent; stone and glass (cutout) are not', () => {
    const v = vanillaPack();
    for (const id of ['red_stained_glass', 'ice', 'slime_block', 'honey_block']) expect(renderItem(v, id).quads.some((q) => q.translucent), id).toBe(true);
    for (const id of ['stone', 'glass', 'oak_leaves']) expect(renderItem(v, id).quads.some((q) => q.translucent), id).toBe(false);
    expect(renderItem(v, 'heavy_core').warnings).toEqual([]);
  });
});

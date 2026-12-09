import { describe, it, expect } from 'vitest';
import { fixturePack, makePng } from './helpers';
import pngjs from 'pngjs';
import { hasVanilla, vanillaPack } from './vanilla';
import { form3dSource } from '../src/form3d-sources';
import { supportsForm3d } from '../src/form3d';
import { renderItem } from '../src/render';

describe.skipIf(!hasVanilla)('3D sources (vanilla)', () => {
  const pack = vanillaPack();
  it('picks armour, then entities, then flat-icon blocks; cube blocks have none', () => {
    expect(form3dSource(pack, 'diamond_chestplate')?.kind).toBe('armour');
    expect(form3dSource(pack, 'oak_boat')?.kind).toBe('entity');
    expect(form3dSource(pack, 'oak_door')).toMatchObject({ kind: 'block', block: 'minecraft:oak_door', tall: true });
    expect(form3dSource(pack, 'cauldron')?.kind).toBe('block');
    expect(form3dSource(pack, 'oak_sign')?.kind).toBe('block');
    expect(form3dSource(pack, 'stone')).toBeUndefined();
    expect(form3dSource(pack, 'chest')).toBeUndefined();
    expect(supportsForm3d(pack, 'oak_boat')).toBe(true);
  });
  it('leaves out blocks that look wrong as sprouts or flat wires', () => {
    for (const id of ['carrot', 'wheat_seeds', 'potato', 'sweet_berries', 'cocoa_beans', 'redstone', 'string']) expect(form3dSource(pack, id), id).toBeUndefined();
    expect(form3dSource(pack, 'oak_door')?.kind).toBe('block');
    expect(form3dSource(pack, 'cauldron')?.kind).toBe('block');
  });
  it('tints block faces with the item definition tints', () => {
    const tints = renderItem(pack, 'lily_pad', { form: '3d' }).quads.map((q) => q.tint);
    expect(tints.some((t) => t !== 0xffffff)).toBe(true);
  });
  it('furniture comes before everything when the manifest gives a placed form', () => {
    const placed = { components: '{item_model:"minecraft:oak_door"}', display: 'fixed' as const, scale: [1, 1, 1] as [number, number, number], translation: [0, 0, 0] as [number, number, number] };
    expect(form3dSource(pack, 'diamond_chestplate', {}, placed)?.kind).toBe('armour');
    expect(form3dSource(pack, 'stick', {}, placed)?.kind).toBe('furniture');
  });
  it('renders 3D forms with faces, block views and no warnings', () => {
    for (const id of ['oak_boat', 'oak_chest_boat', 'bamboo_raft', 'minecart', 'hopper_minecart', 'armor_stand', 'end_crystal', 'item_frame', 'painting', 'oak_door', 'oak_sign', 'oak_hanging_sign', 'cauldron', 'brewing_stand', 'cake', 'flower_pot', 'lantern', 'oak_sapling']) {
      const mesh = renderItem(pack, id, { form: '3d' });
      expect(mesh.quads.length, id).toBeGreaterThan(0);
      expect(mesh.warnings, id).toEqual([]);
      expect(mesh.display.gui?.rotation, id).toEqual([30, 225, 0]);
    }
  });
  it('a tall block stacks both halves (twice as tall as wide before fitting)', () => {
    const ys = renderItem(pack, 'oak_door', { form: '3d' }).quads.flatMap((q) => [q.positions[1], q.positions[4], q.positions[7], q.positions[10]]);
    expect(Math.max(...ys) - Math.min(...ys)).toBeCloseTo(16); // 32 tall, fitted to 16
  });
  it('cube blocks still warn NO_3D_FORM', () => {
    expect(renderItem(pack, 'stone', { form: '3d' }).warnings.map((w) => w.code)).toContain('NO_3D_FORM');
  });
});

describe('custom item_model', () => {
  it('does not get the vanilla boat or pot form from its base item', () => {
    const pack = fixturePack({});
    expect(form3dSource(pack, 'oak_boat', { item_model: 'nexo:custom' })).toBeUndefined();
    expect(form3dSource(pack, 'flower_pot', { item_model: 'nexo:custom' })).toBeUndefined();
    expect(form3dSource(pack, 'oak_boat', {})?.kind).toBe('entity');
    expect(form3dSource(pack, 'oak_boat', { item_model: 'minecraft:oak_boat' })?.kind).toBe('entity');
  });
});

describe('minecart contents', () => {
  it('a missing texture warns once', () => {
    const w = renderItem(fixturePack({
      'assets/minecraft/items/chest.json': { model: { type: 'minecraft:model', model: 'minecraft:item/chest' } },
      'assets/minecraft/models/item/chest.json': { textures: { all: 'minecraft:block/nope' }, elements: [{ from: [0, 0, 0], to: [16, 16, 16], faces: { north: { texture: '#all' } } }] },
    }), 'chest_minecart', { form: '3d' }).warnings.filter((x) => x.code === 'MISSING_TEXTURE').map((x) => x.message);
    expect(w.length).toBeGreaterThan(0);
    expect(new Set(w).size).toBe(w.length);
  });
});

describe('furniture render (fixture)', () => {
  const pack = fixturePack({
    'assets/minecraft/items/stick.json': { model: { type: 'minecraft:model', model: 'minecraft:item/stick' } },
    'assets/minecraft/models/item/stick.json': { parent: 'builtin/generated', textures: { layer0: 'minecraft:item/stick' } },
    'assets/minecraft/textures/item/stick.png': makePng(16, 16, () => [200, 0, 0, 255]),
    'assets/test/items/box.json': { model: { type: 'minecraft:model', model: 'test:item/box' } },
    'assets/test/models/item/box.json': {
      textures: { all: 'test:block/tex' },
      elements: [{ from: [0, 0, 0], to: [16, 4, 8], faces: Object.fromEntries(['north', 'south', 'east', 'west', 'up', 'down'].map((f) => [f, { texture: '#all' }])) }],
      display: { fixed: { rotation: [0, 90, 0], translation: [0, 0, 0], scale: [1, 1, 1] } },
    },
    'assets/test/textures/block/tex.png': makePng(16, 16, () => [12, 200, 34, 255]),
  });
  const extent = (m: ReturnType<typeof renderItem>) => {
    const ext = [0, 1, 2].map((a) => { const v = m.quads.flatMap((q) => [0, 1, 2, 3].map((i) => q.positions[i * 3 + a])); return Math.max(...v) - Math.min(...v); });
    return ext;
  };
  const placed = (display: 'fixed' | 'gui', scale: [number, number, number]) => ({ components: '{item_model:"test:box"}', display, scale, translation: [0, 0, 0] as [number, number, number] });

  it('uses the placed model, its non-uniform scale and its display transform', () => {
    // gui display: the model has none, so the box is x16 y4 z8; scale [2,1,1] -> x32 y4 z8, fitted (x0.5) to x16 y2 z4
    const plain = renderItem(pack, 'stick', { form: '3d', placed: placed('gui', [2, 1, 1]) });
    expect(plain.warnings).toEqual([]);
    const [x, y, z] = extent(plain);
    expect(x).toBeCloseTo(16); expect(y).toBeCloseTo(2); expect(z).toBeCloseTo(4);
    const atlas = pngjs.PNG.sync.read(Buffer.from(plain.atlas.png));
    const px = Array.from({ length: atlas.width * atlas.height }, (_, i) => atlas.data.slice(i * 4, i * 4 + 3).join(','));
    expect(px).toContain('12,200,34'); // the placed model's texture, not the base stick's
    expect(px).not.toContain('200,0,0');
    // fixed display turns the box 90 degrees about Y first: x8 y4 z16, then scale x2 -> x16 y4 z16
    const [fx, fy, fz] = extent(renderItem(pack, 'stick', { form: '3d', placed: placed('fixed', [2, 1, 1]) }));
    expect(fx).toBeCloseTo(fz); expect(fx / fy).toBeCloseTo(4);
  });
});

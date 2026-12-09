import { describe, it, expect } from 'vitest';
import { renderItem } from '../src/render';
import { decodePng } from '../src/textures';
import { fixturePack, makePng } from './helpers';
import { hasVanilla, vanillaPack } from './vanilla';

const A = 'assets/minecraft/';
const pack = fixturePack({
  [`${A}items/stick.json`]: { model: { type: 'minecraft:model', model: 'item/stick' } },
  [`${A}items/tinted.json`]: { model: { type: 'minecraft:model', model: 'item/stick', tints: [{ type: 'minecraft:dye', default: 0x00ff00 }] } },
  [`${A}items/block.json`]: { model: { type: 'minecraft:model', model: 'block/box' } },
  [`${A}items/head.json`]: { model: { type: 'minecraft:special', base: 'item/x', model: { type: 'minecraft:head' } } },
  [`${A}items/broken_geo.json`]: { model: { type: 'minecraft:model', model: 'block/broken_geo' } },
  [`${A}models/block/broken_geo.json`]: { textures: { all: 'block/box' }, elements: [{ from: [0, 'x', 0], to: [16, 16, 16], faces: { north: { texture: '#all' } } }, { from: [0, 0, 0], to: [16, 16, 16], faces: { south: { texture: '#all' } } }] },
  [`${A}items/plate.json`]: { model: { type: 'minecraft:model', model: 'block/plate' } },
  [`${A}models/block/plate.json`]: { textures: { t: 'block/box' }, elements: [{ from: [0, 0, 7], to: [16, 16, 9], faces: { south: { texture: '#t' } } }, { from: [3, 3, 7], to: [13, 13, 9], faces: { south: { texture: '#t' } } }] },
  [`${A}items/ghost.json`]: { model: { type: 'minecraft:model', model: 'item/ghost' } },
  [`${A}models/item/generated.json`]: { parent: 'builtin/generated', gui_light: 'front' },
  [`${A}models/item/stick.json`]: { parent: 'item/generated', textures: { layer0: 'item/stick' }, display: { gui: { scale: [2, 2, 2] } } },
  [`${A}models/block/box.json`]: { textures: { all: 'block/box' }, elements: [{ from: [0, 0, 0], to: [16, 16, 16], faces: { north: { texture: '#all' }, up: { texture: '#all', tintindex: 0 } } }] },
  [`${A}textures/item/stick.png`]: makePng(2, 2, (x, y) => (x === y ? [200, 100, 0, 255] : [0, 0, 0, 0])),
  [`${A}textures/misc/enchanted_glint_item.png`]: makePng(4, 4, () => [128, 0, 255, 255]),
});

describe('renderItem', () => {
  it('resolves coplanar overlapping faces the Minecraft way (later face raised, no z-fighting)', () => {
    const [first, later] = renderItem(pack, 'plate').quads;
    expect(first.positions[2]).toBe(9);
    expect(later.positions[2]).toBeCloseTo(9.01, 10);
  });

  it('renders a generated item into atlas-space quads', () => {
    const mesh = renderItem(pack, 'stick');
    expect(mesh.item).toBe('minecraft:stick');
    expect(mesh.resolvedModels).toEqual(['minecraft:item/stick']);
    expect(mesh.guiLight).toBe('front');
    expect(mesh.display.gui!.scale).toEqual([2, 2, 2]);
    expect(mesh.quads.length).toBe(2 + 8); // 2 diagonal pixels, each with 4 exposed edges
    for (const q of mesh.quads) {
      expect(q.positions).toHaveLength(12);
      expect(q.uvs).toHaveLength(8);
      expect(q.uvs.every((u) => u >= 0 && u <= 1)).toBe(true);
    }
    expect(decodePng(mesh.atlas.png).width).toBe(mesh.atlas.width);
    expect(mesh.warnings).toEqual([]);
    expect(mesh.glint).toBe(false);
    expect(mesh.glintTexture).toBeDefined();
  });

  it('applies tints per layer', () => {
    expect(new Set(renderItem(pack, 'tinted').quads.map((q) => q.tint))).toEqual(new Set([0x00ff00]));
    expect(new Set(renderItem(pack, 'tinted', { components: { dyed_color: 0xff0000 } }).quads.map((q) => q.tint))).toEqual(new Set([0xff0000]));
  });

  it('renders element models and reports missing textures', () => {
    const mesh = renderItem(pack, 'block');
    expect(mesh.quads).toHaveLength(2);
    expect(mesh.warnings).toEqual([{ code: 'MISSING_TEXTURE', message: 'missing texture minecraft:block/box' }]);
  });

  it('drops quads with non-finite geometry and warns (never ships NaN as invisible zeros)', () => {
    const mesh = renderItem(pack, 'broken_geo');
    expect(mesh.quads).toHaveLength(1);
    expect(mesh.quads.every((q) => [...q.positions, ...q.uvs, ...q.normal].every(Number.isFinite))).toBe(true);
    expect(mesh.warnings.map((w) => w.code)).toContain('INVALID_GEOMETRY');
  });

  it('glint from enchantments or override', () => {
    expect(renderItem(pack, 'stick', { components: { enchantments: { 'minecraft:sharpness': 1 } } }).glint).toBe(true);
    expect(renderItem(pack, 'stick', { components: { enchantments: { 'minecraft:sharpness': 1 }, enchantment_glint_override: false } }).glint).toBe(false);
    expect(renderItem(pack, 'stick', { components: { enchantment_glint_override: true } }).glint).toBe(true);
  });

  it('special and missing models render a placeholder cube with a warning', () => {
    const head = renderItem(pack, 'head');
    expect(head.quads).toHaveLength(6);
    expect(head.warnings.map((w) => w.code)).toEqual(['UNSUPPORTED_SPECIAL']);
    const ghost = renderItem(pack, 'ghost');
    expect(ghost.quads).toHaveLength(6);
    expect(ghost.warnings.map((w) => w.code)).toEqual(['MISSING_MODEL']);
  });
});

describe.skipIf(!hasVanilla)('renderItem vanilla sweep', () => {
  it('every vanilla item resolves; every non-special item has geometry', { timeout: 120_000 }, () => {
    const v = vanillaPack();
    const ids = v.list('assets/minecraft/items/').map((p) => `minecraft:${p.slice('assets/minecraft/items/'.length, -'.json'.length)}`);
    expect(ids.length).toBeGreaterThan(1000);
    const empty: string[] = [];
    for (const id of ids) {
      const mesh = renderItem(v, id);
      const special = mesh.warnings.some((w) => w.code === 'UNSUPPORTED_SPECIAL');
      if (!special && mesh.quads.length === 0) empty.push(id);
    }
    expect(empty.filter((id) => id !== 'minecraft:air')).toEqual([]);
  });
});

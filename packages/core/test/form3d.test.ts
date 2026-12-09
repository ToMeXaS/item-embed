import { describe, it, expect } from 'vitest';
import { armourSlotOf, supportsForm3d } from '../src/form3d';
import { form3dSource } from '../src/form3d-sources';
import { renderItem, type ItemMesh } from '../src/render';
import { itemIcon } from '../src/icon';
import { RenderError } from '../src/errors';
import { fixturePack, makePng } from './helpers';
import { hasVanilla, vanillaPack } from './vanilla';

const A = 'assets/';
const gen = (tex: string) => ({ parent: 'minecraft:item/generated', textures: { layer0: tex } });
const item = (model: string) => ({ model: { type: 'minecraft:model', model } });
/** 64×32 humanoid texture: the front of the body (u 20–28) and arms (u 44–48), v 20–32, red; the rest blue. */
const frontRed = makePng(64, 32, (x, y) => (y >= 20 && ((x >= 20 && x < 28) || (x >= 44 && x < 48)) ? [255, 0, 0, 255] : [0, 0, 255, 255]));

const FILES: Record<string, unknown> = {
  [`${A}minecraft/models/item/generated.json`]: { parent: 'builtin/generated' },
  [`${A}minecraft/items/iron_chestplate.json`]: item('minecraft:item/iron_chestplate'),
  [`${A}minecraft/models/item/iron_chestplate.json`]: gen('minecraft:item/iron_chestplate'),
  [`${A}minecraft/textures/item/iron_chestplate.png`]: makePng(2, 2, () => [200, 200, 200, 255]),
  [`${A}minecraft/items/diamond_sword.json`]: item('minecraft:item/diamond_sword'),
  [`${A}minecraft/models/item/diamond_sword.json`]: gen('minecraft:item/diamond_sword'),
  [`${A}minecraft/textures/item/diamond_sword.png`]: makePng(2, 2, () => [0, 200, 200, 255]),
  [`${A}minecraft/items/iron_horse_armor.json`]: item('minecraft:item/diamond_sword'),
  [`${A}minecraft/items/carved_pumpkin.json`]: item('minecraft:item/diamond_sword'),
  [`${A}minecraft/items/leather_chestplate.json`]: item('minecraft:item/iron_chestplate'),
  [`${A}minecraft/equipment/iron.json`]: { layers: { humanoid: [{ texture: 'minecraft:iron' }], humanoid_leggings: [{ texture: 'minecraft:iron' }] } },
  [`${A}minecraft/equipment/iron_horse.json`]: { layers: { horse_body: [{ texture: 'minecraft:iron' }] } },
  [`${A}minecraft/equipment/leather.json`]: { layers: { humanoid: [{ texture: 'minecraft:iron', dyeable: { color_when_undyed: -6265536 } }] } },
  [`${A}minecraft/textures/entity/equipment/humanoid/iron.png`]: frontRed,
  [`${A}nexo/items/forest_chestplate.json`]: item('minecraft:item/iron_chestplate'),
  [`${A}nexo/items/forest_elytra.json`]: item('minecraft:item/iron_chestplate'),
  [`${A}nexo/equipment/forest.json`]: { layers: { humanoid: [{ texture: 'nexo:e676' }] } },
  [`${A}nexo/equipment/forest_elytra.json`]: { layers: { wings: [{ texture: 'nexo:wing' }] } },
  [`${A}nexo/textures/entity/equipment/humanoid/e676.png`]: makePng(64, 32, () => [40, 160, 40, 255]),
  [`${A}nexo/textures/entity/equipment/wings/wing.png`]: makePng(64, 32, () => [40, 100, 40, 255]),
  [`${A}minecraft/textures/trims/entity/humanoid/coast.png`]: makePng(64, 32, () => [10, 10, 10, 255]),
  [`${A}minecraft/textures/trims/color_palettes/trim_palette.png`]: makePng(8, 1, (x) => [10 + x, 10, 10, 255]),
  [`${A}minecraft/textures/trims/color_palettes/gold.png`]: makePng(8, 1, () => [250, 200, 0, 255]),
};
const pack = fixturePack(FILES);

function bounds(m: ItemMesh) {
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (const q of m.quads) for (let i = 0; i < 12; i++) {
    min[i % 3] = Math.min(min[i % 3], q.positions[i]);
    max[i % 3] = Math.max(max[i % 3], q.positions[i]);
  }
  return { min, max };
}
const px = (img: { width: number; data: Uint8Array }, x: number, y: number) => [...img.data.subarray((y * img.width + x) * 4, (y * img.width + x) * 4 + 4)];

describe('supportsForm3d', () => {
  it('finds the humanoid/wings slot of wearable armour', () => {
    expect(armourSlotOf(pack, 'iron_chestplate')).toEqual({ slot: 'chestplate', assetId: 'minecraft:iron' });
    expect(armourSlotOf(pack, 'nexo:forest_chestplate')?.slot).toBe('chestplate');
    expect(armourSlotOf(pack, 'nexo:forest_elytra')).toEqual({ slot: 'chestplate', assetId: 'nexo:forest_elytra' });
    expect(supportsForm3d(pack, 'diamond_sword', { equippable: { slot: 'chest', asset_id: 'minecraft:iron' } })).toBe(true);
  });

  it('is false for non-armour, asset-less equippables and animal armour', () => {
    expect(supportsForm3d(pack, 'diamond_sword')).toBe(false);
    expect(supportsForm3d(pack, 'carved_pumpkin', { equippable: { slot: 'head' } })).toBe(false);
    expect(supportsForm3d(pack, 'iron_horse_armor')).toBe(false);
  });
});

describe('renderItem form 3d', () => {
  it('renders a chestplate as body + arms, fitted and centred in 0–16', () => {
    const m = renderItem(pack, 'iron_chestplate', { form: '3d' });
    const b = bounds(m);
    for (let a = 0; a < 3; a++) {
      expect(b.min[a]).toBeGreaterThanOrEqual(-1e-6);
      expect(b.max[a]).toBeLessThanOrEqual(16 + 1e-6);
      expect((b.min[a] + b.max[a]) / 2).toBeCloseTo(8, 1);
    }
    expect(m.quads.length).toBe(36); // 3 boxes × 6 faces, two-sided (armour is drawn without culling)
    expect(m.resolvedModels).toEqual(['equipment:minecraft:iron']);
    expect(m.guiLight).toBe('side');
    expect(m.display.gui).toBeDefined();
    expect(m.warnings).toEqual([]);
  });

  it('shows the armour front in the inventory view', () => {
    const icon = itemIcon(pack, 'iron_chestplate', {}, { size: 32, form: '3d' });
    const [r, , b, a] = px(icon, 16, 16);
    expect(a).toBe(255);
    expect(r).toBeGreaterThan(b);
  });

  it('carries dye tints and adds trim quads', () => {
    const dyed = renderItem(pack, 'leather_chestplate', { form: '3d', components: { dyed_color: 0x00ff00 } });
    expect(dyed.quads.every((q) => q.tint === 0x00ff00)).toBe(true);
    const trimmed = renderItem(pack, 'iron_chestplate', { form: '3d', components: { trim: { material: 'minecraft:gold', pattern: 'minecraft:coast' } } });
    expect(trimmed.quads.length).toBe(72);
  });

  it('is two-sided like Minecraft armour (no culling): every face has a reversed twin', () => {
    const m = renderItem(pack, 'iron_chestplate', { form: '3d' });
    const front = m.quads[0];
    const twin = m.quads.find((q) => q.normal.every((n, i) => Math.abs(n + front.normal[i]) < 1e-9) && q.positions.slice(0, 3).join() === front.positions.slice(9, 12).join());
    expect(twin).toBeDefined();
  });

  it('renders elytra wings, seen from behind (they are worn on the back)', () => {
    const m = renderItem(pack, 'nexo:forest_elytra', { form: '3d' });
    expect(m.quads.length).toBe(24);
    expect(m.display.gui!.rotation[1]).toBeCloseTo(renderItem(pack, 'iron_chestplate', { form: '3d' }).display.gui!.rotation[1] + 180, 6);
  });

  it('falls back to 2D with a NO_3D_FORM warning', () => {
    const flat = renderItem(pack, 'diamond_sword');
    const m = renderItem(pack, 'diamond_sword', { form: '3d' });
    expect(m.quads).toEqual(flat.quads);
    expect(m.warnings.map((w) => w.code)).toContain('NO_3D_FORM');
  });

  it('still rejects unknown items', () => {
    expect(() => renderItem(pack, 'nope_chestplate', { form: '3d' })).toThrow(RenderError);
  });
});

describe.skipIf(!hasVanilla)('form 3d (vanilla)', () => {
  it('every vanilla armour item has a non-empty 3D icon', { timeout: 120_000 }, () => {
    const v = vanillaPack();
    const ids = v.list('assets/minecraft/items/').map((p) => p.slice('assets/minecraft/items/'.length, -'.json'.length));
    const armour = ids.filter((id) => form3dSource(v, id)?.kind === 'armour');
    expect(armour).toEqual(expect.arrayContaining(['diamond_chestplate', 'leather_boots', 'turtle_helmet', 'elytra']));
    expect(armour).not.toContain('diamond_sword');
    const empty = armour.filter((id) => !itemIcon(v, id, {}, { size: 32, form: '3d' }).data.some((x, i) => i % 4 === 3 && x > 0));
    expect(empty).toEqual([]);
  });
});

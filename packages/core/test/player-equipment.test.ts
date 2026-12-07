import { describe, it, expect } from 'vitest';
import { equipmentExists, equipmentLayers } from '../src/player/equipment';
import { resolveEquipment } from '../src/player/equippable';
import { recolor, trimLayer } from '../src/player/trims';
import { fixturePack, makePng } from './helpers';
import type { Warning } from '../src/types';

const A = 'assets/';
const solid = (r: number, g: number, b: number) => makePng(2, 1, () => [r, g, b, 255]);
const pack = fixturePack({
  [`${A}minecraft/equipment/leather.json`]: {
    layers: { humanoid: [{ texture: 'minecraft:leather', dyeable: { color_when_undyed: -6265536 } }, { texture: 'minecraft:leather_overlay' }] },
  },
  [`${A}minecraft/equipment/iron.json`]: { layers: { humanoid: [{ texture: 'minecraft:iron' }], humanoid_leggings: [{ texture: 'minecraft:iron' }] } },
  [`${A}minecraft/equipment/odd.json`]: { layers: { humanoid: [{ texture: 'minecraft:odd', dyeable: {} }] } },
  [`${A}nexo/equipment/forest.json`]: { layers: { humanoid: [{ texture: 'nexo:abc' }], humanoid_leggings: [{ texture: 'nexo:abc' }] } },
  [`${A}nexo/equipment/forest_elytra.json`]: { layers: { wings: [{ texture: 'nexo:wing' }] } },
  // trims: key palette (2 colours) → gold / gold_darker palettes
  [`${A}minecraft/textures/trims/color_palettes/trim_palette.png`]: makePng(2, 1, (x) => (x === 0 ? [10, 10, 10, 255] : [20, 20, 20, 255])),
  [`${A}minecraft/textures/trims/color_palettes/gold.png`]: makePng(2, 1, (x) => (x === 0 ? [200, 150, 0, 255] : [255, 200, 0, 255])),
  [`${A}minecraft/textures/trims/color_palettes/gold_darker.png`]: makePng(2, 1, (x) => (x === 0 ? [100, 70, 0, 255] : [120, 90, 0, 255])),
  [`${A}minecraft/textures/trims/entity/humanoid/sentry.png`]: makePng(2, 1, (x) => (x === 0 ? [10, 10, 10, 255] : [0, 0, 0, 0])),
});

describe('equipmentLayers', () => {
  it('resolves layer textures under entity/equipment/<type>/ and applies dye tints', () => {
    expect(equipmentLayers(pack, 'minecraft:leather', 'humanoid')).toEqual([
      { texture: 'minecraft:entity/equipment/humanoid/leather', tint: 0xa06540 },
      { texture: 'minecraft:entity/equipment/humanoid/leather_overlay', tint: 0xffffff },
    ]);
    expect(equipmentLayers(pack, 'minecraft:leather', 'humanoid', 0xff0000)[0].tint).toBe(0xff0000);
    expect(equipmentLayers(pack, 'minecraft:iron', 'humanoid_leggings')).toEqual([
      { texture: 'minecraft:entity/equipment/humanoid_leggings/iron', tint: 0xffffff },
    ]);
  });

  it('skips a dyeable layer with no dye and no undyed colour; empty for missing types/assets', () => {
    expect(equipmentLayers(pack, 'minecraft:odd', 'humanoid')).toEqual([]);
    expect(equipmentLayers(pack, 'minecraft:iron', 'wings')).toEqual([]);
    expect(equipmentLayers(pack, 'minecraft:nope', 'humanoid')).toEqual([]);
    expect(equipmentExists(pack, 'nexo:forest')).toBe(true);
    expect(equipmentExists(pack, 'nexo:nope')).toBe(false);
  });
});

describe('resolveEquipment', () => {
  it('uses the vanilla table (golden → gold, turtle helmet, elytra)', () => {
    expect(resolveEquipment(pack, 'iron_chestplate', 'chestplate', {})).toEqual({ assetId: 'minecraft:iron' });
    expect(resolveEquipment(pack, 'golden_boots', 'boots', {})).toEqual({ assetId: 'minecraft:gold' });
    expect(resolveEquipment(pack, 'turtle_helmet', 'helmet', {})).toEqual({ assetId: 'minecraft:turtle_scute' });
    expect(resolveEquipment(pack, 'elytra', 'chestplate', {})).toEqual({ assetId: 'minecraft:elytra' });
  });

  it('uses the naming convention when the equipment asset exists', () => {
    expect(resolveEquipment(pack, 'nexo:forest_chestplate', 'chestplate', {})).toEqual({ assetId: 'nexo:forest' });
    expect(resolveEquipment(pack, 'nexo:forest_elytra', 'chestplate', {})).toEqual({ assetId: 'nexo:forest_elytra' });
    expect(resolveEquipment(pack, 'nexo:stone_helmet', 'helmet', {}).assetId).toBeUndefined();
  });

  it('explicit equippable wins; wrong slot or no match warns', () => {
    expect(resolveEquipment(pack, 'nexo:hat', 'helmet', { equippable: { slot: 'head', asset_id: 'nexo:forest' } })).toEqual({ assetId: 'nexo:forest' });
    expect(resolveEquipment(pack, 'nexo:hat', 'helmet', { equippable: { slot: 'head' } })).toEqual({});
    expect(resolveEquipment(pack, 'nexo:hat', 'boots', { equippable: { slot: 'head', asset_id: 'nexo:forest' } }).warning).toMatch(/head/);
    expect(resolveEquipment(pack, 'iron_chestplate', 'helmet', {}).warning).toMatch(/not wearable as helmet/);
    expect(resolveEquipment(pack, 'diamond_sword', 'helmet', {}).warning).toMatch(/not wearable as helmet/);
  });
});

describe('trims', () => {
  it('recolor swaps key-palette colours and leaves others alone', () => {
    const img = { width: 3, height: 1, data: new Uint8Array([10, 10, 10, 255, 20, 20, 20, 128, 7, 7, 7, 255]) };
    const key = { width: 2, height: 1, data: new Uint8Array([10, 10, 10, 255, 20, 20, 20, 255]) };
    const pal = { width: 2, height: 1, data: new Uint8Array([1, 2, 3, 255, 4, 5, 6, 255]) };
    expect([...recolor(img, key, pal).data]).toEqual([1, 2, 3, 255, 4, 5, 6, 128, 7, 7, 7, 255]);
  });

  it('trimLayer uses the material palette, and the _darker one on matching armour', () => {
    const warnings: Warning[] = [];
    const t = { material: 'minecraft:gold', pattern: 'minecraft:sentry' };
    const onIron = trimLayer(pack, t, 'humanoid', 'minecraft:iron', warnings)!;
    expect([...onIron.image.data.slice(0, 4)]).toEqual([200, 150, 0, 255]);
    const onGold = trimLayer(pack, t, 'humanoid', 'minecraft:gold', warnings)!;
    expect([...onGold.image.data.slice(0, 4)]).toEqual([100, 70, 0, 255]);
    expect(onGold.id).not.toBe(onIron.id);
    expect(warnings).toEqual([]);
  });

  it('missing pattern or palette warns and returns undefined', () => {
    const warnings: Warning[] = [];
    expect(trimLayer(pack, { material: 'minecraft:gold', pattern: 'minecraft:nope' }, 'humanoid', undefined, warnings)).toBeUndefined();
    expect(trimLayer(pack, { material: 'minecraft:nope', pattern: 'minecraft:sentry' }, 'humanoid', undefined, warnings)).toBeUndefined();
    expect(warnings.map((w) => w.code)).toEqual(['MISSING_TEXTURE', 'MISSING_TEXTURE']);
  });
});

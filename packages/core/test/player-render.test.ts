import { describe, it, expect } from 'vitest';
import { existsSync } from 'node:fs';
import { renderPlayer } from '../src/player/render';
import { decodePng } from '../src/textures';
import { RenderError } from '../src/errors';
import { fixturePack, makePng } from './helpers';
import { hasVanilla, vanillaPack, VANILLA_DIR } from './vanilla';

const A = 'assets/';
const skin = { image: decodePng(makePng(64, 64, () => [200, 150, 120, 255])), slim: false };
const gen = (tex: string) => ({ parent: 'minecraft:item/generated', textures: { layer0: tex } });
const item = (model: string) => ({ model: { type: 'minecraft:model', model } });

const pack = fixturePack({
  [`${A}minecraft/models/item/generated.json`]: { parent: 'builtin/generated' },
  [`${A}minecraft/items/iron_chestplate.json`]: item('minecraft:item/iron_chestplate'),
  [`${A}minecraft/models/item/iron_chestplate.json`]: gen('minecraft:item/iron_chestplate'),
  [`${A}minecraft/items/diamond_sword.json`]: item('minecraft:item/diamond_sword'),
  [`${A}minecraft/models/item/diamond_sword.json`]: { ...gen('minecraft:item/diamond_sword'), display: { thirdperson_righthand: { rotation: [0, -90, 55], translation: [0, 4, 0.5], scale: [0.85, 0.85, 0.85] } } },
  [`${A}minecraft/textures/item/diamond_sword.png`]: makePng(2, 2, () => [0, 200, 200, 255]),
  [`${A}minecraft/textures/item/iron_chestplate.png`]: makePng(2, 2, () => [200, 200, 200, 255]),
  [`${A}minecraft/equipment/iron.json`]: { layers: { humanoid: [{ texture: 'minecraft:iron' }], humanoid_leggings: [{ texture: 'minecraft:iron' }] } },
  [`${A}minecraft/textures/entity/equipment/humanoid/iron.png`]: makePng(64, 32, () => [220, 220, 220, 255]),
  // Nexo-shaped: item def + equipment asset with UUID-named textures
  [`${A}nexo/items/forest_chestplate.json`]: item('nexo:1beb'),
  [`${A}nexo/items/forest_elytra.json`]: item('nexo:1beb'),
  [`${A}nexo/models/1beb.json`]: gen('nexo:item/forest'),
  [`${A}nexo/textures/item/forest.png`]: makePng(2, 2, () => [0, 120, 0, 255]),
  [`${A}nexo/equipment/forest.json`]: { layers: { humanoid: [{ texture: 'nexo:e676' }], humanoid_leggings: [{ texture: 'nexo:e676' }] } },
  [`${A}nexo/equipment/forest_elytra.json`]: { layers: { wings: [{ texture: 'nexo:wing' }] } },
  [`${A}nexo/textures/entity/equipment/humanoid/e676.png`]: makePng(64, 32, () => [40, 160, 40, 255]),
  [`${A}nexo/textures/entity/equipment/wings/wing.png`]: makePng(64, 32, () => [40, 100, 40, 255]),
  [`${A}minecraft/textures/misc/enchanted_glint_item.png`]: makePng(4, 4, () => [128, 0, 255, 255]),
});

describe('renderPlayer', () => {
  it('renders 12 skin parts with absolute quads and bone pivots', () => {
    const mesh = renderPlayer(pack, { skin, slots: {} });
    expect(mesh.parts).toHaveLength(12);
    expect(mesh.parts.every((p) => p.quads.length === 6)).toBe(true);
    expect(mesh.parts.find((p) => p.name === 'arm_r')!.pivot).toEqual([-5, 22, 0]);
    expect(mesh.slim).toBe(false);
    expect(mesh.warnings).toEqual([]);
    expect(decodePng(mesh.atlas.png).width).toBe(mesh.atlas.width);
  });

  it('wears vanilla and Nexo armour (equipment asset resolved by convention)', () => {
    const mesh = renderPlayer(pack, { skin, slots: { chestplate: { item: 'nexo:forest_chestplate', components: {} } } });
    expect(mesh.parts.filter((p) => p.name.startsWith('chestplate:humanoid:0:')).map((p) => p.bone)).toEqual(['body', 'arm_r', 'arm_l']);
    expect(mesh.warnings).toEqual([]);
    const iron = renderPlayer(pack, { skin, slots: { chestplate: { item: 'iron_chestplate', components: { enchantments: { 'minecraft:protection': 1 } } } } });
    expect(iron.parts.filter((p) => p.name.startsWith('chestplate:')).every((p) => p.glint)).toBe(true);
  });

  it('renders elytra as two wings', () => {
    const mesh = renderPlayer(pack, { skin, slots: { chestplate: { item: 'nexo:forest_elytra', components: {} } } });
    expect(mesh.parts.filter((p) => p.name.startsWith('chestplate:wings:')).map((p) => p.bone)).toEqual(['wing_l', 'wing_r']);
  });

  it('warns NOT_EQUIPPABLE for items that cannot be worn in the slot', () => {
    const mesh = renderPlayer(pack, { skin, slots: { helmet: { item: 'diamond_sword', components: {} } } });
    expect(mesh.parts.some((p) => p.name.startsWith('helmet:'))).toBe(false);
    expect(mesh.warnings.map((w) => w.code)).toEqual(['NOT_EQUIPPABLE']);
  });

  it('throws UNKNOWN_ITEM naming the slot', () => {
    expect(() => renderPlayer(pack, { skin, slots: { boots: { item: 'nope_boots', components: {} } } })).toThrow(/boots:/);
    expect(() => renderPlayer(pack, { skin, slots: { mainhand: { item: 'nope', components: {} } } })).toThrow(RenderError);
  });

  it('puts held items on the right (main) and left (off) arm with hand matrices', () => {
    const mesh = renderPlayer(pack, { skin, slots: { mainhand: { item: 'diamond_sword', components: {} }, offhand: { item: 'diamond_sword', components: {} } } });
    expect(mesh.held.map((h) => [h.slot, h.bone])).toEqual([['mainhand', 'arm_r'], ['offhand', 'arm_l']]);
    expect(mesh.held[0].matrix).toHaveLength(16);
    expect(mesh.held[0].mesh.item).toBe('minecraft:diamond_sword');
    expect(mesh.held[0].matrix).not.toEqual(mesh.held[1].matrix);
  });

  it('slim skins get 3-wide arms; legacy skins are never slim', () => {
    expect(renderPlayer(pack, { skin: { ...skin, slim: true }, slots: {} }).slim).toBe(true);
    const legacy = { image: decodePng(makePng(64, 32, () => [1, 2, 3, 255])), slim: true };
    const mesh = renderPlayer(pack, { skin: legacy, slots: {} });
    expect(mesh.slim).toBe(false);
    expect(mesh.parts).toHaveLength(7);
  });
});

const hasEquipment = hasVanilla && existsSync(`${VANILLA_DIR}/assets/minecraft/equipment`);

describe.skipIf(!hasEquipment)('renderPlayer vanilla armour sweep', () => {
  it('every vanilla helmet/chestplate/leggings/boots + turtle helmet + elytra is worn without warnings', () => {
    const v = vanillaPack();
    const steve = decodePng(v.read('assets/minecraft/textures/entity/player/wide/steve.png')!);
    const ids = v
      .list('assets/minecraft/items/')
      .map((p) => p.slice('assets/minecraft/items/'.length, -'.json'.length))
      .filter((id) => /_(helmet|chestplate|leggings|boots)$/.test(id) || id === 'elytra');
    expect(ids.length).toBeGreaterThanOrEqual(30);
    for (const id of ids) {
      const slot = id === 'elytra' ? 'chestplate' : (/_(helmet|chestplate|leggings|boots)$/.exec(id)![1] as 'helmet');
      const mesh = renderPlayer(v, { skin: { image: steve, slim: false }, slots: { [slot]: { item: id, components: {} } } });
      expect(mesh.warnings, id).toEqual([]);
      expect(mesh.parts.some((p) => p.name.startsWith(`${slot}:`)), id).toBe(true);
    }
  });
});

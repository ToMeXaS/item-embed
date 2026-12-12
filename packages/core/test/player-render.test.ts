import { describe, it, expect } from 'vitest';
import { existsSync } from 'node:fs';
import { renderPlayer } from '../src/player/render';
import { UV_INSET_TEXELS } from '../src/render';
import { decodePng } from '../src/textures';
import { RenderError } from '../src/errors';
import { fixturePack, makePng } from './helpers';
import { hasVanilla, vanillaPack, VANILLA_DIR } from './vanilla';

const A = 'assets/';
const skin = { image: decodePng(makePng(64, 64, () => [200, 150, 120, 255])), slim: false };
const gen = (tex: string) => ({ parent: 'minecraft:item/generated', textures: { layer0: tex } });
const item = (model: string) => ({ model: { type: 'minecraft:model', model } });

const FILES: Record<string, unknown> = {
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
};
const pack = fixturePack(FILES);

describe('renderPlayer', () => {
  it('separates coplanar faces across parts in Minecraft draw order (no z-fighting between armour/skin pieces)', () => {
    const mesh = renderPlayer(pack, { skin, slots: { chestplate: { item: 'iron_chestplate', components: {} } } });
    const frontZ = (name: string) => {
      const part = mesh.parts.find((p) => p.name === name)!;
      const front = part.quads.find((q) => q.normal[2] > 0.99)!; // +Z face
      return front.positions[2];
    };
    // armour body and armour arms both have their front face at z = 3 and overlap by 2 px:
    // the arm (drawn after the body) must sit above it, like Minecraft's later-wins depth test.
    expect(frontZ('chestplate:humanoid:0:body')).toBe(3);
    expect(frontZ('chestplate:humanoid:0:arm_r')).toBeCloseTo(3.01, 10);
    expect(frontZ('chestplate:humanoid:0:arm_l')).toBeCloseTo(3.01, 10);
    // the raised arm grows as a whole box: its side faces reach the raised front face (no crack at the edge)
    const armR = mesh.parts.find((p) => p.name === 'chestplate:humanoid:0:arm_r')!;
    const side = armR.quads.find((q) => q.normal[0] < -0.99)!; // −X face
    expect(Math.max(side.positions[2], side.positions[5], side.positions[8], side.positions[11])).toBeCloseTo(3.01, 10);
    // legs overlap 0.2 px with coplanar front faces: the left leg (drawn after the right) wins
    expect(frontZ('leg_r')).toBe(2);
    expect(frontZ('leg_l')).toBeCloseTo(2.01, 10);
  });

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

type Mesh = ReturnType<typeof renderPlayer>;
interface Rect { u0: number; v0: number; u1: number; v1: number }

/** UVs (atlas pixels) of every part whose name starts with `prefix`. */
function partUvs(mesh: Mesh, prefix: string): [number, number][] {
  const parts = mesh.parts.filter((p) => p.name.startsWith(prefix));
  expect(parts.length, prefix).toBeGreaterThan(0);
  const out: [number, number][] = [];
  for (const p of parts) for (const q of p.quads) for (let i = 0; i < q.uvs.length; i += 2) out.push([q.uvs[i] * mesh.atlas.width, q.uvs[i + 1] * mesh.atlas.height]);
  return out;
}
const bounds = (uvs: [number, number][]): Rect => ({
  u0: Math.min(...uvs.map((p) => p[0])), v0: Math.min(...uvs.map((p) => p[1])),
  u1: Math.max(...uvs.map((p) => p[0])), v1: Math.max(...uvs.map((p) => p[1])),
});
/** Pixel-edge bounding box of the atlas pixels with exactly this colour. */
function colorRect(mesh: Mesh, rgb: [number, number, number]): Rect {
  const img = decodePng(mesh.atlas.png);
  const r: Rect = { u0: Infinity, v0: Infinity, u1: -Infinity, v1: -Infinity };
  for (let y = 0; y < img.height; y++) {
    for (let x = 0; x < img.width; x++) {
      const o = (y * img.width + x) * 4;
      if (img.data[o] !== rgb[0] || img.data[o + 1] !== rgb[1] || img.data[o + 2] !== rgb[2] || img.data[o + 3] === 0) continue;
      r.u0 = Math.min(r.u0, x); r.v0 = Math.min(r.v0, y); r.u1 = Math.max(r.u1, x + 1); r.v1 = Math.max(r.v1, y + 1);
    }
  }
  return r;
}
const expectInside = (b: Rect, r: Rect) => {
  expect(b.u0).toBeGreaterThanOrEqual(r.u0 - 1e-6);
  expect(b.v0).toBeGreaterThanOrEqual(r.v0 - 1e-6);
  expect(b.u1).toBeLessThanOrEqual(r.u1 + 1e-6);
  expect(b.v1).toBeLessThanOrEqual(r.v1 + 1e-6);
};
const without = (files: Record<string, unknown>, key: string) => Object.fromEntries(Object.entries(files).filter(([k]) => k !== key));

const IRON_PNG = `${A}minecraft/textures/entity/equipment/humanoid/iron.png`;
const ironChest = { chestplate: { item: 'iron_chestplate', components: {} } };
const elementsModel = (tex: string, display: Record<string, unknown> = {}) => ({
  textures: { all: tex },
  elements: [{ from: [0, 0, 0], to: [16, 16, 16], faces: { north: { texture: '#all' }, south: { texture: '#all' } } }],
  display,
});

const EXTRA: Record<string, unknown> = {
  // trims
  [`${A}minecraft/textures/trims/entity/humanoid/coast.png`]: makePng(64, 32, () => [10, 10, 10, 255]),
  [`${A}minecraft/textures/trims/entity/humanoid_leggings/coast.png`]: makePng(64, 32, () => [10, 10, 10, 255]),
  [`${A}minecraft/textures/trims/color_palettes/trim_palette.png`]: makePng(8, 1, (x) => [10 + x, 10, 10, 255]),
  [`${A}minecraft/textures/trims/color_palettes/gold.png`]: makePng(8, 1, () => [250, 200, 0, 255]),
  // an asset with only a humanoid layer (no humanoid_leggings): worn as leggings it draws nothing, trims included
  [`${A}test/items/hood_leggings.json`]: item('nexo:1beb'),
  [`${A}test/equipment/hood.json`]: { layers: { humanoid: [{ texture: 'minecraft:iron' }] } },
  // dyeable leather
  [`${A}minecraft/items/leather_chestplate.json`]: item('nexo:1beb'),
  [`${A}minecraft/equipment/leather.json`]: { layers: { humanoid: [{ texture: 'minecraft:iron', dyeable: { color_when_undyed: -6265536 } }, { texture: 'minecraft:iron' }] } },
  // chestplate asset with both humanoid and wings layers
  [`${A}test/items/both_chestplate.json`]: item('nexo:1beb'),
  [`${A}test/equipment/both.json`]: { layers: { humanoid: [{ texture: 'minecraft:iron' }], wings: [{ texture: 'nexo:wing' }] } },
  [`${A}minecraft/textures/entity/equipment/wings/wing.png`]: makePng(64, 32, () => [40, 100, 40, 255]),
  // head items: a 3D (elements) helmet whose naming convention also matches an equipment asset
  [`${A}test/items/forest_helmet.json`]: item('test:item/forest_helmet'),
  [`${A}test/models/item/forest_helmet.json`]: elementsModel('test:block/leaf', { head: { translation: [0, 4.75, 0], scale: [1.59, 1.59, 1.59] } }),
  [`${A}test/textures/block/leaf.png`]: makePng(16, 16, () => [30, 140, 30, 255]),
  [`${A}test/equipment/forest.json`]: { layers: { humanoid: [{ texture: 'minecraft:iron' }] } },
  // a flat item worn via equippable{slot:head} without an asset (carved-pumpkin style)
  [`${A}test/items/mask.json`]: item('test:item/mask'),
  [`${A}test/models/item/mask.json`]: gen('test:item/mask'),
  [`${A}test/textures/item/mask.png`]: makePng(2, 2, () => [90, 90, 90, 255]),
  // a special-model head (skull)
  [`${A}minecraft/items/skeleton_skull.json`]: { model: { type: 'minecraft:special', base: 'minecraft:item/generated', model: { type: 'minecraft:head', kind: 'skeleton' } } },
  // a special model that isn't a head
  [`${A}test/items/chest_hat.json`]: { model: { type: 'minecraft:special', base: 'minecraft:item/generated', model: { type: 'minecraft:chest', texture: 'minecraft:normal' } } },
};
const full = fixturePack({ ...FILES, ...EXTRA });

describe('renderPlayer armour textures', () => {
  it('scales equipment UVs by the 64×32 model size, whatever the texture resolution', () => {
    const sd = renderPlayer(pack, { skin, slots: ironChest });
    const hdPack = fixturePack({ ...FILES, [IRON_PNG]: makePng(128, 64, () => [221, 221, 221, 255]) });
    const hd = renderPlayer(hdPack, { skin, slots: ironChest });
    const a = bounds(partUvs(sd, 'chestplate:humanoid:0:'));
    const b = bounds(partUvs(hd, 'chestplate:humanoid:0:'));
    // spans are measured after the UV inset (UV_INSET_TEXELS on each side); compare the un-inset spans
    const full = (span: number) => span + 2 * UV_INSET_TEXELS;
    expect(full(b.u1 - b.u0)).toBeCloseTo(2 * full(a.u1 - a.u0), 6);
    expect(full(b.v1 - b.v0)).toBeCloseTo(2 * full(a.v1 - a.v0), 6);
    expectInside(a, colorRect(sd, [220, 220, 220]));
    expectInside(b, colorRect(hd, [221, 221, 221]));
  });

  it('a missing equipment texture shows the checkerboard with UVs inside its atlas rect', () => {
    const mesh = renderPlayer(fixturePack(without(FILES, IRON_PNG)), { skin, slots: ironChest });
    expect(mesh.warnings.map((w) => w.code)).toEqual(['MISSING_TEXTURE']);
    const uvs = partUvs(mesh, 'chestplate:humanoid:0:');
    for (const [u, v] of uvs) {
      expect(u / mesh.atlas.width).toBeGreaterThanOrEqual(0);
      expect(u / mesh.atlas.width).toBeLessThanOrEqual(1);
      expect(v / mesh.atlas.height).toBeGreaterThanOrEqual(0);
      expect(v / mesh.atlas.height).toBeLessThanOrEqual(1);
    }
    const checker = colorRect(mesh, [248, 0, 248]);
    expect([checker.u1 - checker.u0, checker.v1 - checker.v0]).toEqual([16, 16]);
    expectInside(bounds(uvs), checker);
  });

  it('draws trims with UVs inside the recoloured trim texture', () => {
    const mesh = renderPlayer(full, { skin, slots: { chestplate: { item: 'iron_chestplate', components: { trim: { material: 'minecraft:gold', pattern: 'minecraft:coast' } } } } });
    expect(mesh.warnings).toEqual([]);
    expect(mesh.parts.filter((p) => p.name.startsWith('chestplate:trim:')).map((p) => p.bone)).toEqual(['body', 'arm_r', 'arm_l']);
    expectInside(bounds(partUvs(mesh, 'chestplate:trim:')), colorRect(mesh, [250, 200, 0]));
  });

  it('draws trims only when the asset has layers of that type', () => {
    const mesh = renderPlayer(full, { skin, slots: { leggings: { item: 'test:hood_leggings', components: { trim: { material: 'minecraft:gold', pattern: 'minecraft:coast' } } } } });
    expect(mesh.parts.some((p) => p.name.startsWith('leggings:'))).toBe(false);
    expect(mesh.warnings).toEqual([]);
  });

  it('dyed_color tints dyeable layers only', () => {
    const mesh = renderPlayer(full, { skin, slots: { chestplate: { item: 'leather_chestplate', components: { dyed_color: 0x3366ff } } } });
    const tints = (name: string) => [...new Set(mesh.parts.find((p) => p.name === name)!.quads.map((q) => q.tint))];
    expect(tints('chestplate:humanoid:0:body')).toEqual([0x3366ff]);
    expect(tints('chestplate:humanoid:1:body')).toEqual([0xffffff]);
  });

  it('a chestplate asset with humanoid and wings layers renders both', () => {
    const mesh = renderPlayer(full, { skin, slots: { chestplate: { item: 'test:both_chestplate', components: {} } } });
    const names = mesh.parts.map((p) => p.name).filter((n) => n.startsWith('chestplate:'));
    expect(names).toEqual(['chestplate:humanoid:0:body', 'chestplate:humanoid:0:arm_r', 'chestplate:humanoid:0:arm_l', 'chestplate:wings:0:wing_l', 'chestplate:wings:0:wing_r']);
  });
});

describe('renderPlayer head items', () => {
  const helmetParts = (mesh: Mesh) => mesh.parts.filter((p) => p.name.startsWith('helmet:'));

  it('a 3D item model in the helmet slot is rendered on the head, not as an armour layer', () => {
    const mesh = renderPlayer(full, { skin, slots: { helmet: { item: 'test:forest_helmet', components: { enchantments: { 'minecraft:protection': 1 } } } } });
    expect(helmetParts(mesh)).toEqual([]);
    expect(mesh.held.map((h) => [h.slot, h.bone])).toEqual([['helmet', 'head']]);
    expect(mesh.held[0].mesh.item).toBe('test:forest_helmet');
    expect(mesh.held[0].mesh.glint).toBe(true);
    expect(mesh.held[0].matrix).toHaveLength(16);
    expect(mesh.warnings).toEqual([]);
  });

  it('equippable{slot:head} without an asset puts the item itself on the head (carved pumpkin)', () => {
    const mesh = renderPlayer(full, { skin, slots: { helmet: { item: 'test:mask', components: { equippable: { slot: 'minecraft:head' } } } } });
    expect(helmetParts(mesh)).toEqual([]);
    expect(mesh.held.map((h) => h.slot)).toEqual(['helmet']);
    expect(mesh.warnings).toEqual([]);
  });

  it('an explicit equippable asset wins over the item model', () => {
    const mesh = renderPlayer(full, { skin, slots: { helmet: { item: 'test:forest_helmet', components: { equippable: { slot: 'head', asset_id: 'test:forest' } } } } });
    expect(helmetParts(mesh).map((p) => p.name)).toEqual(['helmet:humanoid:0:head']);
    expect(mesh.held).toEqual([]);
  });

  it('a skull in the helmet slot is worn as the game\'s skull model, on the head bone', () => {
    const mesh = renderPlayer(full, { skin, slots: { helmet: { item: 'skeleton_skull', components: {} } } });
    expect(helmetParts(mesh).map((p) => [p.name, p.bone])).toEqual([['helmet:skull:head', 'head']]);
    expect(mesh.held).toEqual([]);
    expect(mesh.warnings.map((w) => w.code)).not.toContain('UNSUPPORTED_SPECIAL');
  });

  it('other special models in the helmet slot are skipped with a warning', () => {
    const mesh = renderPlayer(full, { skin, slots: { helmet: { item: 'test:chest_hat', components: {} } } });
    expect(helmetParts(mesh)).toEqual([]);
    expect(mesh.held).toEqual([]);
    expect(mesh.warnings.map((w) => w.code)).toEqual(['UNSUPPORTED_SPECIAL']);
    expect(mesh.warnings[0].message).toMatch(/^helmet: /);
  });
});

describe.skipIf(!hasVanilla)('renderPlayer worn heads (vanilla, CustomHeadLayer)', () => {
  const HEADS = ['skeleton_skull', 'wither_skeleton_skull', 'zombie_head', 'creeper_head', 'piglin_head', 'dragon_head', 'player_head'];
  const v = hasVanilla ? vanillaPack() : undefined;
  const steve = v ? decodePng(v.read('assets/minecraft/textures/entity/player/wide/steve.png')!) : undefined;
  const wear = (item: string) => renderPlayer(v!, { skin: { image: steve!, slim: false }, slots: { helmet: { item, components: {} } } });
  const bounds = (p: { quads: { positions: number[] }[] }) => {
    const ax = [0, 1, 2].map((a) => p.quads.flatMap((q) => [0, 3, 6, 9].map((i) => q.positions[i + a])));
    return ax.map((vals) => [Math.min(...vals), Math.max(...vals)].map((n) => Math.round(n * 1000) / 1000));
  };

  it('every vanilla head is worn without warnings', () => {
    for (const item of HEADS) {
      const mesh = wear(item);
      expect(mesh.warnings, item).toEqual([]);
      expect(mesh.parts.filter((p) => p.name === 'helmet:skull:head').map((p) => p.bone), item).toEqual(['head']);
    }
  });

  it('a skull sits on the head 1.1875x the size: 9.5 px from the neck up, centred', () => {
    const skull = wear('skeleton_skull').parts.find((p) => p.name === 'helmet:skull:head')!;
    // (within the 0.01 px the coplanar pass may grow a face that shares a plane with another part)
    const expected = [[-4.75, 4.75], [24, 33.5], [-4.75, 4.75]];
    bounds(skull).forEach((axis, a) => axis.forEach((v, i) => expect(Math.abs(v - expected[a][i]), `axis ${a}`).toBeLessThanOrEqual(0.0101)));
  });

  it('the skull faces forward, like the player (+z): its face is the front, not the back', () => {
    // skull_mob's 64x32 layout: face (north) at u 8-16, back (south) at u 24-32, both rows v 8-16
    const skull = wear('skeleton_skull').parts.find((p) => p.name === 'helmet:skull:head')!;
    const uMin = (nz: number) => Math.min(...skull.quads.find((q) => Math.round(q.normal[2]) === nz)!.uvs.filter((_, i) => i % 2 === 0));
    expect(uMin(1)).toBeLessThan(uMin(-1));
  });
});

const hasEquipment = hasVanilla &&existsSync(`${VANILLA_DIR}/assets/minecraft/equipment`);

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

import { describe, it, expect } from 'vitest';
import { itemIcon } from '../src/icon';
import { RenderError } from '../src/errors';
import { fixturePack, makePng } from './helpers';
import { hasVanilla, vanillaPack } from './vanilla';

const A = 'assets/minecraft/';
const px = (img: { width: number; data: Uint8Array }, x: number, y: number) => [...img.data.subarray((y * img.width + x) * 4, (y * img.width + x) * 4 + 4)];

const pack = fixturePack({
  [`${A}models/item/generated.json`]: { parent: 'builtin/generated' },
  // two-layer generated item, layer0 tinted by dye (default red), layer1 untinted on top
  [`${A}items/potion_like.json`]: { model: { type: 'minecraft:model', model: 'item/potion_like', tints: [{ type: 'minecraft:dye', default: 0xff0000 }] } },
  [`${A}models/item/potion_like.json`]: { parent: 'item/generated', textures: { layer0: 'item/base', layer1: 'item/overlay' } },
  [`${A}textures/item/base.png`]: makePng(2, 2, () => [255, 255, 255, 255]),
  [`${A}textures/item/overlay.png`]: makePng(2, 2, (x) => (x === 1 ? [0, 0, 255, 255] : [0, 0, 0, 0])),
  // full cube with the vanilla block gui transform: rendered in 3D
  [`${A}items/cube.json`]: { model: { type: 'minecraft:model', model: 'block/cube_test' } },
  [`${A}models/block/cube_test.json`]: {
    textures: { all: 'block/stone' },
    display: { gui: { rotation: [30, 225, 0], translation: [0, 0, 0], scale: [0.625, 0.625, 0.625] } },
    elements: [{ from: [0, 0, 0], to: [16, 16, 16], faces: Object.fromEntries(['down', 'up', 'north', 'south', 'west', 'east'].map((f) => [f, { texture: '#all' }])) }],
  },
  [`${A}textures/block/stone.png`]: makePng(4, 4, () => [200, 200, 200, 255]),
  [`${A}textures/block/plank.png`]: makePng(4, 4, () => [160, 120, 60, 255]),
  // special model (e.g. chest): icon from its base model's particle
  [`${A}items/chest.json`]: { model: { type: 'minecraft:special', base: 'item/chest', model: { type: 'minecraft:chest' } } },
  [`${A}models/item/chest.json`]: { textures: { particle: 'block/plank' } },
  [`${A}items/nothing.json`]: { model: { type: 'minecraft:empty' } },
});

describe('itemIcon', () => {
  it('composites generated layers bottom-up with their tints, scaled up nearest-neighbour', () => {
    const icon = itemIcon(pack, 'potion_like', {}, { size: 4 });
    expect([icon.width, icon.height]).toEqual([4, 4]);
    expect(px(icon, 1, 1)).toEqual([255, 0, 0, 255]); // white layer0 × red dye
    expect(px(icon, 2, 1)).toEqual([0, 0, 255, 255]); // layer1 drawn over it
    expect(px(itemIcon(pack, 'potion_like', { dyed_color: 0x00ff00 }, { size: 4 }), 0, 3)).toEqual([0, 255, 0, 255]);
  });

  it('defaults to 64×64', () => {
    const icon = itemIcon(pack, 'potion_like');
    expect([icon.width, icon.height]).toEqual([64, 64]);
  });

  it('renders models with geometry in 3D with their gui transform: cube in the middle, corners empty', () => {
    const icon = itemIcon(pack, 'cube', {}, { size: 64 });
    expect([icon.width, icon.height]).toEqual([64, 64]);
    expect(px(icon, 32, 32)[3]).toBe(255);
    expect(px(icon, 1, 1)[3]).toBe(0);
    expect(px(icon, 62, 62)[3]).toBe(0);
    // the top face (lit from above) is brighter than the side faces
    const top = px(icon, 32, 14)[0], side = px(icon, 32, 46)[0];
    expect(top).toBeGreaterThan(side);
  });

  it("uses a special model's base model (chests, heads, shields…), flat when it has no geometry", () => {
    expect(px(itemIcon(pack, 'chest', {}, { size: 16 }), 0, 0)).toEqual([160, 120, 60, 255]);
  });

  it('items that draw nothing (type empty) get a fully transparent icon, not the missing texture', () => {
    const icon = itemIcon(pack, 'nothing', {}, { size: 16 });
    expect([icon.width, icon.height]).toEqual([16, 16]);
    expect([...icon.data].every((v) => v === 0)).toBe(true);
  });

  it('unknown items throw UNKNOWN_ITEM', () => {
    expect(() => itemIcon(pack, 'nope')).toThrow(RenderError);
  });
});

describe.skipIf(!hasVanilla)('itemIcon (vanilla)', () => {
  it('produces a non-empty icon for every vanilla item', { timeout: 120_000 }, () => {
    const v = vanillaPack();
    const ids = v.list('assets/minecraft/items/').map((p) => p.slice('assets/minecraft/items/'.length, -'.json'.length));
    const empty: string[] = [];
    for (const id of ids) {
      const icon = itemIcon(v, id);
      let opaque = 0;
      for (let i = 3; i < icon.data.length; i += 4) if (icon.data[i] > 0) opaque++;
      if (opaque === 0) empty.push(id);
    }
    expect(empty.filter((id) => id !== 'air')).toEqual([]);
  });
});

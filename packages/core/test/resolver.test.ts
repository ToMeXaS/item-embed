import { describe, it, expect } from 'vitest';
import { ModelResolver } from '../src/resolver';
import { MISSING_TEXTURE } from '../src/textures';
import { RenderError } from '../src/errors';
import { fixturePack } from './helpers';
import { hasVanilla, vanillaPack } from './vanilla';

const M = 'assets/minecraft/models/';
const cube = {
  elements: [{
    from: [0, 0, 0], to: [16, 16, 16],
    faces: { north: { texture: '#north' }, south: { texture: '#south' }, up: { texture: '#missing_ref' } },
  }],
};

describe('ModelResolver', () => {
  it('merges parent chains and resolves texture references', () => {
    const pack = fixturePack({
      [`${M}block/cube.json`]: { ...cube, display: { gui: { rotation: [30, 225, 0], scale: [0.625, 0.625, 0.625] } } },
      [`${M}block/cube_all.json`]: { parent: 'block/cube', textures: { north: '#all', south: '#all' } },
      [`${M}block/stone.json`]: { parent: 'minecraft:block/cube_all', textures: { all: 'block/stone' } },
    });
    const model = new ModelResolver(pack).resolve('block/stone')!;
    expect(model.id).toBe('minecraft:block/stone');
    expect(model.generated).toBe(false);
    expect(model.elements[0].faces.north!.texture).toBe('minecraft:block/stone');
    expect(model.elements[0].faces.up!.texture).toBe(MISSING_TEXTURE);
    expect(model.display.gui).toEqual({ rotation: [30, 225, 0], translation: [0, 0, 0], scale: [0.625, 0.625, 0.625] });
    expect(model.guiLight).toBe('side');
  });

  it('detects builtin/generated', () => {
    const pack = fixturePack({
      [`${M}item/generated.json`]: { parent: 'builtin/generated', gui_light: 'front' },
      [`${M}item/stick.json`]: { parent: 'item/generated', textures: { layer0: 'item/stick' } },
    });
    const model = new ModelResolver(pack).resolve('minecraft:item/stick')!;
    expect(model.generated).toBe(true);
    expect(model.textures.layer0).toBe('minecraft:item/stick');
    expect(model.guiLight).toBe('front');
  });

  it('accepts texture objects with a sprite field', () => {
    const pack = fixturePack({ [`${M}item/x.json`]: { textures: { layer0: { sprite: 'item/x', force_translucent: true } } } });
    expect(new ModelResolver(pack).resolve('item/x')!.textures.layer0).toBe('minecraft:item/x');
  });

  it('clamps display translation and scale', () => {
    const pack = fixturePack({ [`${M}item/x.json`]: { display: { head: { translation: [100, -100, 0], scale: [9, 1, 1] } } } });
    expect(new ModelResolver(pack).resolve('item/x')!.display.head).toEqual({ rotation: [0, 0, 0], translation: [80, -80, 0], scale: [4, 1, 1] });
  });

  it('returns undefined for a missing model and tolerates a missing parent', () => {
    const pack = fixturePack({ [`${M}item/orphan.json`]: { parent: 'item/nope', textures: { layer0: 'item/a' } } });
    const resolver = new ModelResolver(pack);
    expect(resolver.resolve('item/absent')).toBeUndefined();
    expect(resolver.resolve('item/orphan')!.textures.layer0).toBe('minecraft:item/a');
  });

  it('throws INTERNAL on parent cycles', () => {
    const pack = fixturePack({ [`${M}a.json`]: { parent: 'b' }, [`${M}b.json`]: { parent: 'a' } });
    expect(() => new ModelResolver(pack).resolve('a')).toThrow(RenderError);
  });
});

describe.skipIf(!hasVanilla)('ModelResolver (vanilla)', () => {
  it('resolves an item model and a block model', () => {
    const resolver = new ModelResolver(vanillaPack());
    const sword = resolver.resolve('item/diamond_sword')!;
    expect(sword.generated).toBe(true);
    expect(sword.textures.layer0).toBe('minecraft:item/diamond_sword');
    const stone = resolver.resolve('block/stone')!;
    expect(stone.elements).toHaveLength(1);
    expect(stone.elements[0].faces.north!.texture).toBe('minecraft:block/stone');
    expect(stone.display.gui).toBeDefined();
  });
});

import { describe, it, expect } from 'vitest';
import { parseSnbt } from '../src/snbt';
import { parseComponents, canonicalKey, MAX_COMPONENTS_LENGTH } from '../src/components';
import { parseColor } from '../src/colors';
import { assetPath, withNs, stripNs } from '../src/ids';
import { RenderError } from '../src/errors';

describe('ids', () => {
  it('adds and strips the minecraft namespace and builds asset paths', () => {
    expect(withNs('stick')).toBe('minecraft:stick');
    expect(withNs('mod:thing')).toBe('mod:thing');
    expect(stripNs('minecraft:stick')).toBe('stick');
    expect(assetPath('item/stick', 'models', '.json')).toBe('assets/minecraft/models/item/stick.json');
    expect(assetPath('mod:block/x', 'textures', '.png')).toBe('assets/mod/textures/block/x.png');
  });
});

describe('parseColor', () => {
  it('handles signed ARGB ints and float triples', () => {
    expect(parseColor(-6265536)).toBe(0xa06540);
    expect(parseColor(0xff0000)).toBe(0xff0000);
    expect(parseColor([1, 0, 0.5])).toBe(0xff0080);
    expect(parseColor('red')).toBeUndefined();
  });
});

describe('parseSnbt', () => {
  it('parses compounds, lists, typed arrays, quoted strings and suffixed numbers', () => {
    expect(parseSnbt(`{a:1b, b:2.5f, c:"x y", 'd':[1,2], e:[I;1,2], f:true, g:minecraft:quartz}`)).toEqual({
      a: 1, b: 2.5, c: 'x y', d: [1, 2], e: [1, 2], f: true, g: 'minecraft:quartz',
    });
    expect(parseSnbt(`{"minecraft:dyed_color":5}`)).toEqual({ 'minecraft:dyed_color': 5 });
  });

  it('throws on malformed input', () => {
    expect(() => parseSnbt('{a:1')).toThrow();
    expect(() => parseSnbt('{a:1} trailing')).toThrow();
  });
});

describe('parseComponents', () => {
  it('accepts JSON and strips namespaces from keys', () => {
    expect(parseComponents('{"minecraft:dyed_color":16711680,"damage":3,"max_damage":10}')).toEqual({
      dyed_color: 16711680, damage: 3, max_damage: 10,
    });
  });

  it('accepts SNBT and normalizes ids', () => {
    expect(parseComponents('{trim:{material:quartz,pattern:"minecraft:sentry"},enchantments:{sharpness:5},charged_projectiles:[{id:firework_rocket}]}')).toEqual({
      trim: { material: 'minecraft:quartz', pattern: 'minecraft:sentry' },
      enchantments: { 'minecraft:sharpness': 5 },
      charged_projectiles: ['minecraft:firework_rocket'],
    });
  });

  it('accepts legacy shapes', () => {
    expect(parseComponents('{dyed_color:{rgb:255},enchantments:{levels:{"minecraft:unbreaking":3}},custom_model_data:7,potion_contents:"healing",enchantment_glint_override:1b}')).toEqual({
      dyed_color: 255,
      enchantments: { 'minecraft:unbreaking': 3 },
      custom_model_data: { floats: [7], flags: [], strings: [], colors: [] },
      potion_contents: { potion: 'minecraft:healing' },
      enchantment_glint_override: true,
    });
  });

  it('allows empty custom_model_data strings (any string is valid there)', () => {
    expect(parseComponents('{custom_model_data:{strings:["","gem"]}}').custom_model_data?.strings).toEqual(['', 'gem']);
  });

  it('parses full custom_model_data and drops unknown components', () => {
    expect(parseComponents('{custom_model_data:{floats:[1.5],flags:[1b,false],strings:["a"],colors:[16711680]},lore:["x"]}')).toEqual({
      custom_model_data: { floats: [1.5], flags: [true, false], strings: ['a'], colors: [0xff0000] },
    });
  });

  it('parses equippable with namespaced asset_id', () => {
    expect(parseComponents('{equippable:{slot:chest,asset_id:"nexo:forest"}}')).toEqual({
      equippable: { slot: 'chest', asset_id: 'nexo:forest' },
    });
    expect(parseComponents('{"minecraft:equippable":{"slot":"head"}}')).toEqual({ equippable: { slot: 'head' } });
  });

  it('rejects equippable without a slot', () => {
    expect(() => parseComponents('{equippable:{asset_id:x}}')).toThrow(RenderError);
  });

  it('returns {} for empty input', () => {
    expect(parseComponents(undefined)).toEqual({});
    expect(parseComponents('  ')).toEqual({});
  });

  it('rejects oversized, malformed and mistyped input with BAD_COMPONENTS', () => {
    const cases = ['x'.repeat(MAX_COMPONENTS_LENGTH + 1), '{nope', '[1,2]', '{damage:"a"}'];
    for (const raw of cases) {
      try {
        parseComponents(raw);
        expect.unreachable(`should throw for ${raw.slice(0, 20)}`);
      } catch (e) {
        expect(e).toBeInstanceOf(RenderError);
        expect((e as RenderError).code).toBe('BAD_COMPONENTS');
      }
    }
  });
});

describe('canonicalKey', () => {
  it('ignores key order', () => {
    expect(canonicalKey({ b: 1, a: { d: [1], c: 2 } })).toBe(canonicalKey({ a: { c: 2, d: [1] }, b: 1 }));
  });
});

describe('parseComponents (banners, pots, heads)', () => {
  it('reads banner patterns (id or inline asset), base colour, pot decorations and a head profile', () => {
    const c = parseComponents(
      '{banner_patterns:[{pattern:"creeper",color:"black"},{pattern:{asset_id:"my:flower"},color:"lime"}],base_color:"red",' +
        'pot_decorations:["brick","angler_pottery_sherd"],profile:{name:"Notch"}}',
    );
    expect(c.banner_patterns).toEqual([{ pattern: 'minecraft:creeper', color: 'black' }, { pattern: 'my:flower', color: 'lime' }]);
    expect(c.base_color).toBe('red');
    expect(c.pot_decorations).toEqual(['minecraft:brick', 'minecraft:angler_pottery_sherd']);
    expect(c.profile).toEqual({ name: 'Notch' });
  });

  it('rejects unknown dye colours', () => {
    expect(() => parseComponents('{base_color:"sparkly"}')).toThrow(RenderError);
  });
});

describe('painting/variant', () => {
  it('ignores an inline (non-string) variant instead of rejecting the request', () => {
    expect(parseComponents('{"painting/variant":{"width":2,"height":1,"asset_id":"x"}}')['painting/variant']).toBeUndefined();
  });
  it('parses a painting variant id', () => {
    expect(parseComponents('{"painting/variant":"skeleton"}')['painting/variant']).toBe('minecraft:skeleton');
    expect(parseComponents('{"minecraft:painting/variant":"minecraft:kebab"}')['painting/variant']).toBe('minecraft:kebab');
  });
});

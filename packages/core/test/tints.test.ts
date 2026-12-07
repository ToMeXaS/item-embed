import { describe, it, expect } from 'vitest';
import { resolveTint } from '../src/tints';
import type { EvalContext } from '../src/evaluator';
import type { Components } from '../src/components';
import { fixturePack, makePng } from './helpers';

const ctx = (components: Components = {}): EvalContext => ({ components, display: 'gui', use: 0 });
const empty = fixturePack({});

describe('resolveTint', () => {
  it('constant', () => {
    expect(resolveTint({ type: 'minecraft:constant', value: -16777216 + 0x00ff00 }, ctx(), empty)).toBe(0x00ff00);
  });

  it('dye uses dyed_color or default', () => {
    expect(resolveTint({ type: 'minecraft:dye', default: -6265536 }, ctx(), empty)).toBe(0xa06540);
    expect(resolveTint({ type: 'minecraft:dye', default: -6265536 }, ctx({ dyed_color: 0xff0000 }), empty)).toBe(0xff0000);
  });

  it('potion uses custom_color or default', () => {
    expect(resolveTint({ type: 'potion', default: 0x123456 }, ctx({ potion_contents: { custom_color: 0xabcdef } }), empty)).toBe(0xabcdef);
    expect(resolveTint({ type: 'potion', default: 0x123456 }, ctx({ potion_contents: { potion: 'minecraft:healing' } }), empty)).toBe(0x123456);
  });

  it('custom_model_data colours by index', () => {
    const c = ctx({ custom_model_data: { floats: [], flags: [], strings: [], colors: [0x111111, 0x222222] } });
    expect(resolveTint({ type: 'custom_model_data', index: 1, default: 0 }, c, empty)).toBe(0x222222);
    expect(resolveTint({ type: 'custom_model_data', index: 5, default: 0x333333 }, c, empty)).toBe(0x333333);
  });

  it('grass samples the colormap', () => {
    const pack = fixturePack({
      'assets/minecraft/textures/colormap/grass.png': makePng(256, 256, (x, y) => [x, y, 7, 255]),
    });
    // temperature 0.5, downfall 1.0 → x = 0.5*255 = 127, y = (1 - 0.5)*255 = 127
    expect(resolveTint({ type: 'minecraft:grass', temperature: 0.5, downfall: 1 }, ctx(), pack)).toBe((127 << 16) | (127 << 8) | 7);
  });

  it('unsupported sources fall back to default, or white', () => {
    expect(resolveTint({ type: 'minecraft:firework', default: 0x8a8a8a }, ctx(), empty)).toBe(0x8a8a8a);
    expect(resolveTint({ type: 'minecraft:team' }, ctx(), empty)).toBe(0xffffff);
  });
});

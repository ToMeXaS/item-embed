import { describe, it, expect } from 'vitest';
import { blockItem, paintingSize } from '../src/block-data';

describe('block data', () => {
  it('maps items to the block they place, with its default state', () => {
    expect(blockItem('oak_door')).toEqual({ block: 'minecraft:oak_door', state: expect.objectContaining({ half: 'lower', open: 'false' }), tall: true });
    expect(blockItem('minecraft:oak_sign')?.block).toBe('minecraft:oak_sign');
    expect(blockItem('cauldron')?.tall).toBe(false);
    expect(blockItem('diamond_sword')).toBeUndefined();
  });
  it('knows painting sizes in blocks', () => {
    expect(paintingSize('kebab')).toEqual([1, 1]);
    expect(paintingSize('minecraft:wanderer')).toEqual([1, 2]);
    expect(paintingSize('nope')).toBeUndefined();
  });
});

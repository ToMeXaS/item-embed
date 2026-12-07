import { describe, it, expect } from 'vitest';
import { itemOptions, pickItemForPack } from '../src/api/pack-items';

const ids = ['minecraft:diamond_sword', 'nexo:sofa', 'minecraft:paper', 'nexo:forest_sword', 'other:thing'];

describe('itemOptions', () => {
  it('lists custom namespaces first (sorted), then vanilla without the minecraft: prefix', () => {
    expect(itemOptions(ids)).toEqual(['nexo:forest_sword', 'nexo:sofa', 'other:thing', 'diamond_sword', 'paper']);
  });
});

describe('pickItemForPack', () => {
  it('keeps a custom item the pack has', () => {
    expect(pickItemForPack('nexo:sofa', ids)).toBe('nexo:sofa');
  });

  it('switching to a pack with custom items lands on its first custom item (even if the current vanilla item exists there)', () => {
    expect(pickItemForPack('diamond_sword', ids)).toBe('nexo:forest_sword');
    expect(pickItemForPack('nexo:gone', ids)).toBe('nexo:forest_sword');
  });

  it('keeps a vanilla item when the pack has no custom items', () => {
    expect(pickItemForPack('paper', ['minecraft:paper', 'minecraft:diamond_sword'])).toBe('paper');
  });

  it('falls back to diamond_sword when the pack has no custom items and the item is missing', () => {
    expect(pickItemForPack('nexo:sofa', ['minecraft:diamond_sword'])).toBe('diamond_sword');
  });
});

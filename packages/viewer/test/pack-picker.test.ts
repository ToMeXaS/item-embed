import { describe, it, expect } from 'vitest';
import { listMove, packEntry } from '../src/api/pack-picker';

describe('packEntry (how a pack shows in the picker)', () => {
  it('shows vanilla as Minecraft, with a grass block', () => {
    expect(packEntry('vanilla')).toEqual({ name: 'Vanilla', note: 'Minecraft’s own items', icon: 'minecraft:grass_block' });
  });
  it('shows an uploaded pack by its id, with a chest (your server’s items)', () => {
    expect(packEntry('nexo-live')).toEqual({ name: 'nexo-live', note: 'Uploaded by your server', icon: 'minecraft:chest' });
  });
});

describe('listMove (arrow keys in the pack list)', () => {
  it('steps up and down, stopping at the ends', () => {
    expect(listMove(0, 'ArrowDown', 3)).toBe(1);
    expect(listMove(2, 'ArrowDown', 3)).toBe(2);
    expect(listMove(1, 'ArrowUp', 3)).toBe(0);
    expect(listMove(0, 'ArrowUp', 3)).toBe(0);
  });
  it('jumps to the first and last with Home and End', () => {
    expect(listMove(1, 'Home', 3)).toBe(0);
    expect(listMove(1, 'End', 3)).toBe(2);
  });
  it('leaves other keys alone', () => {
    expect(listMove(1, 'a', 3)).toBeNull();
  });
});

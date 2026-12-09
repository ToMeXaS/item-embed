import { describe, it, expect } from 'vitest';
import { emptySlotCount } from '../src/api/grid-fill';

describe('emptySlotCount', () => {
  it('fills the visible rows when there are few items', () => {
    expect(emptySlotCount(0, 9, 6)).toBe(54);
    expect(emptySlotCount(5, 9, 6)).toBe(49);
  });

  it('completes the last row of a longer list', () => {
    expect(emptySlotCount(100, 9, 6)).toBe(8); // 12 rows: 108 slots
    expect(emptySlotCount(108, 9, 6)).toBe(0);
  });

  it('adds nothing while the grid has no width', () => {
    expect(emptySlotCount(5, 0, 6)).toBe(0);
  });
});

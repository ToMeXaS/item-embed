import { describe, it, expect } from 'vitest';
import { fittedRows } from '../src/api/grid-fill';

describe('fittedRows (the inventory grows to fill its column, in whole rows of slots)', () => {
  it('is as many whole 40 px rows as fit', () => {
    expect(fittedRows(400, 40, 4)).toBe(10);
    expect(fittedRows(439, 40, 4)).toBe(10); // never a half row
  });
  it('keeps a few rows even when squeezed', () => {
    expect(fittedRows(60, 40, 4)).toBe(4);
    expect(fittedRows(0, 40, 4)).toBe(4);
  });
});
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

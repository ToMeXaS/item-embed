import { describe, it, expect } from 'vitest';
import { activeSection } from '../src/api/toc';

describe('activeSection (the section the menu marks as being read)', () => {
  // section tops in px from the top of the viewport; the reading line is 120 px down
  it('is the last section whose top has passed the reading line', () => {
    expect(activeSection([-900, -200, 80, 700], 120, false)).toBe(2);
    expect(activeSection([-900, -200, 300, 700], 120, false)).toBe(1);
  });
  it('is the first section before any has reached the line (still in the playground above)', () => {
    expect(activeSection([400, 1200, 2000], 120, false)).toBe(0);
  });
  it('is the last section at the bottom of the page, even if it is too short to reach the line', () => {
    expect(activeSection([-900, -200, 300, 700], 120, true)).toBe(3);
  });
  it('is -1 without sections', () => {
    expect(activeSection([], 120, false)).toBe(-1);
  });
});

import { describe, it, expect } from 'vitest';
import { fitToBlock, FORM3D_DISPLAY } from '../src/form3d-mesh';
import type { Quad } from '../src/geometry';

const quad = (ys: number[]): Quad => ({ positions: [[0, ys[0], 0], [32, ys[1], 0], [32, ys[2], 8], [0, ys[3], 8]], uvs: [[0, 0], [1, 0], [1, 1], [0, 1]], normal: [0, 1, 0], texture: 't', tint: 0xffffff, shade: true });

describe('fitToBlock', () => {
  it('centres and shrinks the largest side to 16', () => {
    const [q] = fitToBlock([quad([0, 0, 16, 16])]);
    const xs = q.positions.map((p) => p[0]);
    expect(Math.min(...xs)).toBeCloseTo(0);
    expect(Math.max(...xs)).toBeCloseTo(16);
    expect(q.positions[0][1]).toBeCloseTo(4); // y 0..16 scaled by 0.5, centred on 8
  });
  it('never grows small things', () => {
    const [q] = fitToBlock([{ ...quad([0, 0, 0, 0]), positions: [[0, 0, 0], [4, 0, 0], [4, 0, 4], [0, 0, 4]] }]);
    expect(q.positions[1][0] - q.positions[0][0]).toBeCloseTo(4);
  });
  it('uses a block-like inventory view', () => {
    expect(FORM3D_DISPLAY.gui).toEqual({ rotation: [30, 225, 0], translation: [0, 0, 0], scale: [0.625, 0.625, 0.625] });
  });
});

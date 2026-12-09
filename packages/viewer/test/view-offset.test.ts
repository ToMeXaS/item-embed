import { describe, it, expect } from 'vitest';
import { clampOffset, draggedOffset, offsetKeeping, offsetLimit } from '../src/scene/view-offset';

/** A model small enough that only its centre counts (the old fixed limit). */
const TINY = { x: 0.5, y: 0.5 };

describe('view offset (moving the item on screen; the camera keeps orbiting its centre)', () => {
  it('follows a drag as a fraction of the canvas', () => {
    expect(draggedOffset({ x: 0, y: 0 }, 100, -50, 400, 200, TINY)).toEqual({ x: 0.25, y: -0.25 });
    expect(draggedOffset({ x: 0.1, y: 0.1 }, -40, 20, 400, 200, TINY)).toEqual({ x: 0, y: 0.2 });
  });

  it('keeps part of the model on screen: its centre may leave the view by up to its on-screen radius', () => {
    expect(clampOffset({ x: 0.9, y: -0.7 }, TINY)).toEqual({ x: 0.5, y: -0.5 });
    expect(clampOffset({ x: 0.2, y: -0.3 }, TINY)).toEqual({ x: 0.2, y: -0.3 });
    expect(clampOffset({ x: 1.4, y: -0.9 }, { x: 1.5, y: 1 })).toEqual({ x: 1.4, y: -0.9 });
  });

  it('the limit grows as the model fills more of the view (zoomed in)', () => {
    // radius 0.5 at distance 3.2, fov 30°, square view: the model spans about a third of the view
    const far = offsetLimit(0.5, 3.2, 30, 1);
    const near = offsetLimit(0.5, 0.8, 30, 1);
    expect(far.y).toBeCloseTo(0.5 + 0.5 / (2 * 3.2 * Math.tan((15 * Math.PI) / 180)));
    expect(near.y).toBeGreaterThan(far.y * 2);
    // a wide view: the same radius is a smaller fraction of the width
    expect(offsetLimit(0.5, 3.2, 30, 2).x - 0.5).toBeCloseTo((far.y - 0.5) / 2);
  });


  it('moves the view so a projected point lands back under the pointer (NDC in, frame fractions out)', () => {
    // zoomed deep into an edge, the item's centre ends far outside the view: allowed while the model fills it
    expect(offsetKeeping({ x: 0.9, y: 0 }, { x: -0.5, y: 0 }, { x: -0.9, y: 0 }, { x: 2, y: 2 })).toEqual({ x: 1.1, y: 0 });
    // the point drew 0.2 NDC (a tenth of the view) right of and 0.1 NDC below the pointer: shift left and up
    expect(offsetKeeping({ x: 0, y: 0 }, { x: 0.3, y: 0 }, { x: 0.5, y: -0.1 }, { x: 5, y: 5 })).toEqual({ x: -0.1, y: -0.05 });
    expect(offsetKeeping({ x: 0.2, y: 0.1 }, { x: 0, y: 0 }, { x: 0, y: 0 }, { x: 5, y: 5 })).toEqual({ x: 0.2, y: 0.1 });
  });
});

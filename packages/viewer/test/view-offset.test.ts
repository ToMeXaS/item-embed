import { describe, it, expect } from 'vitest';
import { clampOffset, draggedOffset, zoomAnchoredOffset } from '../src/scene/view-offset';

describe('view offset (moving the item on screen; the camera keeps orbiting its centre)', () => {
  it('follows a drag as a fraction of the canvas', () => {
    expect(draggedOffset({ x: 0, y: 0 }, 100, -50, 400, 200)).toEqual({ x: 0.25, y: -0.25 });
    expect(draggedOffset({ x: 0.1, y: 0.1 }, -40, 20, 400, 200)).toEqual({ x: 0, y: 0.2 });
  });

  it('never lets the item leave the view', () => {
    expect(clampOffset({ x: 0.9, y: -0.7 })).toEqual({ x: 0.5, y: -0.5 });
    expect(clampOffset({ x: 0.2, y: -0.3 })).toEqual({ x: 0.2, y: -0.3 });
  });

  it('zooming over the model keeps the point under the pointer where it is', () => {
    // item centred, pointer a quarter right: zooming in 2x pushes the item a quarter left so that point stays put
    expect(zoomAnchoredOffset({ x: 0, y: 0 }, { x: 0.25, y: 0 }, 2)).toEqual({ x: -0.25, y: 0 });
    // zooming out 2x from there brings it back
    expect(zoomAnchoredOffset({ x: -0.25, y: 0 }, { x: 0.25, y: 0 }, 0.5)).toEqual({ x: 0, y: 0 });
    // pointer right on the item's centre: nothing moves
    expect(zoomAnchoredOffset({ x: 0.1, y: 0.2 }, { x: 0.1, y: 0.2 }, 3)).toEqual({ x: 0.1, y: 0.2 });
  });
});

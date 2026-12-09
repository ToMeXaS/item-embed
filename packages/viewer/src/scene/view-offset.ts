/**
 * Where the item sits on screen, as a fraction of the canvas from its centre (x right, y down). Moving the item
 * shifts the rendered view instead of the camera's orbit point, so rotating always spins the item about its own
 * centre wherever it has been moved to.
 */
export interface ViewOffset { x: number; y: number }

/**
 * How far the item's centre may sit from the view's centre, per axis: the view's half size plus the model's
 * on-screen radius, so some of the model always stays in view. Zoomed in, the model is large on screen and its
 * centre can be far outside the view while you look at one of its edges.
 *
 * `radius`: the model's bounding radius (scene units); `distance`: camera to model centre; `fovDeg`: vertical
 * field of view; `aspect`: width / height.
 */
export function offsetLimit(radius: number, distance: number, fovDeg: number, aspect: number): ViewOffset {
  const viewHeight = 2 * distance * Math.tan((fovDeg * Math.PI) / 360); // scene units at the model's distance
  const r = distance > 0 ? radius / viewHeight : 0;
  return { x: 0.5 + r / aspect, y: 0.5 + r };
}

export const clampOffset = (o: ViewOffset, limit: ViewOffset): ViewOffset => ({
  x: Math.max(-limit.x, Math.min(limit.x, o.x)),
  y: Math.max(-limit.y, Math.min(limit.y, o.y)),
});

/** After dragging by (dx, dy) pixels on a w × h canvas. */
export const draggedOffset = (o: ViewOffset, dx: number, dy: number, w: number, h: number, limit: ViewOffset): ViewOffset =>
  clampOffset({ x: o.x + dx / w, y: o.y + dy / h }, limit);

/**
 * The offset that puts a model point drawn at `drawn` (NDC, y up) back under the pointer at `pointer` (NDC): the
 * view offset shifts the whole image, so the difference is exact whatever the point's depth.
 */
export const offsetKeeping = (o: ViewOffset, pointer: { x: number; y: number }, drawn: { x: number; y: number }, limit: ViewOffset): ViewOffset =>
  clampOffset({ x: o.x + (pointer.x - drawn.x) / 2, y: o.y - (pointer.y - drawn.y) / 2 }, limit);

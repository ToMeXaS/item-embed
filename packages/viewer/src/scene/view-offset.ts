/**
 * Where the item sits on screen, as a fraction of the canvas from its centre (x right, y down). Moving the item
 * shifts the rendered view instead of the camera's orbit point, so rotating always spins the item about its own
 * centre wherever it has been moved to.
 */
export interface ViewOffset { x: number; y: number }

const LIMIT = 0.5; // the item's centre stays inside the canvas

export const clampOffset = (o: ViewOffset): ViewOffset => ({
  x: Math.max(-LIMIT, Math.min(LIMIT, o.x)),
  y: Math.max(-LIMIT, Math.min(LIMIT, o.y)),
});

/** After dragging by (dx, dy) pixels on a w × h canvas. */
export const draggedOffset = (o: ViewOffset, dx: number, dy: number, w: number, h: number): ViewOffset =>
  clampOffset({ x: o.x + dx / w, y: o.y + dy / h });

/**
 * After zooming by `scale` (old camera distance / new) with the pointer at `cursor` (same units): the model scales
 * about its centre's screen position, so shift it to keep the point under the pointer still.
 */
export const zoomAnchoredOffset = (o: ViewOffset, cursor: ViewOffset, scale: number): ViewOffset =>
  clampOffset({ x: cursor.x - (cursor.x - o.x) * scale, y: cursor.y - (cursor.y - o.y) * scale });

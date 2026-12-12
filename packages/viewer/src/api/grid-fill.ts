/**
 * Empty slots to add after `items` so the grid looks like Minecraft's creative inventory: the visible rows are
 * always full, and the last row is completed.
 */
export function emptySlotCount(items: number, columns: number, visibleRows: number): number {
  if (columns <= 0) return 0;
  const rows = Math.max(visibleRows, Math.ceil(items / columns));
  return rows * columns - items;
}

/** Whole rows of `slotSize` px slots that fit in `available` px (never a half row), at least `minRows`. */
export function fittedRows(available: number, slotSize: number, minRows: number): number {
  return Math.max(minRows, Math.floor(available / slotSize));
}

/** Re-pads `grid` (a CSS grid of fixed-size slots) with inert empty slots; call after its items or size change. */
export function padGrid(grid: HTMLElement, slotSize: number): void {
  grid.querySelectorAll(':scope > .empty-slot').forEach((pad) => pad.remove());
  const columns = Math.floor(grid.clientWidth / slotSize);
  const visibleRows = Math.max(1, Math.round(grid.clientHeight / slotSize));
  const count = emptySlotCount(grid.childElementCount, columns, visibleRows);
  const pads = Array.from({ length: count }, () => {
    const s = document.createElement('span');
    s.className = 'empty-slot';
    s.setAttribute('aria-hidden', 'true');
    return s;
  });
  grid.append(...pads);
}

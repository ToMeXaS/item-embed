/** How a pack shows in the picker: a name, a short note under it, and an item whose icon stands for it. */
export interface PackEntry { name: string; note: string; icon: string }

export function packEntry(id: string): PackEntry {
  return id === 'vanilla'
    ? { name: 'Vanilla', note: 'Minecraft’s own items', icon: 'minecraft:grass_block' }
    : { name: id, note: 'Uploaded by your server', icon: 'minecraft:chest' };
}

/** The option an arrow, Home or End key moves to in a list of `count` (stops at the ends); null for other keys. */
export function listMove(index: number, key: string, count: number): number | null {
  switch (key) {
    case 'ArrowDown': return Math.min(count - 1, index + 1);
    case 'ArrowUp': return Math.max(0, index - 1);
    case 'Home': return 0;
    case 'End': return count - 1;
    default: return null;
  }
}

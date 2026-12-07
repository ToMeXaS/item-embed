const withNs = (id: string) => (id.includes(':') ? id : `minecraft:${id}`);
const isVanilla = (id: string) => id.startsWith('minecraft:');

/** Custom (non-minecraft) items first so a pack's own items are easy to find, then vanilla without its prefix. */
export function itemOptions(ids: string[]): string[] {
  const custom = ids.filter((id) => !isVanilla(id)).sort();
  const vanilla = ids.filter(isVanilla).map((id) => id.slice('minecraft:'.length)).sort();
  return [...custom, ...vanilla];
}

/**
 * Item to show after switching to a pack. A pack with custom items lands on one of them (keeping the current
 * item only if it is one of that pack's custom items); a vanilla-only pack keeps the current item if present.
 */
export function pickItemForPack(current: string, ids: string[]): string {
  const custom = ids.filter((id) => !isVanilla(id)).sort();
  const present = current !== '' && ids.includes(withNs(current));
  if (custom.length > 0) return present && !isVanilla(withNs(current)) ? current : custom[0];
  return present ? current : 'diamond_sword';
}

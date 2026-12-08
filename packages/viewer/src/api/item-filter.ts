import type { Slot } from './embed-url';

const SLOT_MATCH: Partial<Record<Slot, RegExp>> = {
  helmet: /(_helmet|_head|_skull|carved_pumpkin)$/,
  chestplate: /(_chestplate|elytra)$/,
  leggings: /_leggings$/,
  boots: /_boots$/,
};

const ns = (id: string) => id.slice(0, id.indexOf(':'));
const isVanilla = (id: string) => id.startsWith('minecraft:');

/** Custom namespaces first (so a pack's own items lead), then minecraft; alphabetical within each. */
function order(ids: string[]): string[] {
  return [...ids.filter((i) => !isVanilla(i)).sort(), ...ids.filter(isVanilla).sort()];
}

export function namespaces(ids: string[]): string[] {
  const set = [...new Set(ids.map(ns))];
  return [...set.filter((n) => n !== 'minecraft').sort(), ...(set.includes('minecraft') ? ['minecraft'] : [])];
}

/** Every word of the query must appear in the id; namespace and slot narrow further. */
export function filterItems(ids: string[], f: { query?: string; namespace?: string; slot?: Slot }): string[] {
  const words = (f.query ?? '').toLowerCase().split(/\s+/).filter(Boolean);
  const slotRe = f.slot ? SLOT_MATCH[f.slot] : undefined;
  return order(
    ids.filter((id) => {
      if (f.namespace && ns(id) !== f.namespace) return false;
      if (slotRe && !slotRe.test(id)) return false;
      const hay = id.toLowerCase();
      return words.every((w) => hay.includes(w));
    }),
  );
}

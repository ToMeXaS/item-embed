import type { Slot } from './embed-url';

const SLOT_MATCH: Partial<Record<Slot, RegExp>> = {
  helmet: /(_helmet|_head|_skull|carved_pumpkin)$/,
  chestplate: /(_chestplate|elytra)$/,
  leggings: /_leggings$/,
  boots: /_boots$/,
};

/** A model a pack hides behind custom_model_data on an item (GET /api/items `variants`). */
export interface Variant { item: string; components: string; label: string }

/** Grid key for a variant: its item plus the label's value part, e.g. `minecraft:feather#3`. */
export const variantKey = (v: Variant) => `${v.item}#${v.label.slice(v.label.lastIndexOf('#') + 1)}`;

const ns = (id: string) => id.slice(0, id.indexOf(':'));
const baseItem = (key: string) => key.split('#')[0];
/** Plain vanilla items; variants come from the pack even when they live on a vanilla item. */
const isVanilla = (id: string) => id.startsWith('minecraft:') && !id.includes('#');

/**
 * The pack's own entries first (custom namespaces and variants), then vanilla. Each keeps the order it came in:
 * the server lists items in Minecraft's creative-inventory order.
 */
function order(ids: string[]): string[] {
  return [...ids.filter((i) => !isVanilla(i)), ...ids.filter(isVanilla)];
}

export function namespaces(ids: string[]): string[] {
  const set = [...new Set(ids.map(ns))];
  return [...set.filter((n) => n !== 'minecraft').sort(), ...(set.includes('minecraft') ? ['minecraft'] : [])];
}

/** Every word of the query must appear in the id or its display name; namespace and slot narrow further. */
export function filterItems(ids: string[], f: { query?: string; namespace?: string; slot?: Slot; names?: Readonly<Record<string, string>> }): string[] {
  const words = (f.query ?? '').toLowerCase().split(/\s+/).filter(Boolean);
  const slotRe = f.slot ? SLOT_MATCH[f.slot] : undefined;
  return order(
    ids.filter((id) => {
      if (f.namespace && ns(id) !== f.namespace) return false;
      if (slotRe && !slotRe.test(baseItem(id))) return false;
      const hay = `${id} ${f.names?.[id] ?? ''}`.toLowerCase();
      return words.every((w) => hay.includes(w));
    }),
  );
}

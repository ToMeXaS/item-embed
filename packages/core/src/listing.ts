import { readJson, type Pack } from './pack';
import { stripNs, withNs } from './ids';
import { CREATIVE_ORDER } from './creative-order';
import { canonicalKey, parseComponents, type Components } from './components';
import type { ItemManifest } from './manifest';
import { renderItem } from './render';

/** A model reachable only through custom_model_data (how Nexo and similar plugins add items to vanilla ones). */
export interface ItemVariant {
  item: string;
  /** SNBT components that select this variant, ready for the `components` parameter. */
  components: string;
  /** Short human label, e.g. `feather #3`. */
  label: string;
  /** The model the variant shows. */
  model: string;
}

export interface ItemListing {
  items: string[];
  variants: ItemVariant[];
  /** Display names of manifest items, by id. */
  names: Record<string, string>;
}

const ITEMS_JSON = /^assets\/([^/]+)\/items\/(.+)\.json$/;

type Node = Record<string, unknown>;
const isNode = (v: unknown): v is Node => typeof v === 'object' && v !== null && !Array.isArray(v);
const nodeType = (n: Node) => stripNs(String(n.type ?? ''));

/** custom_model_data values chosen so far, by list and index. */
interface Cmd { floats: Map<number, number>; flags: Map<number, boolean>; strings: Map<number, string> }
const emptyCmd = (): Cmd => ({ floats: new Map(), flags: new Map(), strings: new Map() });
const withValue = <K extends keyof Cmd>(cmd: Cmd, list: K, index: number, value: Cmd[K] extends Map<number, infer V> ? V : never): Cmd => {
  const next = { floats: new Map(cmd.floats), flags: new Map(cmd.flags), strings: new Map(cmd.strings) };
  (next[list] as Map<number, unknown>).set(index, value);
  return next;
};
const isEmpty = (c: Cmd) => c.floats.size + c.flags.size + c.strings.size === 0;

const floatSnbt = (n: number) => `${Number.isInteger(n) ? n.toFixed(1) : String(n)}f`;
const floatLabel = (n: number) => String(n);

/** Dense list up to the highest set index, unset entries at the property's default. */
function dense<T>(m: Map<number, T>, fill: T): T[] {
  const out: T[] = [];
  for (let i = 0; i <= Math.max(-1, ...m.keys()); i++) out.push(m.has(i) ? m.get(i)! : fill);
  return out;
}

function cmdSnbt(c: Cmd): string {
  const parts: string[] = [];
  if (c.floats.size) parts.push(`floats:[${dense(c.floats, 0).map(floatSnbt).join(',')}]`);
  if (c.flags.size) parts.push(`flags:[${dense(c.flags, false).join(',')}]`);
  if (c.strings.size) parts.push(`strings:[${dense(c.strings, '').map((s) => JSON.stringify(s)).join(',')}]`);
  return `{custom_model_data:{${parts.join(',')}}}`;
}

function cmdLabel(c: Cmd): string {
  return [...[...c.floats.values()].map(floatLabel), ...c.flags.values(), ...c.strings.values()].map(String).join(',');
}

/** The model a leaf shows (composites: their first model; special: their base). */
function leafModel(n: Node): string | undefined {
  switch (nodeType(n)) {
    case 'model': return typeof n.model === 'string' ? withNs(n.model) : undefined;
    case 'special': return typeof n.base === 'string' ? withNs(n.base) : undefined;
    case 'composite': {
      for (const m of Array.isArray(n.models) ? n.models : []) {
        const found = isNode(m) ? leafModel(m) : undefined;
        if (found) return found;
      }
      return undefined;
    }
    default: return undefined;
  }
}

/**
 * Every model reachable by setting custom_model_data, with the values that reach it. Other properties' branches
 * are all explored (keeping the values chosen so far); fallbacks add no value, so they never make a variant.
 */
function walk(n: Node, cmd: Cmd, out: { cmd: Cmd; model: string }[]): void {
  const cmdProp = stripNs(String(n.property ?? '')) === 'custom_model_data';
  const index = typeof n.index === 'number' ? n.index : 0;
  const child = (v: unknown, c: Cmd) => { if (isNode(v)) walk(v, c, out); };
  switch (nodeType(n)) {
    case 'range_dispatch': {
      const scale = typeof n.scale === 'number' && n.scale !== 0 ? n.scale : 1;
      for (const e of Array.isArray(n.entries) ? n.entries : []) {
        if (!isNode(e) || typeof e.threshold !== 'number') continue;
        child(e.model, cmdProp ? withValue(cmd, 'floats', index, e.threshold / scale) : cmd);
      }
      child(n.fallback, cmd);
      return;
    }
    case 'select': {
      for (const c of Array.isArray(n.cases) ? n.cases : []) {
        if (!isNode(c)) continue;
        const when = Array.isArray(c.when) ? c.when[0] : c.when;
        child(c.model, cmdProp && typeof when === 'string' ? withValue(cmd, 'strings', index, when) : cmd);
      }
      child(n.fallback, cmd);
      return;
    }
    case 'condition':
      child(n.on_true, cmdProp ? withValue(cmd, 'flags', index, true) : cmd);
      child(n.on_false, cmd);
      return;
    default: {
      const model = leafModel(n);
      if (model && !isEmpty(cmd)) out.push({ cmd, model });
    }
  }
}

const CREATIVE_INDEX = new Map(CREATIVE_ORDER.map((id, i) => [`minecraft:${id}`, i]));

/**
 * Minecraft's own order: vanilla items as in the creative inventory, then vanilla items it leaves out (air,
 * written books…), then other namespaces; alphabetical where Minecraft has no order.
 */
export function minecraftOrder(a: string, b: string): number {
  const rank = (id: string) => (CREATIVE_INDEX.has(id) ? 0 : id.startsWith('minecraft:') ? 1 : 2);
  const ra = rank(a), rb = rank(b);
  if (ra !== rb) return ra - rb;
  if (ra === 0) return CREATIVE_INDEX.get(a)! - CREATIVE_INDEX.get(b)!;
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Whether items draw anything, by pack content (id and hash: layered packs are rebuilt per request, so not by
 * object), then item and components. The most recently used packs are kept.
 */
const drawnCache = new Map<string, Map<string, boolean>>();
const DRAWN_CACHE_PACKS = 16;

/**
 * Whether an item draws anything: not an empty model, not only textures below the cutout (Nexo's invisible GUI
 * buttons). Errors count as drawing something, so a broken item stays listed and shows its warning.
 */
function draws(pack: Pack, item: string, components: Components): boolean {
  const packKey = `${pack.id}|${pack.hash}`;
  let cache = drawnCache.get(packKey);
  if (cache) drawnCache.delete(packKey); // re-inserted below: most recent last
  else cache = new Map();
  drawnCache.set(packKey, cache);
  if (drawnCache.size > DRAWN_CACHE_PACKS) drawnCache.delete(drawnCache.keys().next().value!);
  const key = `${item}|${canonicalKey(components)}`;
  let drawn = cache.get(key);
  if (drawn === undefined) {
    try {
      drawn = renderItem(pack, item, { components }).quads.length > 0;
    } catch {
      drawn = true;
    }
    cache.set(key, drawn);
  }
  return drawn;
}

/** A definition's identity for duplicate detection: its JSON without tints (Nexo's older copies drop them). */
function shape(def: unknown): string {
  return JSON.stringify(def, (k, v) => (k === 'tints' ? undefined : v));
}

/**
 * The items a pack defines, for pickers, leaving out items that draw nothing: item definitions (older-path duplicates with the same model hidden,
 * keeping the shortest id) plus every custom_model_data variant as its own entry. With an item manifest, its visible
 * items lead (by their real ids, with names), and the definitions and variants they stand for are not repeated.
 */
export function listItems(pack: Pack, manifest?: ItemManifest): ItemListing {
  const defs = pack
    .list('assets/')
    .map((p) => ITEMS_JSON.exec(p))
    .filter((m): m is RegExpExecArray => m !== null)
    .map((m) => ({ id: `${m[1]}:${m[2]}`, def: readJson(pack, m[0]) }));

  // Nexo also writes older-path copies (nexo:nexo_tools/forest_axe beside nexo:forest_axe): the same name in a
  // folder, the same definition but for tints. Hide those; differently named items sharing a model are kept.
  const shapes = new Map(defs.map((d) => [d.id, shape(d.def)]));
  const isOlderCopy = (id: string) => {
    const slash = id.lastIndexOf('/');
    if (slash < 0) return false;
    const plain = `${id.slice(0, id.indexOf(':') + 1)}${id.slice(slash + 1)}`;
    return shapes.has(plain) && shapes.get(plain) === shapes.get(id);
  };
  // Items that draw nothing (air, Nexo's spacers and invisible GUI buttons) are left out. Checking renders each
  // item once per pack (under a second for all of vanilla), then the answer is cached.
  const items = defs
    .map((d) => d.id)
    .filter((id) => !isOlderCopy(id) && draws(pack, id, {}))
    .sort(minecraftOrder);

  const variants: ItemVariant[] = [];
  for (const id of items) {
    const def = defs.find((d) => d.id === id)!.def;
    if (!isNode(def) || !isNode(def.model)) continue;
    const found: { cmd: Cmd; model: string }[] = [];
    walk(def.model, emptyCmd(), found);
    const seen = new Set<string>();
    for (const { cmd, model } of found) {
      const components = cmdSnbt(cmd);
      if (seen.has(components)) continue;
      seen.add(components);
      if (!draws(pack, id, parseComponents(components))) continue;
      variants.push({ item: id, components, label: `${id.slice(id.indexOf(':') + 1)} #${cmdLabel(cmd)}`, model });
    }
  }
  if (!manifest) return { items, variants, names: {} };

  const key = (item: string, components: string) => `${item}|${canonicalKey(parseComponents(components))}`;
  const covered = new Set(manifest.items.map((i) => key(i.base, i.components)));
  const visible = manifest.items.filter((i) => !i.hidden && draws(pack, i.base, parseComponents(i.components)));
  return {
    items: [...visible.map((i) => i.id), ...items.filter((id) => !manifest.byId.has(id))],
    variants: variants.filter((v) => !covered.has(key(v.item, v.components))),
    names: Object.fromEntries(visible.filter((i) => i.name).map((i) => [i.id, i.name!])),
  };
}

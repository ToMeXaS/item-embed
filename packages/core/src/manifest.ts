import type { Pack } from './pack';
import { parseComponents, type Components } from './components';
import { RenderError } from './errors';
import { assetPath, ITEM_ID_RE, withNs } from './ids';

/** One of a server's custom items: its real id and name, and the vanilla item + components it is made of. */
export interface ManifestItem {
  id: string;
  name?: string;
  /** The item the server gives players (e.g. minecraft:feather). */
  base: string;
  /** SNBT/JSON components that turn the base item into this one ('' for none). */
  components: string;
  /** Kept out of item lists (GUI icons and the like); still renders by id. */
  hidden: boolean;
}

/** A pack's item manifest (written by a server plugin or by hand), indexed by id. */
export interface ItemManifest { version: 1; items: ManifestItem[]; byId: Map<string, ManifestItem> }

export const MAX_MANIFEST_ITEMS = 5000;

const bad = (message: string): never => {
  throw new RenderError('BAD_MANIFEST', message);
};

/**
 * Validates and indexes a manifest. Each base item must have a definition in `pack` (the pack the manifest belongs
 * to, layered over its parents). Throws RenderError('BAD_MANIFEST') saying what is wrong.
 */
export function parseManifest(json: unknown, pack: Pack): ItemManifest {
  if (typeof json !== 'object' || json === null || Array.isArray(json)) bad('manifest: expected a JSON object');
  const root = json as Record<string, unknown>;
  if (root.version !== 1) bad('manifest: "version" must be 1');
  if (!Array.isArray(root.items)) bad('manifest: "items" must be a list');
  const raw = root.items as unknown[];
  if (raw.length > MAX_MANIFEST_ITEMS) bad(`manifest: at most ${MAX_MANIFEST_ITEMS} items`);

  const items: ManifestItem[] = [];
  const byId = new Map<string, ManifestItem>();
  raw.forEach((entry, i) => {
    const at = `manifest item ${i}`;
    if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) bad(`${at}: expected an object`);
    const e = entry as Record<string, unknown>;
    if (typeof e.id !== 'string') bad(`${at}: "id" must be a string`);
    const id = withNs(e.id as string);
    if (!ITEM_ID_RE.test(id) || id.includes('..')) bad(`${at}: invalid id "${String(e.id)}"`);
    if (byId.has(id)) bad(`${at}: duplicate id ${id}`);
    if (e.name !== undefined && typeof e.name !== 'string') bad(`${at} (${id}): "name" must be a string`);
    if (typeof e.base !== 'string' || !e.base) bad(`${at} (${id}): "base" must be an item id`);
    const base = withNs(e.base as string);
    if (!ITEM_ID_RE.test(base) || base.includes('..') || !pack.read(assetPath(base, 'items', '.json'))) {
      bad(`${at} (${id}): base item ${base} has no item definition in this pack or its parents`);
    }
    if (e.components !== undefined && typeof e.components !== 'string') bad(`${at} (${id}): "components" must be an SNBT/JSON string`);
    const components = (e.components as string | undefined) ?? '';
    try {
      parseComponents(components);
    } catch (err) {
      bad(`${at} (${id}): invalid components: ${(err as Error).message}`);
    }
    const item: ManifestItem = { id, ...(e.name !== undefined ? { name: e.name as string } : {}), base, components, hidden: e.hidden === true };
    items.push(item);
    byId.set(id, item);
  });
  return { version: 1, items, byId };
}

/**
 * What to render for a requested item id: a manifest item's base item and components, with the request's components
 * merged over them (the request wins, key by key). Undefined when the id is not in the manifest.
 */
export function resolveManifestItem(m: ItemManifest | undefined, id: string, request: Components): { item: string; components: Components } | undefined {
  const entry = m?.byId.get(withNs(id));
  if (!entry) return undefined;
  return { item: entry.base, components: { ...parseComponents(entry.components), ...request } };
}

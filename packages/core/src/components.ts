import { RenderError } from './errors';
import { stripNs, withNs } from './ids';
import { DYE_COLORS, parseColor } from './colors';
import { parseSnbt } from './snbt';

export const MAX_COMPONENTS_LENGTH = 8192;

export interface CustomModelData { floats: number[]; flags: boolean[]; strings: string[]; colors: number[] }

export interface Components {
  dyed_color?: number;
  custom_model_data?: CustomModelData;
  item_model?: string;
  trim?: { material: string; pattern: string };
  damage?: number;
  max_damage?: number;
  potion_contents?: { potion?: string; custom_color?: number };
  charged_projectiles?: string[];
  enchantments?: Record<string, number>;
  enchantment_glint_override?: boolean;
  /** Where the item is worn and which equipment asset it shows (1.21.4+ `equippable`). */
  equippable?: { slot: string; asset_id?: string };
  /** Banner/shield pattern layers, bottom to top: pattern (asset) id and dye name. */
  banner_patterns?: { pattern: string; color: string }[];
  /** A shield's base dye (from the banner it was made with). */
  base_color?: string;
  /** Decorated pot sides as item ids, in Minecraft's order: back, left, right, front. */
  pot_decorations?: string[];
  /** A player head's owner (only noted: skins are not resolved here). */
  profile?: { name?: string };
  /** A painting's variant id (`painting/variant`). */
  'painting/variant'?: string;
}

type Obj = Record<string, unknown>;
const isObject = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const bad = (msg: string): never => {
  throw new RenderError('BAD_COMPONENTS', msg);
};
const num = (v: unknown, at: string): number => (typeof v === 'number' && Number.isFinite(v) ? v : bad(`${at}: expected a number`));
const str = (v: unknown, at: string): string => (typeof v === 'string' && v.length > 0 ? v : bad(`${at}: expected a string`));
const bool = (v: unknown, at: string): boolean => (typeof v === 'boolean' ? v : num(v, at) !== 0);
const color = (v: unknown, at: string): number => parseColor(v) ?? bad(`${at}: expected a colour`);
const dye = (v: unknown, at: string): string => {
  const name = stripNs(str(v, at));
  return name in DYE_COLORS ? name : bad(`${at}: unknown dye colour "${name}"`);
};
const arr = (v: unknown, at: string): unknown[] => (v === undefined ? [] : Array.isArray(v) ? v : bad(`${at}: expected a list`));

export function parseComponents(raw: string | undefined): Components {
  if (!raw || !raw.trim()) return {};
  if (raw.length > MAX_COMPONENTS_LENGTH) bad(`components longer than ${MAX_COMPONENTS_LENGTH} characters`);
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    try {
      parsed = parseSnbt(raw);
    } catch (e) {
      bad((e as Error).message);
    }
  }
  return normalizeComponents(parsed);
}

export function normalizeComponents(input: unknown): Components {
  if (!isObject(input)) bad('components must be an object');
  const out: Components = {};
  for (const [rawKey, v] of Object.entries(input as Obj)) {
    const key = stripNs(rawKey);
    switch (key) {
      case 'dyed_color':
        out.dyed_color = color(isObject(v) ? v.rgb : v, key);
        break;
      case 'custom_model_data':
        out.custom_model_data = customModelData(v);
        break;
      case 'item_model':
        out.item_model = withNs(str(v, key));
        break;
      case 'trim':
        if (!isObject(v)) bad('trim: expected an object');
        out.trim = { material: withNs(str((v as Obj).material, 'trim.material')), pattern: withNs(str((v as Obj).pattern, 'trim.pattern')) };
        break;
      case 'damage':
      case 'max_damage':
        out[key] = num(v, key);
        break;
      case 'potion_contents':
        if (typeof v === 'string') out.potion_contents = { potion: withNs(v) };
        else if (isObject(v)) {
          out.potion_contents = {};
          if (v.potion !== undefined) out.potion_contents.potion = withNs(str(v.potion, 'potion_contents.potion'));
          if (v.custom_color !== undefined) out.potion_contents.custom_color = color(v.custom_color, 'potion_contents.custom_color');
        } else bad('potion_contents: expected a string or object');
        break;
      case 'charged_projectiles':
        out.charged_projectiles = arr(v, key).map((p, i) =>
          withNs(typeof p === 'string' ? p : str(isObject(p) ? p.id : undefined, `charged_projectiles[${i}].id`)),
        );
        break;
      case 'enchantments': {
        if (!isObject(v)) bad('enchantments: expected an object');
        const levels = isObject((v as Obj).levels) ? ((v as Obj).levels as Obj) : (v as Obj);
        out.enchantments = Object.fromEntries(Object.entries(levels).map(([k, l]) => [withNs(k), num(l, `enchantments.${k}`)]));
        break;
      }
      case 'enchantment_glint_override':
        out.enchantment_glint_override = bool(v, key);
        break;
      case 'equippable': {
        if (!isObject(v)) bad('equippable: expected an object');
        const e = v as Obj;
        out.equippable = { slot: stripNs(str(e.slot, 'equippable.slot')) };
        if (e.asset_id !== undefined) out.equippable.asset_id = withNs(str(e.asset_id, 'equippable.asset_id'));
        break;
      }
      case 'banner_patterns':
        out.banner_patterns = arr(v, key).map((layer, i) => {
          if (!isObject(layer)) return bad(`banner_patterns[${i}]: expected an object`);
          // a registered pattern id, or an inline pattern whose asset_id names the texture
          const p = isObject(layer.pattern) ? layer.pattern.asset_id : layer.pattern;
          return { pattern: withNs(str(p, `banner_patterns[${i}].pattern`)), color: dye(layer.color, `banner_patterns[${i}].color`) };
        });
        break;
      case 'base_color':
        out.base_color = dye(v, key);
        break;
      case 'pot_decorations':
        out.pot_decorations = arr(v, key).slice(0, 4).map((id, i) => withNs(str(id, `pot_decorations[${i}]`)));
        break;
      case 'profile':
        out.profile = typeof v === 'string' ? { name: v } : isObject(v) && typeof v.name === 'string' ? { name: v.name } : {};
        break;
      case 'painting/variant':
        if (typeof v === 'string') out['painting/variant'] = withNs(v); // an inline variant object (26.x) is not supported: leave unset

        break;
      default:
        break; // not render-relevant
    }
  }
  return out;
}

function customModelData(v: unknown): CustomModelData {
  if (typeof v === 'number') return { floats: [v], flags: [], strings: [], colors: [] };
  if (!isObject(v)) return bad('custom_model_data: expected an object or number');
  return {
    floats: arr(v.floats, 'custom_model_data.floats').map((n, i) => num(n, `custom_model_data.floats[${i}]`)),
    flags: arr(v.flags, 'custom_model_data.flags').map((n, i) => bool(n, `custom_model_data.flags[${i}]`)),
    strings: arr(v.strings, 'custom_model_data.strings').map((n, i) => (typeof n === 'string' ? n : bad(`custom_model_data.strings[${i}]: expected a string`))),
    colors: arr(v.colors, 'custom_model_data.colors').map((n, i) => color(n, `custom_model_data.colors[${i}]`)),
  };
}

/** Stable JSON: object keys sorted recursively. */
export function canonicalKey(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalKey).join(',')}]`;
  if (isObject(value)) {
    return `{${Object.keys(value)
      .sort()
      .filter((k) => value[k] !== undefined)
      .map((k) => `${JSON.stringify(k)}:${canonicalKey(value[k])}`)
      .join(',')}}`;
  }
  return JSON.stringify(value);
}

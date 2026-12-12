import type { DisplayContext } from '@mcr/core/wire';
import type { GlintMode } from '../scene/view';

const DISPLAYS = ['gui', 'ground', 'fixed', 'head', 'thirdperson_righthand', 'thirdperson_lefthand',
  'firstperson_righthand', 'firstperson_lefthand', 'on_shelf', 'none'] as const;

export const PLAYER_SLOTS = ['helmet', 'chestplate', 'leggings', 'boots', 'mainhand', 'offhand'] as const;
export type PlayerSlot = (typeof PLAYER_SLOTS)[number];

export interface EmbedParams {
  item: string | null;
  components: string;
  pack: string;
  display: DisplayContext | 'none';
  autoRotate: number;
  glint: GlintMode;
  bg: string;
  ui: boolean;
  lighting: 'item' | 'studio';
  use: number;
  view: 'item' | 'player';
  skin: string;
  model: 'auto' | 'classic' | 'slim';
  /** 3d: items with a 3D form (armour) are shown as it. */
  form: '2d' | '3d';
  slots: Record<PlayerSlot, { item: string; components: string }>;
}

export interface SetMessage {
  type: 'mcr:set';
  item?: string; components?: string; pack?: string; display?: string; glint?: string;
  bg?: string; auto_rotate?: number | string; lighting?: string; use?: number | string;
  view?: string; skin?: string; model?: string; form?: string;
  helmet?: string; chestplate?: string; leggings?: string; boots?: string; mainhand?: string; offhand?: string;
  helmet_components?: string; chestplate_components?: string; leggings_components?: string;
  boots_components?: string; mainhand_components?: string; offhand_components?: string;
}

const oneOf = <T extends string>(v: string | null | undefined, options: readonly T[], fallback: T): T =>
  options.includes(v as T) ? (v as T) : fallback;
const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

function parseBg(v: string | null | undefined): string {
  if (!v || v === 'transparent') return 'transparent';
  const hex = v.replace(/^#/, '');
  return /^([0-9a-f]{3}|[0-9a-f]{6})$/i.test(hex) ? `#${hex.toLowerCase()}` : 'transparent';
}

function fromRecord(get: (k: string) => string | null | undefined, base?: EmbedParams): EmbedParams {
  const num = (k: string) => {
    const v = get(k);
    return v === null || v === undefined || v === '' ? undefined : Number(v);
  };
  const rot = num('auto_rotate');
  const use = num('use');
  return {
    item: get('item') ?? base?.item ?? null,
    components: get('components') ?? base?.components ?? '',
    pack: get('pack') || base?.pack || 'vanilla',
    display: oneOf(get('display'), DISPLAYS, base?.display ?? 'gui'),
    autoRotate: rot === undefined || Number.isNaN(rot) ? base?.autoRotate ?? 1 : Math.max(0, rot),
    glint: oneOf(get('glint'), ['auto', 'on', 'off'] as const, base?.glint ?? 'auto'),
    bg: get('bg') === undefined && base ? base.bg : parseBg(get('bg')),
    ui: get('ui') === undefined && base ? base.ui : get('ui') === '1',
    lighting: oneOf(get('lighting'), ['item', 'studio'] as const, base?.lighting ?? 'item'),
    use: use === undefined || Number.isNaN(use) ? base?.use ?? 0 : clamp(use, 0, 1),
    view: oneOf(get('view'), ['item', 'player'] as const, base?.view ?? 'item'),
    skin: get('skin') ?? base?.skin ?? '',
    model: oneOf(get('model'), ['auto', 'classic', 'slim'] as const, base?.model ?? 'auto'),
    form: oneOf(get('form'), ['2d', '3d'] as const, base?.form ?? '2d'),
    slots: Object.fromEntries(
      PLAYER_SLOTS.map((s) => [s, {
        item: get(s) ?? base?.slots[s].item ?? '',
        components: get(`${s}_components`) ?? base?.slots[s].components ?? '',
      }]),
    ) as EmbedParams['slots'],
  };
}

export function parseEmbedParams(search: string): EmbedParams {
  const q = new URLSearchParams(search);
  return fromRecord((k) => q.get(k));
}

export function applySet(current: EmbedParams, msg: SetMessage): EmbedParams {
  const record = msg as unknown as Record<string, unknown>;
  return fromRecord((k) => (record[k] === undefined ? undefined : String(record[k])), current);
}

/** Whether going from `prev` to `next` changes the mesh (a new fetch); the rest (bg, rotation, lighting) the view applies. */
export function needsReload(prev: EmbedParams, next: EmbedParams): boolean {
  const keys = ['item', 'components', 'pack', 'display', 'glint', 'use', 'view', 'skin', 'model', 'form'] as const;
  return keys.some((k) => next[k] !== prev[k]) || JSON.stringify(next.slots) !== JSON.stringify(prev.slots);
}

export function meshUrl(p: EmbedParams): string {
  const q = new URLSearchParams({ pack: p.pack, display: p.display === 'none' ? 'gui' : p.display, use: String(p.use) });
  if (p.components) q.set('components', p.components);
  if (p.form === '3d') q.set('form', '3d');
  return `/api/item/${encodeURIComponent(p.item ?? '')}/mesh?${q}`;
}

export function playerMeshUrl(p: EmbedParams): string {
  const q = new URLSearchParams({ pack: p.pack, model: p.model });
  if (p.skin) q.set('skin', p.skin);
  for (const s of PLAYER_SLOTS) {
    if (!p.slots[s].item) continue;
    q.set(s, p.slots[s].item);
    if (p.slots[s].components) q.set(`${s}_components`, p.slots[s].components);
  }
  return `/api/player/mesh?${q}`;
}

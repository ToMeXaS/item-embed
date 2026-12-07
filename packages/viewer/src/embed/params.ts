import type { DisplayContext } from '@mcr/core/wire';
import type { GlintMode } from '../scene/view';

const DISPLAYS = ['gui', 'ground', 'fixed', 'head', 'thirdperson_righthand', 'thirdperson_lefthand',
  'firstperson_righthand', 'firstperson_lefthand', 'on_shelf', 'none'] as const;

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
}

export interface SetMessage {
  type: 'mcr:set';
  item?: string; components?: string; pack?: string; display?: string; glint?: string;
  bg?: string; auto_rotate?: number | string; lighting?: string; use?: number | string;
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

export function meshUrl(p: EmbedParams): string {
  const q = new URLSearchParams({ pack: p.pack, display: p.display === 'none' ? 'gui' : p.display, use: String(p.use) });
  if (p.components) q.set('components', p.components);
  return `/api/item/${encodeURIComponent(p.item ?? '')}/mesh?${q}`;
}

import { buildComponents, DEFAULT_OPTIONS, type ItemOptions } from './item-options';

export const SLOTS = ['helmet', 'chestplate', 'leggings', 'boots', 'mainhand', 'offhand'] as const;
export type Slot = (typeof SLOTS)[number];

/** Something the playground configures: the shown item, or one player slot. */
export interface Target {
  item: string;
  options: ItemOptions;
  /** Hand-written SNBT; when set it replaces the option controls. */
  advanced: string | null;
}

export type PackSource = { mode: 'registered'; id: string } | { mode: 'url'; url: string; sha1: string };
export type Backdrop = 'transparent' | 'sky' | 'dark' | 'light';

export interface PlaygroundState {
  view: 'item' | 'player';
  pack: PackSource;
  item: Target;
  display: string;
  /** 3d: show the item's 3D form (armour); only offered when the server says it has one. */
  form: '2d' | '3d';
  skin: string;
  model: 'auto' | 'classic' | 'slim';
  slots: Record<Slot, Target>;
  /** transparent/sky leave the embed transparent (sky is a preview backdrop only). */
  bg: Backdrop;
  rotate: boolean;
}

const emptyTarget = (item = ''): Target => ({ item, options: { ...DEFAULT_OPTIONS }, advanced: null });

export function initialState(): PlaygroundState {
  return {
    view: 'item',
    pack: { mode: 'registered', id: 'vanilla' },
    item: emptyTarget('diamond_sword'),
    display: 'gui',
    form: '2d',
    skin: '',
    model: 'auto',
    slots: Object.fromEntries(SLOTS.map((s) => [s, emptyTarget()])) as Record<Slot, Target>,
    bg: 'transparent',
    rotate: true,
  };
}

export const componentsOf = (t: Target) => t.advanced ?? buildComponents(t.options);

/** `pack` (+ `pack_sha1`) for API and embed URLs; empty for the default vanilla pack. */
export function packQuery(s: PlaygroundState): URLSearchParams {
  const q = new URLSearchParams();
  if (s.pack.mode === 'registered') {
    if (s.pack.id !== 'vanilla') q.set('pack', s.pack.id);
  } else if (s.pack.url.trim()) {
    q.set('pack', s.pack.url.trim());
    if (s.pack.sha1.trim()) q.set('pack_sha1', s.pack.sha1.trim().toLowerCase());
  }
  return q;
}

const BG_HEX: Partial<Record<Backdrop, string>> = { dark: '1c2226', light: 'f4f6f7' };

/** The embed URL for the current state, with only non-default parameters. */
export function embedUrl(origin: string, s: PlaygroundState): string {
  const q = packQuery(s);
  if (s.view === 'player') {
    q.set('view', 'player');
    if (s.skin.trim()) q.set('skin', s.skin.trim());
    if (s.model !== 'auto') q.set('model', s.model);
    for (const slot of SLOTS) {
      const t = s.slots[slot];
      if (!t.item) continue;
      q.set(slot, t.item);
      const c = componentsOf(t);
      if (c) q.set(`${slot}_components`, c);
    }
  } else {
    q.set('item', s.item.item);
    const c = componentsOf(s.item);
    if (c) q.set('components', c);
    if (s.display !== 'gui') q.set('display', s.display);
    if (s.form === '3d') q.set('form', '3d');
  }
  if (BG_HEX[s.bg]) q.set('bg', BG_HEX[s.bg]!);
  if (!s.rotate) q.set('auto_rotate', '0');
  return `${origin}/embed/?${q}`;
}

import { buildComponents, DEFAULT_OPTIONS, type ItemOptions } from './item-options';
import type { SetMessage } from '../embed/params';

export const SLOTS = ['helmet', 'chestplate', 'leggings', 'boots', 'mainhand', 'offhand'] as const;
export type Slot = (typeof SLOTS)[number];

/** Something the playground configures: the shown item, or one player slot. */
export interface Target {
  item: string;
  options: ItemOptions;
  /** Hand-written SNBT; when set it replaces the option controls. */
  advanced: string | null;
}

/** A pack registered on the server (vanilla, or one the ItemEmbed plugin uploads). */
export type PackSource = { mode: 'registered'; id: string };
export type Backdrop = 'transparent' | 'sky' | 'dark' | 'light';

export interface PlaygroundState {
  /** The schematic drawn behind the preview (playground only: sent to the embed as mcr:scene, never in links). */
  scene: string | null;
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
    scene: null,
    view: 'item',
    pack: { mode: 'registered', id: 'vanilla' },
    item: emptyTarget('diamond_sword'),
    display: 'gui',
    form: '2d',
    skin: '',
    model: 'auto',
    slots: Object.fromEntries(SLOTS.map((s) => [s, emptyTarget()])) as Record<Slot, Target>,
    bg: 'transparent',
    rotate: false, // a still preview: easier to look at, and it costs nothing to draw (on demand)
  };
}

export const componentsOf = (t: Target) => t.advanced ?? buildComponents(t.options);

/** `pack` for API and embed URLs; empty for the default vanilla pack. */
export function packQuery(s: PlaygroundState): URLSearchParams {
  const q = new URLSearchParams();
  if (s.pack.id !== 'vanilla') q.set('pack', s.pack.id);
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

/**
 * The state as one mcr:set message, so the embed changes in place: no reload of the page, its script or its WebGL
 * context. Every parameter is sent, defaults included, because the embed keeps what a message leaves out; the result
 * is what loading embedUrl() fresh would show.
 */
export function setMessage(s: PlaygroundState): SetMessage {
  const player = s.view === 'player';
  const msg: SetMessage = {
    type: 'mcr:set',
    pack: s.pack.id,
    view: s.view,
    components: player ? '' : componentsOf(s.item),
    display: player ? 'gui' : s.display,
    form: player ? '2d' : s.form,
    skin: player ? s.skin.trim() : '',
    model: player ? s.model : 'auto',
    bg: BG_HEX[s.bg] ?? 'transparent',
    auto_rotate: s.rotate ? 1 : 0,
  };
  if (!player) msg.item = s.item.item;
  for (const slot of SLOTS) {
    const t = s.slots[slot];
    const worn = player && t.item;
    msg[slot] = worn ? t.item : '';
    msg[`${slot}_components`] = worn ? componentsOf(t) : '';
  }
  return msg;
}

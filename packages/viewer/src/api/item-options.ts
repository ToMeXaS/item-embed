/** The playground's item controls; turned into SNBT `components` for the embed. */
export interface ItemOptions {
  /** Enchantment glint (enchantment_glint_override). */
  enchanted: boolean;
  /** Dye colour as #rrggbb, or null for undyed. */
  dye: string | null;
  /** Armour trim material/pattern (vanilla names, e.g. gold / sentry); both needed. */
  trimMaterial: string;
  trimPattern: string;
  /** Wear, 0 (new) … 1 (broken), as damage out of a max_damage of 100. */
  damage: number;
}

export const DEFAULT_OPTIONS: ItemOptions = { enchanted: false, dye: null, trimMaterial: '', trimPattern: '', damage: 0 };

export const TRIM_MATERIALS = ['amethyst', 'copper', 'diamond', 'emerald', 'gold', 'iron', 'lapis', 'netherite', 'quartz', 'redstone', 'resin'];
export const TRIM_PATTERNS = [
  'bolt', 'coast', 'dune', 'eye', 'flow', 'host', 'raiser', 'rib', 'sentry', 'shaper', 'silence', 'snout', 'spire', 'tide', 'vex', 'ward', 'wayfinder', 'wild',
];

const ARMOR = /_(helmet|chestplate|leggings|boots)$/;
export const isArmor = (id: string) => ARMOR.test(id);

export function buildComponents(o: ItemOptions): string {
  const parts: string[] = [];
  if (o.enchanted) parts.push('enchantment_glint_override:true');
  if (o.dye && /^#[0-9a-f]{6}$/i.test(o.dye)) parts.push(`dyed_color:${parseInt(o.dye.slice(1), 16)}`);
  if (o.trimMaterial && o.trimPattern) parts.push(`trim:{material:"minecraft:${o.trimMaterial}",pattern:"minecraft:${o.trimPattern}"}`);
  const damage = Math.round(Math.min(1, Math.max(0, o.damage)) * 100);
  if (damage > 0) parts.push(`damage:${damage},max_damage:100`);
  return parts.length ? `{${parts.join(',')}}` : '';
}

/**
 * How many settings differ from the defaults, for the badge on the item-options button. Hand-written SNBT
 * replaces the controls, so it counts as one (none when empty).
 */
export function activeOptionCount(o: ItemOptions, extra: { advanced: string | null; form: '2d' | '3d'; display: string }): number {
  const view = (extra.form === '3d' ? 1 : 0) + (extra.display !== 'gui' ? 1 : 0);
  if (extra.advanced !== null) return (extra.advanced.trim() ? 1 : 0) + view;
  return [o.enchanted, o.dye !== null, Boolean(o.trimMaterial && o.trimPattern), o.damage > 0].filter(Boolean).length + view;
}

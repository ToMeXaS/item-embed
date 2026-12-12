import { describe, it, expect } from 'vitest';
import { activeOptionCount, buildComponents, DEFAULT_OPTIONS, isArmor } from '../src/api/item-options';
import { componentsOf, embedUrl, initialState, packQuery, setMessage, type PlaygroundState } from '../src/api/embed-url';
import { applySet, parseEmbedParams, type EmbedParams } from '../src/embed/params';
import { filterItems, namespaces, variantKey } from '../src/api/item-filter';

describe('custom_model_data variants in the grid', () => {
  const feather3 = { item: 'minecraft:feather', components: '{custom_model_data:{floats:[3.0f]}}', label: 'feather #3' };
  const chain2 = { item: 'minecraft:chainmail_chestplate', components: '{custom_model_data:{floats:[2.0f]}}', label: 'chainmail_chestplate #2' };
  it('keys a variant by item and its label suffix', () => {
    expect(variantKey(feather3)).toBe('minecraft:feather#3');
  });
  it('lists variants with the pack items (before vanilla) and matches slots by the base item', () => {
    // as the playground builds it: the server's items (Minecraft order), then the variants
    const ids = ['minecraft:stick', 'minecraft:feather', 'nexo:sofa', variantKey(feather3), variantKey(chain2)];
    expect(filterItems(ids, {})).toEqual(['nexo:sofa', 'minecraft:feather#3', 'minecraft:chainmail_chestplate#2', 'minecraft:stick', 'minecraft:feather']);
    expect(filterItems(ids, { slot: 'chestplate' })).toEqual(['minecraft:chainmail_chestplate#2']);
    expect(filterItems(ids, { query: 'feather #3' })).toEqual(['minecraft:feather#3']);
  });
});

describe('form in the embed URL', () => {
  it('writes form=3d only when chosen, and only for the item view', () => {
    const s = initialState();
    s.item.item = 'iron_chestplate';
    expect(s.form).toBe('2d');
    expect(embedUrl('http://x', s)).not.toContain('form=');
    s.form = '3d';
    expect(embedUrl('http://x', s)).toContain('form=3d');
    s.view = 'player';
    expect(embedUrl('http://x', s)).not.toContain('form=');
  });
});

describe('activeOptionCount (the options button badge)', () => {
  it('counts each option that differs from the default', () => {
    expect(activeOptionCount(DEFAULT_OPTIONS, { advanced: null, form: '2d', display: 'gui' })).toBe(0);
    const o = { ...DEFAULT_OPTIONS, enchanted: true, dye: '#ff0000', trimMaterial: 'gold', trimPattern: 'coast', damage: 0.5 };
    expect(activeOptionCount(o, { advanced: null, form: '3d', display: 'ground' })).toBe(6);
    // a half-set trim does nothing, so it isn't counted
    expect(activeOptionCount({ ...DEFAULT_OPTIONS, trimMaterial: 'gold' }, { advanced: null, form: '2d', display: 'gui' })).toBe(0);
  });
  it('hand-written SNBT replaces the controls: it counts as one', () => {
    const o = { ...DEFAULT_OPTIONS, enchanted: true };
    expect(activeOptionCount(o, { advanced: '{damage:3}', form: '2d', display: 'gui' })).toBe(1);
    expect(activeOptionCount(o, { advanced: '', form: '2d', display: 'gui' })).toBe(0);
  });
});

describe('buildComponents', () => {
  it('is empty for default options', () => {
    expect(buildComponents(DEFAULT_OPTIONS)).toBe('');
  });

  it('turns options into SNBT the API understands', () => {
    expect(buildComponents({ ...DEFAULT_OPTIONS, enchanted: true })).toBe('{enchantment_glint_override:true}');
    expect(buildComponents({ ...DEFAULT_OPTIONS, dye: '#ff8000' })).toBe('{dyed_color:16744448}');
    expect(buildComponents({ ...DEFAULT_OPTIONS, trimMaterial: 'gold', trimPattern: 'sentry' })).toBe('{trim:{material:"minecraft:gold",pattern:"minecraft:sentry"}}');
    expect(buildComponents({ ...DEFAULT_OPTIONS, damage: 0.25 })).toBe('{damage:25,max_damage:100}');
    expect(buildComponents({ ...DEFAULT_OPTIONS, enchanted: true, dye: '#000001', damage: 1 })).toBe('{enchantment_glint_override:true,dyed_color:1,damage:100,max_damage:100}');
  });

  it('only emits a trim when both material and pattern are chosen', () => {
    expect(buildComponents({ ...DEFAULT_OPTIONS, trimMaterial: 'gold' })).toBe('');
  });
});

describe('isArmor', () => {
  it('recognises wearable armour ids, including custom namespaces', () => {
    expect(['diamond_helmet', 'minecraft:iron_chestplate', 'nexo:forest_leggings', 'nexo:forest_boots', 'turtle_helmet'].every(isArmor)).toBe(true);
    expect(['diamond_sword', 'nexo:sofa', 'elytra'].some(isArmor)).toBe(false);
  });
});

describe('embedUrl / packQuery', () => {
  const base = initialState();

  it('the playground starts with rotation off, written out (the embed rotates by default)', () => {
    expect(base.rotate).toBe(false);
    expect(embedUrl('https://x.test', base)).toBe('https://x.test/embed/?item=diamond_sword&auto_rotate=0');
  });

  it('item view: only non-default parameters', () => {
    expect(embedUrl('https://x.test', { ...base, rotate: true })).toBe('https://x.test/embed/?item=diamond_sword');
    const s: PlaygroundState = { ...base, item: { ...base.item, options: { ...DEFAULT_OPTIONS, enchanted: true } }, display: 'ground', bg: 'dark', rotate: false };
    expect(embedUrl('https://x.test', s)).toBe('https://x.test/embed/?item=diamond_sword&components=%7Benchantment_glint_override%3Atrue%7D&display=ground&bg=1c2226&auto_rotate=0');
  });

  it('advanced SNBT overrides the option controls', () => {
    const s = { ...base, item: { ...base.item, options: { ...DEFAULT_OPTIONS, enchanted: true }, advanced: '{damage:3}' } };
    expect(componentsOf(s.item)).toBe('{damage:3}');
  });

  it('registered packs (vanilla is the default and left out)', () => {
    const live = { ...base, rotate: true, pack: { mode: 'registered' as const, id: 'nexo-live' } };
    expect(packQuery(live).toString()).toBe('pack=nexo-live');
    expect(packQuery(base).toString()).toBe('');
    expect(embedUrl('https://x.test', live)).toBe('https://x.test/embed/?pack=nexo-live&item=diamond_sword');
  });

  it('player view: skin, model and filled slots with their components', () => {
    const s: PlaygroundState = {
      ...base,
      view: 'player',
      skin: 'Notch',
      model: 'slim',
      slots: { ...base.slots, helmet: { item: 'nexo:forest_helmet', options: DEFAULT_OPTIONS, advanced: null }, chestplate: { item: 'iron_chestplate', options: { ...DEFAULT_OPTIONS, trimMaterial: 'gold', trimPattern: 'sentry' }, advanced: null } },
    };
    const url = new URL(embedUrl('https://x.test', s));
    expect(url.searchParams.get('view')).toBe('player');
    expect(url.searchParams.get('skin')).toBe('Notch');
    expect(url.searchParams.get('model')).toBe('slim');
    expect(url.searchParams.get('helmet')).toBe('nexo:forest_helmet');
    expect(url.searchParams.get('chestplate_components')).toBe('{trim:{material:"minecraft:gold",pattern:"minecraft:sentry"}}');
    expect(url.searchParams.has('item')).toBe(false);
    expect(url.searchParams.has('boots')).toBe(false);
  });
});

describe('filterItems / namespaces', () => {
  const ids = ['minecraft:diamond_sword', 'minecraft:diamond_helmet', 'minecraft:carved_pumpkin', 'nexo:forest_helmet', 'nexo:sofa', 'minecraft:elytra'];

  it('lists namespaces, custom first', () => {
    expect(namespaces(ids)).toEqual(['nexo', 'minecraft']);
  });

  it('filters by search text (id words, any order) and namespace', () => {
    expect(filterItems(ids, { query: 'helm' })).toEqual(['nexo:forest_helmet', 'minecraft:diamond_helmet']);
    expect(filterItems(ids, { query: 'helmet diamond' })).toEqual(['minecraft:diamond_helmet']);
    expect(filterItems(ids, { namespace: 'nexo' })).toEqual(['nexo:forest_helmet', 'nexo:sofa']);
  });

  it("keeps the server's order (Minecraft's creative order) instead of sorting by name", () => {
    expect(filterItems(ids, {})).toEqual(['nexo:forest_helmet', 'nexo:sofa', 'minecraft:diamond_sword', 'minecraft:diamond_helmet', 'minecraft:carved_pumpkin', 'minecraft:elytra']);
  });

  it('matches display names too (manifest items)', () => {
    const names = { 'nexo:forest_hat': 'Woodland Cap' };
    expect(filterItems([...ids, 'nexo:forest_hat'], { query: 'cap woodland', names })).toEqual(['nexo:forest_hat']);
    expect(filterItems([...ids, 'nexo:forest_hat'], { query: 'woodland' })).toEqual([]); // without names: the id only
  });

  it('filters by player slot', () => {
    expect(filterItems(ids, { slot: 'helmet' })).toEqual(['nexo:forest_helmet', 'minecraft:diamond_helmet', 'minecraft:carved_pumpkin']);
    expect(filterItems(ids, { slot: 'chestplate' })).toEqual(['minecraft:elytra']);
    expect(filterItems(ids, { slot: 'mainhand' })).toHaveLength(ids.length);
  });
});

describe('setMessage (the playground changes the embed in place instead of reloading it)', () => {
  /** What the embed would show if it were loaded fresh from the state's embed URL. */
  const fresh = (s: PlaygroundState) => parseEmbedParams(new URL(embedUrl('http://x', s)).search);
  /** What it shows after being sent the state, whatever it showed before. */
  const sent = (before: PlaygroundState, s: PlaygroundState) => applySet(fresh(before), setMessage(s));
  const comparable = (p: EmbedParams) => ({ ...p, item: p.view === 'player' ? null : p.item });

  const rich = (): PlaygroundState => {
    const s = initialState();
    s.pack = { mode: 'registered', id: 'nexo-live' };
    s.item = { item: 'iron_chestplate', options: { ...DEFAULT_OPTIONS, enchanted: true }, advanced: null };
    s.display = 'ground';
    s.form = '3d';
    s.bg = 'dark';
    s.rotate = false;
    return s;
  };
  const player = (): PlaygroundState => {
    const s = initialState();
    s.view = 'player';
    s.skin = 'jeb_';
    s.model = 'slim';
    s.slots.helmet = { item: 'diamond_helmet', options: { ...DEFAULT_OPTIONS }, advanced: '{enchantment_glint_override:true}' };
    return s;
  };

  it('gives what a fresh load gives, from any earlier state (defaults are sent, not left over)', () => {
    const states = [initialState(), rich(), player()];
    for (const before of states) {
      for (const s of states) expect(comparable(sent(before, s))).toEqual(comparable(fresh(s)));
    }
  });
  it('is an mcr:set message', () => {
    expect(setMessage(initialState()).type).toBe('mcr:set');
  });
});

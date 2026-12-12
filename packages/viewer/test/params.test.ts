import { describe, it, expect } from 'vitest';
import { applySet, meshUrl, needsReload, parseEmbedParams, playerMeshUrl } from '../src/embed/params';
import { isInbound } from '../src/embed/protocol';

describe('form', () => {
  it('reads form and forwards it to the mesh URL only when 3d', () => {
    expect(parseEmbedParams('?item=iron_chestplate&form=3d').form).toBe('3d');
    expect(parseEmbedParams('?form=xyz').form).toBe('2d');
    expect(meshUrl(parseEmbedParams('?item=stick'))).not.toContain('form=');
    expect(meshUrl(parseEmbedParams('?item=iron_chestplate&form=3d'))).toContain('form=3d');
    expect(applySet(parseEmbedParams('?item=iron_chestplate'), { type: 'mcr:set', form: '3d' }).form).toBe('3d');
  });
});

describe('parseEmbedParams', () => {
  it('applies defaults', () => {
    expect(parseEmbedParams('?item=diamond_sword')).toEqual({
      item: 'diamond_sword', components: '', pack: 'vanilla', display: 'gui', autoRotate: 1,
      glint: 'auto', bg: 'transparent', ui: false, lighting: 'item', use: 0,
      view: 'item', skin: '', model: 'auto', form: '2d',
      slots: {
        helmet: { item: '', components: '' }, chestplate: { item: '', components: '' }, leggings: { item: '', components: '' },
        boots: { item: '', components: '' }, mainhand: { item: '', components: '' }, offhand: { item: '', components: '' },
      },
    });
  });

  it('parses and validates every parameter', () => {
    const p = parseEmbedParams('?item=bow&components=%7Bdamage%3A1%7D&pack=myserver&display=ground&auto_rotate=2.5&glint=on&bg=1a2b3c&ui=1&lighting=studio&use=0.7');
    expect(p).toMatchObject({ components: '{damage:1}', pack: 'myserver', display: 'ground', autoRotate: 2.5, glint: 'on', bg: '#1a2b3c', ui: true, lighting: 'studio', use: 0.7 });
  });

  it('falls back on invalid values', () => {
    const p = parseEmbedParams('?display=nope&glint=x&bg=red;&auto_rotate=-1&use=9&lighting=disco');
    expect(p).toMatchObject({ item: null, display: 'gui', glint: 'auto', bg: 'transparent', autoRotate: 0, use: 1, lighting: 'item' });
  });
});

describe('meshUrl', () => {
  it('builds the API URL, mapping display none → gui', () => {
    const p = { ...parseEmbedParams('?item=minecraft:stick&components=%7B%7D&display=none'), use: 0.5 };
    expect(meshUrl(p)).toBe('/api/item/minecraft%3Astick/mesh?pack=vanilla&display=gui&use=0.5&components=%7B%7D');
  });
});

describe('applySet / isInbound', () => {
  it('merges mcr:set fields through the same validation', () => {
    const p = applySet(parseEmbedParams('?item=stick'), { type: 'mcr:set', item: 'bow', display: 'head', auto_rotate: 0, bg: '#000000' });
    expect(p).toMatchObject({ item: 'bow', display: 'head', autoRotate: 0, bg: '#000000' });
  });

  it('recognizes inbound messages only', () => {
    expect(isInbound({ type: 'mcr:resetView' })).toBe(true);
    expect(isInbound({ type: 'mcr:loaded' })).toBe(false);
    expect(isInbound('mcr:set')).toBe(false);
  });
});

describe('player params', () => {
  it('parses view=player with skin, model, slots and slot components', () => {
    const p = parseEmbedParams('?view=player&skin=Notch&model=slim&helmet=nexo:forest_helmet&chestplate=elytra&chestplate_components=%7Btrim%3A1%7D&mainhand=diamond_sword');
    expect(p.view).toBe('player');
    expect(p.skin).toBe('Notch');
    expect(p.model).toBe('slim');
    expect(p.slots.helmet).toEqual({ item: 'nexo:forest_helmet', components: '' });
    expect(p.slots.chestplate).toEqual({ item: 'elytra', components: '{trim:1}' });
    expect(p.slots.boots).toEqual({ item: '', components: '' });
  });

  it('defaults: item view, auto model; invalid values fall back', () => {
    const p = parseEmbedParams('?view=nope&model=giant');
    expect([p.view, p.model, p.skin]).toEqual(['item', 'auto', '']);
  });

  it('playerMeshUrl includes only set fields', () => {
    const p = parseEmbedParams('?view=player&pack=nexo&skin=Notch&helmet=nexo:forest_helmet&helmet_components=%7B%7D');
    expect(playerMeshUrl(p)).toBe('/api/player/mesh?pack=nexo&model=auto&skin=Notch&helmet=nexo%3Aforest_helmet&helmet_components=%7B%7D');
  });

  it('mcr:set updates player fields', () => {
    const p = applySet(parseEmbedParams('?view=player'), { type: 'mcr:set', boots: 'iron_boots', skin: 'jeb_' });
    expect(p.slots.boots.item).toBe('iron_boots');
    expect(p.skin).toBe('jeb_');
  });
});

describe('needsReload (which mcr:set changes fetch a new mesh)', () => {
  const base = parseEmbedParams('?item=iron_chestplate');
  it('reloads for what changes the mesh, form included', () => {
    expect(needsReload(base, applySet(base, { type: 'mcr:set', form: '3d' }))).toBe(true);
    expect(needsReload(base, applySet(base, { type: 'mcr:set', item: 'stick' }))).toBe(true);
    expect(needsReload(base, applySet(base, { type: 'mcr:set', helmet: 'diamond_helmet' }))).toBe(true);
  });
  it('does not reload for what only the view applies', () => {
    expect(needsReload(base, applySet(base, { type: 'mcr:set', bg: '1c2226', auto_rotate: 0, lighting: 'studio' }))).toBe(false);
  });
});

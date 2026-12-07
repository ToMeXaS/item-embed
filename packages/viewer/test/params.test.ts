import { describe, it, expect } from 'vitest';
import { applySet, meshUrl, parseEmbedParams } from '../src/embed/params';
import { isInbound } from '../src/embed/protocol';

describe('parseEmbedParams', () => {
  it('applies defaults', () => {
    expect(parseEmbedParams('?item=diamond_sword')).toEqual({
      item: 'diamond_sword', components: '', pack: 'vanilla', display: 'gui', autoRotate: 1,
      glint: 'auto', bg: 'transparent', ui: false, lighting: 'item', use: 0,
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

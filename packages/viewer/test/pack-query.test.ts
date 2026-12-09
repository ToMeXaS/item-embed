import { describe, it, expect } from 'vitest';
import { packFromQuery, queryWithPack } from '../src/api/pack-query';

const packs = ['vanilla', 'nexo-live'];

describe('packFromQuery', () => {
  it('picks a registered pack by id', () => {
    expect(packFromQuery('?pack=nexo-live', packs)).toEqual({ mode: 'registered', id: 'nexo-live' });
  });

  it('takes a pack URL', () => {
    expect(packFromQuery('?pack=https%3A%2F%2Fexample.com%2Fpack.zip', packs)).toEqual({ mode: 'url', url: 'https://example.com/pack.zip' });
  });

  it('is undefined without a pack and explains an unknown one', () => {
    expect(packFromQuery('', packs)).toBeUndefined();
    expect(packFromQuery('?pack=nexo', packs)).toEqual({ error: expect.stringContaining('no pack "nexo"') });
  });
});

describe('queryWithPack', () => {
  it('sets the pack, keeping other parameters, and leaves vanilla out', () => {
    expect(queryWithPack('?x=1', { mode: 'registered', id: 'nexo-live' })).toBe('?x=1&pack=nexo-live');
    expect(queryWithPack('?pack=nexo-live', { mode: 'registered', id: 'vanilla' })).toBe('');
    expect(queryWithPack('', { mode: 'url', url: 'https://example.com/p.zip' })).toBe('?pack=https%3A%2F%2Fexample.com%2Fp.zip');
  });
});

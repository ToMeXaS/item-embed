import { describe, it, expect } from 'vitest';
import { packFromQuery, queryWithPack } from '../src/api/pack-query';

const packs = ['vanilla', 'nexo-live'];

describe('packFromQuery', () => {
  it('picks a registered pack by id', () => {
    expect(packFromQuery('?pack=nexo-live', packs)).toEqual({ id: 'nexo-live' });
  });

  it('is undefined without a pack and explains an unknown one (pack URLs included)', () => {
    expect(packFromQuery('', packs)).toBeUndefined();
    expect(packFromQuery('?pack=nexo', packs)).toEqual({ error: expect.stringContaining('no pack "nexo"') });
    expect(packFromQuery('?pack=https%3A%2F%2Fexample.com%2Fpack.zip', packs)).toEqual({ error: expect.stringContaining('no pack') });
  });
});

describe('queryWithPack', () => {
  it('sets the pack, keeping other parameters, and leaves vanilla out', () => {
    expect(queryWithPack('?x=1', 'nexo-live')).toBe('?x=1&pack=nexo-live');
    expect(queryWithPack('?pack=nexo-live', 'vanilla')).toBe('');
  });
});

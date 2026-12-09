import { describe, it, expect } from 'vitest';
import { parsePackConfigs } from '../src/config';

describe('parsePackConfigs', () => {
  it('accepts packs the ItemEmbed plugin uploads, with an optional parent', () => {
    expect(parsePackConfigs({ packs: [{ id: 'nexo-live', upload: { tokenEnv: 'ITEMEMBED_TOKEN' }, parent: 'vanilla' }] })).toEqual([
      { id: 'nexo-live', upload: { tokenEnv: 'ITEMEMBED_TOKEN' }, parent: 'vanilla' },
    ]);
  });

  it('rejects URL and local path packs, pointing to the plugin', () => {
    for (const entry of [{ id: 'nexo', url: 'http://127.0.0.1:8082/' }, { id: 'local', path: 'pack.zip' }, { id: 'a' }]) {
      expect(() => parsePackConfigs({ packs: [entry] }), JSON.stringify(entry)).toThrow(/ItemEmbed plugin/);
    }
  });

  it('rejects bad ids and token variable names', () => {
    for (const entry of [
      { id: 'Bad Id!', upload: { tokenEnv: 'T' } },
      { id: 'a', upload: {} },
      { id: 'a', upload: { tokenEnv: 'not a var!' } },
      { id: 'a', upload: { tokenEnv: 'T' }, parent: 3 },
    ]) expect(() => parsePackConfigs({ packs: [entry] }), JSON.stringify(entry)).toThrow(/packs\.json/);
  });

  it('treats a missing packs array as no packs', () => {
    expect(parsePackConfigs({})).toEqual([]);
  });
});

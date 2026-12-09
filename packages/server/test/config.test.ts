import { describe, it, expect } from 'vitest';
import { resolve } from 'node:path';
import { parsePackConfigs } from '../src/config';

const base = resolve('/srv/packs');

describe('parsePackConfigs', () => {
  it('resolves local paths', () => {
    expect(parsePackConfigs({ packs: [{ id: 'local', path: 'local.zip', parent: 'vanilla' }] }, base)).toEqual([
      { id: 'local', path: resolve(base, 'local.zip'), parent: 'vanilla' },
    ]);
  });

  it('rejects URL packs (the ItemEmbed plugin uploads instead), entries without a source and bad ids', () => {
    expect(() => parsePackConfigs({ packs: [{ id: 'nexo', url: 'http://127.0.0.1:8082/' }] }, base)).toThrow(/ItemEmbed plugin/);
    for (const entry of [{ id: 'a' }, { id: 'Bad Id!', path: 'a.zip' }]) {
      expect(() => parsePackConfigs({ packs: [entry] }, base), JSON.stringify(entry)).toThrow(/packs\.json/);
    }
  });

  it('accepts uploadable packs (a token env var, no path) and a watch switch for path packs', () => {
    const [up, watched] = parsePackConfigs({ packs: [{ id: 'nexo', upload: { tokenEnv: 'NEXO_UPLOAD_TOKEN' } }, { id: 'local', path: 'p.zip', watch: false }] }, base);
    expect(up).toEqual({ id: 'nexo', upload: { tokenEnv: 'NEXO_UPLOAD_TOKEN' } });
    expect(watched.watch).toBe(false);
    for (const entry of [
      { id: 'a', upload: { tokenEnv: 'T' }, path: 'a.zip' },
      { id: 'a', upload: {} },
      { id: 'a', upload: { tokenEnv: 'not a var!' } },
      { id: 'a', path: 'a.zip', watch: 'yes' },
    ]) expect(() => parsePackConfigs({ packs: [entry] }, base), JSON.stringify(entry)).toThrow(/packs.json/);
  });

  it('treats a missing packs array as no packs', () => {
    expect(parsePackConfigs({}, base)).toEqual([]);
  });
});

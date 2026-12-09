import { describe, it, expect } from 'vitest';
import { resolve } from 'node:path';
import { parsePackConfigs } from '../src/config';

const base = resolve('/srv/packs');

describe('parsePackConfigs', () => {
  it('resolves local paths and accepts URL sources with a refresh interval', () => {
    expect(parsePackConfigs({ packs: [
      { id: 'local', path: 'local.zip' },
      { id: 'nexo', url: 'http://127.0.0.1:8082/', parent: 'vanilla', refreshSeconds: 30 },
    ] }, base)).toEqual([
      { id: 'local', path: resolve(base, 'local.zip') },
      { id: 'nexo', url: 'http://127.0.0.1:8082/', parent: 'vanilla', refreshSeconds: 30 },
    ]);
  });

  it('rejects entries with both or neither of path/url, bad URLs, bad ids and bad intervals', () => {
    const bad = [
      { id: 'a', path: 'a.zip', url: 'http://x/' },
      { id: 'a' },
      { id: 'a', url: 'ftp://x/pack.zip' },
      { id: 'a', url: 'not a url' },
      { id: 'Bad Id!', path: 'a.zip' },
      { id: 'a', url: 'http://x/', refreshSeconds: 1 },
    ];
    for (const entry of bad) expect(() => parsePackConfigs({ packs: [entry] }, base), JSON.stringify(entry)).toThrow(/packs\.json/);
  });

  it('accepts uploadable packs (a token env var, no path or url) and a watch switch for path packs', () => {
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

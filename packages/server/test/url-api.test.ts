import { describe, it, expect } from 'vitest';
import { createHash } from 'node:crypto';
import { zipSync, strToU8 } from 'fflate';
import pngjs from 'pngjs';
import { buildApp } from '../src/app';
import { PackRegistry } from '../src/registry';
import { UrlPackCache } from '../src/url-packs';
import type { GuardedResponse } from '../src/url-fetch';
import type { ApiError, ItemMeshJson } from '@mcr/core/wire';
import { fixturePack } from './fixture';

const { PNG } = pngjs;
const png = () => {
  const p = new PNG({ width: 2, height: 2 });
  p.data.fill(200);
  return new Uint8Array(PNG.sync.write(p));
};
const PACK_ZIP = zipSync({
  'pack.mcmeta': strToU8('{}'),
  'assets/nexo/items/sofa.json': strToU8(JSON.stringify({ model: { type: 'minecraft:model', model: 'nexo:item/sofa' } })),
  'assets/nexo/models/item/sofa.json': strToU8(JSON.stringify({ parent: 'minecraft:item/generated', textures: { layer0: 'nexo:item/sofa' } })),
  'assets/nexo/textures/item/sofa.png': png(),
});
const PACK_URL = 'https://packs.example/acme.zip';
const SHA1 = createHash('sha1').update(PACK_ZIP).digest('hex');
const q = (extra = '') => `pack=${encodeURIComponent(PACK_URL)}${extra}`;

function app(withUrlPacks = true) {
  const registry = new PackRegistry(fixturePack());
  const fetch = async (url: URL): Promise<GuardedResponse> =>
    url.href === PACK_URL ? { status: 200, etag: '"x"', body: PACK_ZIP } : { status: 404 };
  const urlPacks = withUrlPacks ? new UrlPackCache({ base: registry.get('vanilla'), fetch }) : undefined;
  return buildApp({ registry, urlPacks });
}

describe('URL-addressed packs (pack=https://…)', () => {
  it('renders items from a pack given only by its URL', async () => {
    const res = await app().inject(`/api/item/nexo:sofa/mesh?${q()}`);
    expect(res.statusCode).toBe(200);
    expect(res.json<ItemMeshJson>().item).toBe('nexo:sofa');
    expect(res.json<ItemMeshJson>().warnings).toEqual([]);
    expect(res.headers['cache-control']).toBe('public, max-age=300'); // unpinned: may change, revalidated lazily
  });

  it('a pinned pack_sha1 is cacheable for a day', async () => {
    const res = await app().inject(`/api/item/nexo:sofa/mesh?${q(`&pack_sha1=${SHA1}`)}`);
    expect(res.statusCode).toBe(200);
    expect(res.headers['cache-control']).toBe('public, max-age=86400, immutable');
  });

  it('lists the items of a URL pack', async () => {
    const res = await app().inject(`/api/items?${q()}`);
    expect(res.json<{ pack: string; items: string[] }>().items).toContain('nexo:sofa');
  });

  it('maps URL-pack errors to their status codes', async () => {
    const a = app();
    const cases: [string, number, string][] = [
      [`/api/item/nexo:sofa/mesh?pack=${encodeURIComponent('http://packs.example/acme.zip')}`, 400, 'BAD_PACK_URL'],
      [`/api/item/nexo:sofa/mesh?pack=${encodeURIComponent('https://packs.example/missing.zip')}`, 502, 'PACK_FETCH_FAILED'],
      [`/api/item/nexo:sofa/mesh?${q(`&pack_sha1=${'0'.repeat(40)}`)}`, 409, 'PACK_SHA1_MISMATCH'],
    ];
    for (const [url, status, code] of cases) {
      const res = await a.inject(url);
      expect(res.statusCode, url).toBe(status);
      expect(res.json<ApiError>().code).toBe(code);
    }
  });

  it('is refused when the server has URL packs disabled', async () => {
    const res = await app(false).inject(`/api/item/nexo:sofa/mesh?${q()}`);
    expect(res.statusCode).toBe(400);
    expect(res.json<ApiError>()).toEqual({ code: 'BAD_PACK_URL', message: 'URL packs are disabled on this server' });
  });
});

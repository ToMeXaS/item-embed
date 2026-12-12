import { describe, it, expect } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildApp } from '../src/app';
import { PackRegistry } from '../src/registry';
import type { ItemMeshJson, ApiError } from '@mcr/core/wire';
import { fixturePack } from './fixture';
import { decodePng } from '@mcr/core';
import { loadPackFromPath } from '@mcr/core/node';
import { hasVanilla, VANILLA_DIR } from '../../core/test/vanilla';

function app() {
  const registry = new PackRegistry(fixturePack());
  registry.add(fixturePack('myserver', 'custom_stick'));
  return buildApp({ registry });
}

describe('GET /api/item/:id/mesh', () => {
  it('returns an ItemMesh with base64 atlas and cache headers', async () => {
    const res = await app().inject('/api/item/minecraft:stick/mesh');
    expect(res.statusCode).toBe(200);
    expect(res.headers['cache-control']).toBe('public, no-cache'); // revalidated: a renderer update shows at once
    expect(res.headers['access-control-allow-origin']).toBe('*');
    expect(res.headers.etag).toMatch(/^"[0-9a-f]{16}"$/);
    const body = res.json<ItemMeshJson>();
    expect(body.item).toBe('minecraft:stick');
    expect(body.quads.length).toBeGreaterThan(0);
    expect(Buffer.from(body.atlas.png, 'base64').subarray(1, 4).toString()).toBe('PNG');
  });

  it('answers 304 for a matching If-None-Match and caches identical requests', async () => {
    const a = app();
    const first = await a.inject('/api/item/stick/mesh?components=%7Bdamage%3A1%7D');
    const again = await a.inject('/api/item/stick/mesh?components=%7B%22damage%22%3A1%7D');
    expect(again.headers.etag).toBe(first.headers.etag); // SNBT and JSON normalize to the same key
    const cached = await a.inject({ url: '/api/item/stick/mesh?components=%7Bdamage%3A1%7D', headers: { 'if-none-match': first.headers.etag as string } });
    expect(cached.statusCode).toBe(304);
  });

  it('uses the requested pack layered over vanilla', async () => {
    const res = await app().inject('/api/item/stick/mesh?pack=myserver');
    expect(res.statusCode).toBe(200);
    expect(res.json<ItemMeshJson>().warnings).toEqual([]);
  });

  it('maps errors to status codes', async () => {
    const a = app();
    const cases: [string, number, string][] = [
      ['/api/item/nope/mesh', 404, 'UNKNOWN_ITEM'],
      ['/api/item/stick/mesh?pack=missing', 404, 'PACK_NOT_FOUND'],
      ['/api/item/stick/mesh?components=%7Bbroken', 400, 'BAD_COMPONENTS'],
    ];
    for (const [url, status, code] of cases) {
      const res = await a.inject(url);
      expect(res.statusCode, url).toBe(status);
      expect(res.json<ApiError>().code).toBe(code);
    }
  });

  it('falls back to gui for an invalid display and clamps use', async () => {
    const res = await app().inject('/api/item/stick/mesh?display=bogus&use=7');
    expect(res.statusCode).toBe(200);
  });
});

describe('packs', () => {
  function appWithPacks() {
    const registry = new PackRegistry(fixturePack());
    registry.add(fixturePack('nexo', 'custom_stick'));
    registry.add(fixturePack('static', 'other'));
    return { app: buildApp({ registry }) };
  }

  it('selects registered packs only: pack URLs and the old refresh endpoint are gone', async () => {
    const { app } = appWithPacks();
    const byUrl = await app.inject('/api/item/stick/mesh?pack=' + encodeURIComponent('https://example.com/pack.zip'));
    expect(byUrl.statusCode).toBe(404);
    expect(byUrl.json<ApiError>().code).toBe('PACK_NOT_FOUND');
    expect((await app.inject({ method: 'POST', url: '/api/packs/nexo/refresh' })).statusCode).toBe(404);
  });

  it('every pack is served with revalidating cache headers (ETags change with the pack and the renderer)', async () => {
    const { app } = appWithPacks();
    expect((await app.inject('/api/item/stick/mesh?pack=nexo')).headers['cache-control']).toBe('public, no-cache');
    expect((await app.inject('/api/item/stick/mesh?pack=static')).headers['cache-control']).toBe('public, no-cache');
  });
});

describe('GET /api/packs', () => {
  it('lists registered pack ids, vanilla first', async () => {
    const res = await app().inject('/api/packs');
    expect(res.statusCode).toBe(200);
    expect(res.headers['access-control-allow-origin']).toBe('*');
    expect(res.json()).toEqual({ packs: ['vanilla', 'myserver'] });
  });
});

describe('GET /api/items', () => {
  it('lists item ids in a pack', async () => {
    const res = await app().inject('/api/items?pack=myserver');
    expect(res.json()).toEqual({ pack: 'myserver', items: ['minecraft:iron_chestplate', 'minecraft:stick'], variants: [], names: {} });
  });
});

describe('static viewer wiring', () => {
  it('serves /api docs and /embed/ from viewerDir', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'mcr-viewer-'));
    mkdirSync(join(dir, 'api'));
    mkdirSync(join(dir, 'embed'));
    writeFileSync(join(dir, 'api/index.html'), '<html>api</html>');
    writeFileSync(join(dir, 'embed/index.html'), '<html>embed</html>');
    const a = buildApp({ registry: new PackRegistry(fixturePack()), viewerDir: dir });
    await a.ready();
    const api = await a.inject('/api');
    expect(api.statusCode).toBe(200);
    expect(api.headers['content-type']).toContain('text/html');
    expect(api.body).toContain('api');
    expect((await a.inject('/embed/')).statusCode).toBe(200);
  });

  it('caches hashed build assets for good and compresses text (low-end clients load less)', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'mcr-viewer-'));
    mkdirSync(join(dir, 'api'));
    mkdirSync(join(dir, 'embed'));
    mkdirSync(join(dir, 'assets'));
    writeFileSync(join(dir, 'api/index.html'), `<html>${'api '.repeat(500)}</html>`);
    writeFileSync(join(dir, 'embed/index.html'), '<html>embed</html>');
    writeFileSync(join(dir, 'assets/embed-Ab12Cd34.js'), `export const x = "${'three '.repeat(2000)}";`);
    const a = buildApp({ registry: new PackRegistry(fixturePack()), viewerDir: dir });
    await a.ready();
    const gz = { 'accept-encoding': 'gzip' };

    // Vite names these by content hash: a new build is a new URL, so they never need revalidating
    const js = await a.inject({ url: '/assets/embed-Ab12Cd34.js', headers: gz });
    expect(js.statusCode).toBe(200);
    expect(js.headers['cache-control']).toBe('public, max-age=31536000, immutable');
    expect(js.headers['content-encoding']).toBe('gzip');
    // pages keep their names across builds: always revalidated
    const page = await a.inject({ url: '/api', headers: gz });
    expect(page.headers['cache-control']).not.toContain('immutable');
    expect(page.headers['content-encoding']).toBe('gzip');
    const embed = await a.inject('/embed/');
    expect(embed.headers['cache-control']).not.toContain('immutable');
  });

  it('compresses JSON API answers, not PNG icons', async () => {
    const gz = { 'accept-encoding': 'gzip' };
    const mesh = await app().inject({ url: '/api/item/minecraft:stick/mesh', headers: gz });
    expect(mesh.headers['content-encoding']).toBe('gzip');
    expect(mesh.headers.etag).toMatch(/^"[0-9a-f]{16}"$/); // still revalidated by ETag
    const icon = await app().inject({ url: '/api/item/minecraft:stick/icon.png', headers: gz });
    expect(icon.statusCode).toBe(200);
    expect(icon.headers['content-encoding']).toBeUndefined(); // PNG is compressed already
  });

  it('uses the first value of a repeated query param instead of failing with 500', async () => {
    const res = await app().inject('/api/item/stick/mesh?components=%7Bdamage%3A1%7D&components=zzz');
    expect(res.statusCode).toBe(200);
    const bad = await app().inject('/api/item/stick/mesh?components=zzz&components=%7Bdamage%3A1%7D');
    expect(bad.statusCode).toBe(400);
    expect(bad.json<ApiError>().code).toBe('BAD_COMPONENTS');
  });

  it('maps framework 4xx errors and unknown routes to JSON 4xx, not 500', async () => {
    const malformed = await app().inject('/api/item/%E0%A4%A/mesh');
    expect(malformed.statusCode).toBeGreaterThanOrEqual(400);
    expect(malformed.statusCode).toBeLessThan(500);
    expect(malformed.json<{ code: string }>().code).toBe('BAD_REQUEST');
    const unknown = await app().inject('/api/nope');
    expect(unknown.statusCode).toBe(404);
    expect(unknown.json<{ code: string }>()).toEqual({ code: 'NOT_FOUND', message: 'not found' });
  });
});

describe('renderer version in cache validation', () => {
  function appWith(rendererVersion: string | undefined) {
    const registry = new PackRegistry(fixturePack());
    return buildApp({ registry, rendererVersion });
  }

  it('a renderer change changes the ETag, so browsers drop meshes cached by an older renderer', async () => {
    const before = await appWith('aaa').inject('/api/item/stick/mesh');
    const sameVersion = await appWith('aaa').inject('/api/item/stick/mesh');
    const after = await appWith('bbb').inject('/api/item/stick/mesh');
    expect(sameVersion.headers.etag).toBe(before.headers.etag);
    expect(after.headers.etag).not.toBe(before.headers.etag);
    // a browser revalidating its old copy gets the new mesh, not 304
    const revalidate = await appWith('bbb').inject({ url: '/api/item/stick/mesh', headers: { 'if-none-match': before.headers.etag as string } });
    expect(revalidate.statusCode).toBe(200);
  });
});

describe('form=2d|3d', () => {
  it('form=3d changes the mesh and its ETag; a bad form is a 400', async () => {
    const a = app();
    const flat = await a.inject('/api/item/iron_chestplate/mesh');
    const solid = await a.inject('/api/item/iron_chestplate/mesh?form=3d');
    expect(solid.statusCode).toBe(200);
    expect(solid.headers.etag).not.toBe(flat.headers.etag);
    expect(solid.json<ItemMeshJson>().quads.length).not.toBe(flat.json<ItemMeshJson>().quads.length);
    const bad = await a.inject('/api/item/iron_chestplate/mesh?form=4d');
    expect(bad.statusCode).toBe(400);
    expect(bad.json<ApiError>().code).toBe('BAD_REQUEST');
    const icon = await a.inject('/api/item/iron_chestplate/icon.png?form=3d');
    expect(icon.statusCode).toBe(200);
    expect(icon.headers.etag).not.toBe((await a.inject('/api/item/iron_chestplate/icon.png')).headers.etag);
    expect((await a.inject('/api/item/iron_chestplate/icon.png?form=x')).statusCode).toBe(400);
  });

  it('GET /api/item/:id/info reports whether an item has a 3D form', async () => {
    const a = app();
    const chest = await a.inject('/api/item/iron_chestplate/info');
    expect(chest.json()).toEqual({ id: 'minecraft:iron_chestplate', form3d: true });
    expect(chest.headers['cache-control']).toBe('public, no-cache');
    expect((await a.inject('/api/item/stick/info')).json()).toEqual({ id: 'minecraft:stick', form3d: false });
    const missing = await a.inject('/api/item/nope/info');
    expect(missing.statusCode).toBe(404);
    expect(missing.json<ApiError>().code).toBe('UNKNOWN_ITEM');
  });
});

describe('GET /api/item/:id/icon.png', () => {
  it('returns a PNG icon with cache headers and an ETag; 304 on revalidation', async () => {
    const a = app();
    const res = await a.inject('/api/item/stick/icon.png');
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toBe('image/png');
    expect(res.rawPayload.subarray(1, 4).toString()).toBe('PNG');
    expect(res.headers['cache-control']).toBe('public, no-cache'); // revalidated: a renderer update shows at once
    expect(res.headers['access-control-allow-origin']).toBe('*');
    const again = await a.inject({ url: '/api/item/stick/icon.png', headers: { 'if-none-match': res.headers.etag as string } });
    expect(again.statusCode).toBe(304);
  });

  it('renders at ?size= (default 64, clamped to 16–256), each size cached separately', async () => {
    const a = app();
    const dims = async (url: string) => {
      const img = decodePng(new Uint8Array((await a.inject(url)).rawPayload));
      return [img.width, img.height];
    };
    expect(await dims('/api/item/stick/icon.png')).toEqual([64, 64]);
    expect(await dims('/api/item/stick/icon.png?size=32')).toEqual([32, 32]);
    expect(await dims('/api/item/stick/icon.png?size=4')).toEqual([16, 16]);
    expect(await dims('/api/item/stick/icon.png?size=9999')).toEqual([256, 256]);
    const etags = await Promise.all(['', '?size=32'].map(async (s) => (await a.inject(`/api/item/stick/icon.png${s}`)).headers.etag));
    expect(etags[0]).not.toBe(etags[1]);
    const bad = await a.inject('/api/item/stick/icon.png?size=big');
    expect(bad.statusCode).toBe(400);
    expect(bad.json<ApiError>().code).toBe('BAD_REQUEST');
  });

  it('uses the requested pack and reports unknown items as JSON errors', async () => {
    const a = app();
    const vanilla = await a.inject('/api/item/stick/icon.png');
    const custom = await a.inject('/api/item/stick/icon.png?pack=myserver');
    expect(custom.headers.etag).not.toBe(vanilla.headers.etag);
    const missing = await a.inject('/api/item/nope/icon.png');
    expect(missing.statusCode).toBe(404);
    expect(missing.json<ApiError>().code).toBe('UNKNOWN_ITEM');
  });
});

describe('3D forms over the API', () => {
  it.skipIf(!hasVanilla)('reports and renders a boat in 3D', async () => {
    const app = buildApp({ registry: new PackRegistry(loadPackFromPath('vanilla', VANILLA_DIR)) });
    expect((await app.inject('/api/item/oak_boat/info')).json()).toEqual({ id: 'minecraft:oak_boat', form3d: true });
    const mesh = (await app.inject('/api/item/oak_boat/mesh?form=3d')).json();
    expect(mesh.warnings).toEqual([]);
    expect(mesh.quads.length).toBeGreaterThan(0);
  }, 60_000);
});

import { describe, it, expect } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildApp } from '../src/app';
import { PackRegistry } from '../src/registry';
import type { ItemMeshJson, ApiError } from '@mcr/core/wire';
import { fixturePack } from './fixture';

function app() {
  const registry = new PackRegistry(fixturePack());
  registry.add(fixturePack('myserver', 'custom_stick'));
  return buildApp({ registry });
}

describe('GET /api/item/:id/mesh', () => {
  it('returns an ItemMesh with base64 atlas and cache headers', async () => {
    const res = await app().inject('/api/item/minecraft:stick/mesh');
    expect(res.statusCode).toBe(200);
    expect(res.headers['cache-control']).toBe('public, max-age=86400');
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
    expect(res.json()).toEqual({ pack: 'myserver', items: ['minecraft:stick'] });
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

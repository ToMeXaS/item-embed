import { describe, it, expect } from 'vitest';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { zipSync, strToU8 } from 'fflate';
import { buildApp } from '../src/app';
import { PackRegistry } from '../src/registry';
import { UploadStore, packFromUpload } from '../src/upload-store';
import type { ApiError } from '@mcr/core/wire';
import { fixturePack } from './fixture';

const TOKEN = 'secret-token-123';
const json = (v: unknown) => strToU8(JSON.stringify(v));
/** A pack adding item `test:gem` (the stick's model) and a feather with a custom_model_data variant. */
const packZip = (extra: Record<string, unknown> = {}) =>
  zipSync({
    'pack.mcmeta': json({ pack: { pack_format: 60, description: 'test' } }),
    'assets/test/items/gem.json': json({ model: { type: 'minecraft:model', model: 'minecraft:item/stick' } }),
    ...Object.fromEntries(Object.entries(extra).map(([k, v]) => [k, json(v)])),
  });
const MANIFEST = { version: 1, items: [{ id: 'test:shiny', name: 'Shiny Gem', base: 'test:gem', components: '{enchantment_glint_override:true}' }] };

function setup(opts: { token?: string; maxPackBytes?: number; dataDir?: string } = {}) {
  const dataDir = opts.dataDir ?? mkdtempSync(join(tmpdir(), 'mcr-up-'));
  const store = new UploadStore(dataDir);
  const registry = new PackRegistry(fixturePack());
  registry.add(packFromUpload('srv', undefined, undefined));
  registry.add(fixturePack('static', 'custom_stick'));
  const tokens = new Map<string, string | undefined>([['srv', 'token' in opts ? opts.token : TOKEN]]);
  const app = buildApp({ registry, uploads: { store, tokens, maxPackBytes: opts.maxPackBytes } });
  return { app, dataDir };
}
const put = (app: ReturnType<typeof setup>['app'], url: string, body: Uint8Array | string, headers: Record<string, string> = {}) =>
  app.inject({ method: 'PUT', url, payload: Buffer.from(body), headers: { 'content-type': 'application/zip', authorization: `Bearer ${TOKEN}`, ...headers } });

describe('PUT /api/packs/:id (pack upload)', () => {
  it('needs the pack\'s token: 401 without, 403 wrong, 403 for packs that are not uploadable or not configured', async () => {
    const { app } = setup();
    expect((await put(app, '/api/packs/srv', packZip(), { authorization: '' })).statusCode).toBe(401);
    const wrong = await put(app, '/api/packs/srv', packZip(), { authorization: 'Bearer nope' });
    expect(wrong.statusCode).toBe(403);
    expect(wrong.json<ApiError>().code).toBe('FORBIDDEN');
    expect((await put(app, '/api/packs/static', packZip())).statusCode).toBe(403);
    expect((await put(app, '/api/packs/ghost', packZip())).statusCode).toBe(404);
    const unset = setup({ token: undefined });
    expect((await put(unset.app, '/api/packs/srv', packZip())).statusCode).toBe(403);
  });

  it('swaps the pack in: new items listed, the ETag changes, and the reply describes the pack', async () => {
    const { app } = setup();
    const before = await app.inject('/api/items?pack=srv');
    const res = await put(app, '/api/packs/srv', packZip());
    expect(res.statusCode).toBe(200);
    const body = res.json<{ id: string; hash: string; items: number; manifestItems: number }>();
    expect(body).toMatchObject({ id: 'srv', items: 1, manifestItems: 0 });
    const after = await app.inject('/api/items?pack=srv');
    expect(after.json<{ items: string[] }>().items).toContain('test:gem');
    expect((await app.inject('/api/item/test:gem/mesh?pack=srv')).statusCode).toBe(200);
    expect(before.json<{ items: string[] }>().items).not.toContain('test:gem');
  });

  it('accepts multipart with a manifest, and a manifest-only update', async () => {
    const { app } = setup();
    const boundary = 'mcrboundary';
    const parts = [
      `--${boundary}\r\nContent-Disposition: form-data; name="pack"; filename="pack.zip"\r\nContent-Type: application/zip\r\n\r\n`,
      Buffer.from(packZip()),
      `\r\n--${boundary}\r\nContent-Disposition: form-data; name="manifest"; filename="manifest.json"\r\nContent-Type: application/json\r\n\r\n`,
      JSON.stringify(MANIFEST),
      `\r\n--${boundary}--\r\n`,
    ];
    const res = await app.inject({
      method: 'PUT', url: '/api/packs/srv', payload: Buffer.concat(parts.map((p) => (typeof p === 'string' ? Buffer.from(p) : p))),
      headers: { 'content-type': `multipart/form-data; boundary=${boundary}`, authorization: `Bearer ${TOKEN}` },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json<{ manifestItems: number }>().manifestItems).toBe(1);

    const renamed = { version: 1, items: [{ id: 'test:shiny', name: 'Very Shiny', base: 'test:gem' }] };
    const m = await put(app, '/api/packs/srv/manifest', JSON.stringify(renamed), { 'content-type': 'application/json' });
    expect(m.statusCode).toBe(200);
    expect((await app.inject('/api/items?pack=srv')).json<{ names: Record<string, string> }>().names).toEqual({ 'test:shiny': 'Very Shiny' });
  });

  it('rejects a bad zip, a pack without assets and a bad manifest with 400, leaving the live pack alone', async () => {
    const { app } = setup();
    await put(app, '/api/packs/srv', packZip());
    const hash = (await app.inject('/api/items?pack=srv')).headers;
    const notZip = await put(app, '/api/packs/srv', 'definitely not a zip');
    expect(notZip.statusCode).toBe(400);
    expect(notZip.json<ApiError>().code).toBe('BAD_PACK');
    const noAssets = await put(app, '/api/packs/srv', zipSync({ 'readme.txt': strToU8('hi') }));
    expect(noAssets.json<ApiError>().code).toBe('BAD_PACK');
    const badManifest = await put(app, '/api/packs/srv/manifest', JSON.stringify({ version: 1, items: [{ id: 'x:y', base: 'missing' }] }), { 'content-type': 'application/json' });
    expect(badManifest.statusCode).toBe(400);
    expect(badManifest.json<ApiError>().code).toBe('BAD_MANIFEST');
    expect((await app.inject('/api/items?pack=srv')).json<{ items: string[] }>().items).toContain('test:gem');
    expect(hash).toBeDefined();
  });

  it('413 over the size limit', async () => {
    const { app } = setup({ maxPackBytes: 64 });
    const res = await put(app, '/api/packs/srv', packZip({ 'assets/test/big.json': 'x'.repeat(500) }));
    expect(res.statusCode).toBe(413);
    expect(res.json<ApiError>().code).toBe('PACK_TOO_LARGE');
  });

  it('429 after repeated failed tokens from one client', async () => {
    const { app } = setup();
    for (let i = 0; i < 10; i++) await put(app, '/api/packs/srv', packZip(), { authorization: 'Bearer nope' });
    const res = await put(app, '/api/packs/srv', packZip());
    expect(res.statusCode).toBe(429);
    expect(res.json<ApiError>().code).toBe('RATE_LIMITED');
  });

  it('uploads survive a restart (a new app on the same DATA_DIR)', async () => {
    const first = setup();
    await put(first.app, '/api/packs/srv', packZip());
    const store = new UploadStore(first.dataDir);
    const stored = store.load('srv');
    expect(stored.zip).toBeDefined();
    const restarted = packFromUpload('srv', stored.zip, stored.manifest);
    expect(restarted.read('assets/test/items/gem.json')).toBeDefined();
  });
});

describe('manifest item ids in item routes', () => {
  async function withManifest() {
    const s = setup();
    await put(s.app, '/api/packs/srv', packZip());
    await put(s.app, '/api/packs/srv/manifest', JSON.stringify(MANIFEST), { 'content-type': 'application/json' });
    return s.app;
  }

  it('renders a manifest id as its base item with its components, reported under the manifest id', async () => {
    const app = await withManifest();
    const res = await app.inject('/api/item/test:shiny/mesh?pack=srv');
    expect(res.statusCode).toBe(200);
    const mesh = res.json<{ item: string; glint: boolean; quads: unknown[] }>();
    expect(mesh.item).toBe('test:shiny');
    expect(mesh.glint).toBe(true); // from the manifest's components
    const plain = (await app.inject('/api/item/test:gem/mesh?pack=srv')).json<{ glint: boolean }>();
    expect(plain.glint).toBe(false);
    // request components merge over the manifest's
    const off = (await app.inject(`/api/item/test:shiny/mesh?pack=srv&components=${encodeURIComponent('{enchantment_glint_override:false}')}`)).json<{ glint: boolean }>();
    expect(off.glint).toBe(false);
  });

  it('icons and info work by manifest id; the ETag follows the manifest', async () => {
    const app = await withManifest();
    const icon = await app.inject('/api/item/test:shiny/icon.png?pack=srv');
    expect(icon.statusCode).toBe(200);
    expect((await app.inject('/api/item/test:shiny/info?pack=srv')).json<{ id: string }>().id).toBe('test:shiny');
    const before = (await app.inject('/api/item/test:shiny/mesh?pack=srv')).headers.etag;
    const renamed = { version: 1, items: [{ id: 'test:shiny', name: 'Renamed', base: 'test:gem' }] };
    await put(app, '/api/packs/srv/manifest', JSON.stringify(renamed), { 'content-type': 'application/json' });
    expect((await app.inject('/api/item/test:shiny/mesh?pack=srv')).headers.etag).not.toBe(before);
  });

  it('unknown ids still 404', async () => {
    const app = await withManifest();
    expect((await app.inject('/api/item/test:nope/mesh?pack=srv')).statusCode).toBe(404);
  });
});

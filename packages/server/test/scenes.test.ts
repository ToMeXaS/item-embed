import { describe, it, expect } from 'vitest';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import pngjs from 'pngjs';
import { MemoryPack } from '@mcr/core';
import { buildApp } from '../src/app';
import { PackRegistry } from '../src/registry';
import { UploadStore, packFromUpload } from '../src/upload-store';
import { SceneStore } from '../src/scene-store';
import { schemV3 } from '../../core/test/scene/nbt-writer';

const TOKEN = 'secret-token-123';
const enc = new TextEncoder();
const json = (v: unknown) => enc.encode(JSON.stringify(v));
function png(): Uint8Array {
  const p = new pngjs.PNG({ width: 2, height: 2 });
  p.data.fill(255);
  return new Uint8Array(pngjs.PNG.sync.write(p));
}
/** A base pack with one block: stone (a full cube). */
function blockPack(): MemoryPack {
  return new MemoryPack('vanilla', new Map([
    ['assets/minecraft/blockstates/stone.json', json({ variants: { '': { model: 'block/stone' } } })],
    ['assets/minecraft/models/block/stone.json', json({ textures: { all: 'block/stone' }, elements: [{ from: [0, 0, 0], to: [16, 16, 16], faces: Object.fromEntries(['down', 'up', 'north', 'south', 'west', 'east'].map((f) => [f, { texture: '#all' }])) }] })],
    ['assets/minecraft/textures/block/stone.png', png()],
  ]), 'vanilla-hash');
}
const floor = schemV3({ size: [2, 1, 1], palette: ['minecraft:air', 'minecraft:stone', 'minecraft:ghost'], data: [1, 2] });

export function setupScenes(maxSceneBytes?: number, maxPackBytes?: number, maxSceneQuads?: number) {
  const dataDir = mkdtempSync(join(tmpdir(), 'mcr-scn-'));
  const registry = new PackRegistry(blockPack());
  registry.add(packFromUpload('srv', undefined, undefined));
  const scenes = new SceneStore(dataDir);
  const app = buildApp({ registry, scenes, ...(maxSceneQuads ? { maxSceneQuads } : {}), uploads: { store: new UploadStore(dataDir), tokens: new Map([['srv', TOKEN]]), scenes, ...(maxSceneBytes ? { maxSceneBytes } : {}), ...(maxPackBytes ? { maxPackBytes } : {}) } });
  const put = (name: string, body: Uint8Array, auth = TOKEN) =>
    app.inject({ method: 'PUT', url: `/api/packs/srv/scenes/${name}`, payload: Buffer.from(body), headers: { 'content-type': 'application/octet-stream', authorization: `Bearer ${auth}` } });
  return { app, put, scenes };
}

describe('PUT /api/packs/:id/scenes/:name', () => {
  it('stores a schematic and describes it, warning about unknown blocks', async () => {
    const { put, scenes } = setupScenes();
    const res = await put('spawn', floor);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ name: 'spawn', size: [2, 1, 1], blocks: 2, warnings: ['unknown block minecraft:ghost: not drawn'] });
    expect(scenes.list('srv').map((s) => s.name)).toEqual(['spawn']);
  });

  it('rejects an over-limit body by its Content-Length, after checking the token', async () => {
    const { put, app, scenes } = setupScenes(64);
    const body = new Uint8Array(100);
    const res = await put('spawn', body);
    expect(res.statusCode).toBe(413);
    expect(res.json()).toMatchObject({ code: 'SCENE_TOO_LARGE' });
    expect(scenes.list('srv')).toEqual([]);
    expect((await put('spawn', body, 'nope')).statusCode).toBe(403);
    const anon = await app.inject({ method: 'PUT', url: '/api/packs/srv/scenes/spawn', payload: Buffer.from(body), headers: { 'content-type': 'application/octet-stream' } });
    expect(anon.statusCode).toBe(401);
  });

  it('checks the token and the scene limit before the pack-size body limit applies', async () => {
    const { put, app } = setupScenes(64, 32);
    const body = new Uint8Array(100);
    expect((await put('spawn', body, 'nope')).statusCode).toBe(403);
    const big = await put('spawn', body);
    expect(big.statusCode).toBe(413);
    expect(big.json()).toMatchObject({ code: 'SCENE_TOO_LARGE' });
    const anon = await app.inject({ method: 'PUT', url: '/api/packs/srv/scenes/spawn', payload: Buffer.from(body), headers: { 'content-type': 'application/octet-stream' } });
    expect(anon.statusCode).toBe(401);
  });

  it('needs the pack token', async () => {
    const { put } = setupScenes();
    expect((await put('spawn', floor, 'nope')).statusCode).toBe(403);
  });

  it('refuses bad names, non-schematics and oversized schematics', async () => {
    const { put } = setupScenes();
    expect((await put('Bad.Name', floor)).json()).toMatchObject({ code: 'BAD_SCENE' });
    const junk = await put('spawn', Uint8Array.from([1, 2, 3]));
    expect(junk.statusCode).toBe(400);
    expect(junk.json()).toMatchObject({ code: 'BAD_SCENE' });
    const big = await put('spawn', schemV3({ size: [300, 1, 1], palette: ['minecraft:air'], data: new Array(300).fill(0) }));
    expect(big.statusCode).toBe(413);
    expect(big.json()).toMatchObject({ code: 'SCENE_TOO_LARGE' });
  });
});

import { gunzipSync } from 'node:zlib';
import type { SceneMeshJson } from '@mcr/core/wire';

describe('GET /api/scenes and /api/scenes/:name/mesh', () => {
  it('lists a pack\'s scenes; other packs have none', async () => {
    const { app, put } = setupScenes();
    await put('spawn', floor);
    expect((await app.inject('/api/scenes?pack=srv')).json()).toEqual({ pack: 'srv', scenes: [{ name: 'spawn', size: [2, 1, 1], blocks: 2 }] });
    expect((await app.inject('/api/scenes')).json()).toEqual({ pack: 'vanilla', scenes: [] });
  });

  it('serves the mesh with an ETag (304 when unchanged) that moves when the pack changes', async () => {
    const { app, put } = setupScenes();
    await put('spawn', floor);
    const res = await app.inject('/api/scenes/spawn/mesh?pack=srv');
    expect(res.statusCode).toBe(200);
    const mesh = res.json<SceneMeshJson>();
    expect(mesh.groups.opaque.quads).toBe(6); // one stone; the ghost is not drawn
    expect(Buffer.from(mesh.groups.opaque.position, 'base64').length).toBe(6 * 4 * 3 * 4);
    expect(mesh.warnings).toEqual(['unknown block minecraft:ghost: not drawn']);
    const etag = res.headers.etag as string;
    expect((await app.inject({ url: '/api/scenes/spawn/mesh?pack=srv', headers: { 'if-none-match': etag } })).statusCode).toBe(304);
    // a pack upload moves the pack hash, and with it the ETag
    const { zipSync } = await import('fflate');
    const zip = zipSync({ 'pack.mcmeta': enc.encode('{"pack":{"pack_format":60,"description":"x"}}'), 'assets/x/items/a.json': json({ model: { type: 'minecraft:model', model: 'minecraft:block/stone' } }) });
    const upload = await app.inject({ method: 'PUT', url: '/api/packs/srv', payload: Buffer.from(zip), headers: { 'content-type': 'application/zip', authorization: `Bearer ${TOKEN}` } });
    expect(upload.statusCode).toBe(200);
    const after = await app.inject('/api/scenes/spawn/mesh?pack=srv');
    expect(after.statusCode).toBe(200); // the scene survived the pack upload
    expect(after.json<SceneMeshJson>().groups.opaque.quads).toBe(6);
    expect(after.headers.etag).not.toBe(etag);
  });

  it('answers 422 SCENE_TOO_COMPLEX when the scene exceeds the quad limit', async () => {
    const { app, put } = setupScenes(undefined, undefined, 3);
    await put('spawn', floor);
    const res = await app.inject('/api/scenes/spawn/mesh?pack=srv');
    expect(res.statusCode).toBe(422);
    expect(res.json()).toMatchObject({ code: 'SCENE_TOO_COMPLEX' });
  });

  it('answers 400 BAD_SCENE for a stored scene the parser rejects', async () => {
    const { app, scenes } = setupScenes();
    scenes.save('srv', 'junk', Uint8Array.from([1, 2, 3]), { size: [1, 1, 1], blocks: 1 });
    const res = await app.inject('/api/scenes/junk/mesh?pack=srv');
    expect(res.statusCode).toBe(400);
    expect(res.json()).toMatchObject({ code: 'BAD_SCENE' });
  });

  it('compresses the mesh when the client accepts gzip', async () => {
    const { app, put } = setupScenes();
    await put('spawn', floor);
    const res = await app.inject({ url: '/api/scenes/spawn/mesh?pack=srv', headers: { 'accept-encoding': 'gzip' } });
    expect(res.headers['content-encoding']).toBe('gzip');
    expect(JSON.parse(gunzipSync(res.rawPayload).toString()).groups.opaque.quads).toBe(6);
  });

  it('404s an unknown scene with UNKNOWN_SCENE', async () => {
    const { app } = setupScenes();
    const res = await app.inject('/api/scenes/nope/mesh?pack=srv');
    expect(res.statusCode).toBe(404);
    expect(res.json()).toMatchObject({ code: 'UNKNOWN_SCENE' });
  });
});

describe('DELETE /api/packs/:id/scenes/:name', () => {
  const del = (app: ReturnType<typeof setupScenes>['app'], name: string, auth: string | null = TOKEN) =>
    app.inject({ method: 'DELETE', url: `/api/packs/srv/scenes/${name}`, headers: auth ? { authorization: `Bearer ${auth}` } : {} });

  it('removes the scene: no longer listed, its mesh gone, its files gone', async () => {
    const { app, put, scenes } = setupScenes();
    await put('spawn', floor);
    await put('arena', floor);
    expect((await app.inject('/api/scenes/spawn/mesh?pack=srv')).statusCode).toBe(200); // cached now
    const res = await del(app, 'spawn');
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ name: 'spawn', deleted: true });
    expect(scenes.list('srv').map((s) => s.name)).toEqual(['arena']);
    expect(scenes.read('srv', 'spawn')).toBeUndefined();
    expect((await app.inject('/api/scenes/spawn/mesh?pack=srv')).statusCode).toBe(404);
  });

  it('needs the pack token', async () => {
    const { app, put, scenes } = setupScenes();
    await put('spawn', floor);
    expect((await del(app, 'spawn', null)).statusCode).toBe(401);
    expect((await del(app, 'spawn', 'nope')).statusCode).toBe(403);
    expect(scenes.list('srv').map((s) => s.name)).toEqual(['spawn']);
  });

  it('says so for a scene that does not exist', async () => {
    const { app } = setupScenes();
    const res = await del(app, 'nope');
    expect(res.statusCode).toBe(404);
    expect(res.json()).toMatchObject({ code: 'UNKNOWN_SCENE' });
  });
});

describe('scene facing (the way the uploader was looking, Minecraft yaw: 0 south, 90 west, 180 north, 270 east)', () => {
  it('is stored with the scene, listed, and sent with its mesh', async () => {
    const { app, put } = setupScenes();
    expect((await put('spawn?facing=90', floor)).json()).toMatchObject({ name: 'spawn', facing: 90 });
    expect((await app.inject('/api/scenes?pack=srv')).json().scenes).toEqual([{ name: 'spawn', size: [2, 1, 1], blocks: 2, facing: 90 }]);
    expect((await app.inject('/api/scenes/spawn/mesh?pack=srv')).json().facing).toBe(90);
  });

  it('is turned into 0-360 degrees, to a tenth', async () => {
    const { put } = setupScenes();
    expect((await put('a?facing=-90', floor)).json().facing).toBe(270);
    expect((await put('b?facing=-179.96', floor)).json().facing).toBe(180);
    expect((await put('c?facing=12.34', floor)).json().facing).toBe(12.3);
  });

  it('is left out when not given (the scene keeps its own axes)', async () => {
    const { app, put } = setupScenes();
    expect((await put('spawn', floor)).json()).not.toHaveProperty('facing');
    expect((await app.inject('/api/scenes/spawn/mesh?pack=srv')).json()).not.toHaveProperty('facing');
  });

  it('refuses a facing that is not a number', async () => {
    const { put, scenes } = setupScenes();
    const res = await put('spawn?facing=north-ish', floor);
    expect(res.statusCode).toBe(400);
    expect(res.json()).toMatchObject({ code: 'BAD_SCENE' });
    expect(scenes.list('srv')).toEqual([]);
  });

  it('a new facing for the same file is not served from the old mesh', async () => {
    const { app, put } = setupScenes();
    await put('spawn?facing=0', floor);
    expect((await app.inject('/api/scenes/spawn/mesh?pack=srv')).json().facing).toBe(0);
    await put('spawn?facing=180', floor);
    expect((await app.inject('/api/scenes/spawn/mesh?pack=srv')).json().facing).toBe(180);
  });
});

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

export function setupScenes(maxSceneBytes?: number, maxPackBytes?: number) {
  const dataDir = mkdtempSync(join(tmpdir(), 'mcr-scn-'));
  const registry = new PackRegistry(blockPack());
  registry.add(packFromUpload('srv', undefined, undefined));
  const scenes = new SceneStore(dataDir);
  const app = buildApp({ registry, scenes, uploads: { store: new UploadStore(dataDir), tokens: new Map([['srv', TOKEN]]), scenes, ...(maxSceneBytes ? { maxSceneBytes } : {}), ...(maxPackBytes ? { maxPackBytes } : {}) } });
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

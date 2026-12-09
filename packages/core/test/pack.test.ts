import { describe, it, expect } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { zipSync, strToU8 } from 'fflate';
import { LayeredPack, readJson } from '../src/pack';
import { loadPackFromPath, loadPackFromZip, PackLimitError } from '../src/node';
import { RenderError } from '../src/errors';
import { assetPath } from '../src/ids';
import { fixturePack } from './helpers';

describe('MemoryPack', () => {
  it('reads and lists files', () => {
    const pack = fixturePack({ 'assets/minecraft/items/a.json': { x: 1 }, 'assets/minecraft/items/b.json': {}, 'other.txt': 'hi' });
    expect(readJson(pack, 'assets/minecraft/items/a.json')).toEqual({ x: 1 });
    expect(pack.read('missing')).toBeUndefined();
    expect(pack.list('assets/minecraft/items/')).toEqual(['assets/minecraft/items/a.json', 'assets/minecraft/items/b.json']);
  });

  it('throws INTERNAL on invalid JSON', () => {
    const pack = fixturePack({ 'bad.json': new TextEncoder().encode('{nope') });
    expect(() => readJson(pack, 'bad.json')).toThrow(RenderError);
  });
});

describe('LayeredPack', () => {
  it('reads from the first layer that has the file and unions listings', () => {
    const top = fixturePack({ 'a.json': { from: 'top' } }, 'top');
    const bottom = fixturePack({ 'a.json': { from: 'bottom' }, 'b.json': {} }, 'bottom');
    const pack = new LayeredPack('layered', [top, bottom]);
    expect(readJson(pack, 'a.json')).toEqual({ from: 'top' });
    expect(readJson(pack, 'b.json')).toEqual({});
    expect(pack.list('')).toEqual(['a.json', 'b.json']);
    expect(pack.hash).toBe('top+bottom');
  });
});

describe('loadPackFromPath', () => {
  it('loads a directory with forward-slash paths', () => {
    const dir = mkdtempSync(join(tmpdir(), 'mcr-'));
    mkdirSync(join(dir, 'assets', 'minecraft'), { recursive: true });
    writeFileSync(join(dir, 'assets', 'minecraft', 'x.json'), '{"ok":true}');
    const pack = loadPackFromPath('dir', dir);
    expect(readJson(pack, 'assets/minecraft/x.json')).toEqual({ ok: true });
    expect(pack.hash).toMatch(/^[0-9a-f]{12}$/);
  });

  it('loads a zip and the hash changes with content', () => {
    const dir = mkdtempSync(join(tmpdir(), 'mcr-'));
    const zipA = join(dir, 'a.zip');
    const zipB = join(dir, 'b.zip');
    writeFileSync(zipA, zipSync({ 'assets/minecraft/items/x.json': strToU8('{"v":1}') }));
    writeFileSync(zipB, zipSync({ 'assets/minecraft/items/x.json': strToU8('{"v":2}') }));
    const a = loadPackFromPath('a', zipA);
    expect(readJson(a, 'assets/minecraft/items/x.json')).toEqual({ v: 1 });
    expect(a.hash).not.toBe(loadPackFromPath('b', zipB).hash);
  });
});

describe('loadPackFromZip (untrusted zips)', () => {
  const zip = (files: Record<string, string>) =>
    zipSync(Object.fromEntries(Object.entries(files).map(([k, v]) => [k, strToU8(v)])));

  it('keeps pack.mcmeta and assets/*/{items,models,textures} only, normalizing backslashes', () => {
    const pack = loadPackFromZip('z', zip({
      'pack.mcmeta': '{}',
      [['assets', 'nexo', 'items', 'sofa.json'].join(String.fromCharCode(92))]: '{"model":{}}', // Windows-style backslashes
      'assets/nexo/models/a.json': '{}',
      'assets/nexo/textures/a.png': 'png',
      'assets/minecraft/shaders/core/gui.fsh': 'shader',
      'assets/minecraft/sounds.json': '{}',
      'readme.txt': 'hi',
    }));
    expect(pack.list('')).toEqual(['assets/nexo/items/sofa.json', 'assets/nexo/models/a.json', 'assets/nexo/textures/a.png', 'pack.mcmeta']);
    expect(pack.hash).toMatch(/^[0-9a-f]{12}$/);
  });

  it('keeps equipment assets', () => {
    const pack = loadPackFromZip('z', zip({ 'assets/nexo/equipment/forest.json': '{"layers":{}}' }));
    expect(pack.list('')).toEqual(['assets/nexo/equipment/forest.json']);
  });

  it('skips path-traversal and absolute entries', () => {
    const pack = loadPackFromZip('z', zip({
      'assets/nexo/items/../../../../evil.json': '{}',
      '/assets/nexo/items/abs.json': '{}',
      'C:/assets/nexo/items/drive.json': '{}',
      'assets/nexo/items/ok.json': '{}',
    }));
    expect(pack.list('')).toEqual(['assets/nexo/items/ok.json']);
  });

  it('rejects archives over the entry-count or uncompressed-size limits', () => {
    const many = zip(Object.fromEntries(Array.from({ length: 5 }, (_, i) => [`assets/a/items/${i}.json`, '{}'])));
    expect(() => loadPackFromZip('z', many, { maxEntries: 4 })).toThrow(PackLimitError);
    const big = zip({ 'assets/a/textures/big.png': 'x'.repeat(2000) });
    expect(() => loadPackFromZip('z', big, { maxUncompressedBytes: 1000 })).toThrow(PackLimitError);
  });
});

describe('blockstates', () => {
  it('are kept when loading a pack zip, and assetPath finds them', () => {
    const zip = zipSync({ 'assets/minecraft/blockstates/oak_door.json': strToU8('{"variants":{}}'), 'assets/minecraft/sounds.json': strToU8('{}') });
    const pack = loadPackFromZip('t', zip);
    expect(pack.read(assetPath('oak_door', 'blockstates', '.json'))).toBeDefined();
    expect(pack.read('assets/minecraft/sounds.json')).toBeUndefined();
  });
});

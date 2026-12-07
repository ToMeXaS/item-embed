import { describe, it, expect } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { zipSync, strToU8 } from 'fflate';
import { LayeredPack, readJson } from '../src/pack';
import { loadPackFromPath } from '../src/node';
import { RenderError } from '../src/errors';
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
    writeFileSync(zipA, zipSync({ 'assets/minecraft/x.json': strToU8('{"v":1}') }));
    writeFileSync(zipB, zipSync({ 'assets/minecraft/x.json': strToU8('{"v":2}') }));
    const a = loadPackFromPath('a', zipA);
    expect(readJson(a, 'assets/minecraft/x.json')).toEqual({ v: 1 });
    expect(a.hash).not.toBe(loadPackFromPath('b', zipB).hash);
  });
});

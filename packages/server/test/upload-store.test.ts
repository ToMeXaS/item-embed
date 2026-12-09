import { describe, it, expect } from 'vitest';
import { mkdtempSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { zipSync, strToU8 } from 'fflate';
import { packFromUpload, UploadStore } from '../src/upload-store';

const zip = (files: Record<string, string>) => zipSync(Object.fromEntries(Object.entries(files).map(([k, v]) => [k, strToU8(v)])));

describe('UploadStore', () => {
  it('keeps uploaded packs and manifests on disk and reads them back', () => {
    const dir = mkdtempSync(join(tmpdir(), 'mcr-data-'));
    const store = new UploadStore(dir);
    expect(store.load('nexo')).toEqual({});
    const pack = zip({ 'assets/minecraft/items/a.json': '{}' });
    store.save('nexo', { zip: pack, manifest: { version: 1, items: [] } });
    expect(store.load('nexo')).toEqual({ zip: pack, manifest: { version: 1, items: [] } });
    // a fresh store over the same directory (an API restart) sees it too
    expect(new UploadStore(dir).load('nexo').zip).toEqual(pack);
  });

  it('a manifest-only save keeps the pack; a pack-only save keeps the manifest', () => {
    const store = new UploadStore(mkdtempSync(join(tmpdir(), 'mcr-data-')));
    const pack = zip({ 'assets/x': '1' });
    store.save('p', { zip: pack });
    store.save('p', { manifest: { version: 1, items: [{ id: 'a:b', base: 'stick' }] } });
    expect(store.load('p').zip).toEqual(pack);
    store.save('p', { zip: zip({ 'assets/y': '2' }) });
    expect(store.load('p').manifest).toEqual({ version: 1, items: [{ id: 'a:b', base: 'stick' }] });
  });

  it('swaps atomically: no temporary directories are left behind', () => {
    const dir = mkdtempSync(join(tmpdir(), 'mcr-data-'));
    const store = new UploadStore(dir);
    store.save('p', { zip: zip({ 'assets/x': '1' }) });
    store.save('p', { zip: zip({ 'assets/x': '2' }) });
    expect(readdirSync(join(dir, 'packs'))).toEqual(['p']);
  });
});

describe('packFromUpload', () => {
  it('builds a pack whose hash covers both the zip and the manifest', () => {
    const z = zip({ 'assets/minecraft/items/a.json': '{"model":{"type":"minecraft:model","model":"x"}}' });
    const a = packFromUpload('p', z, { version: 1, items: [] });
    const b = packFromUpload('p', z, { version: 1, items: [{ id: 'a:b', base: 'stick' }] });
    expect(a.read('assets/minecraft/items/a.json')).toBeDefined();
    expect(a.hash).not.toBe(b.hash);
    expect(packFromUpload('p', undefined, undefined).list('assets/')).toEqual([]); // never uploaded: empty
  });
});

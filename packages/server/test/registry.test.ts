import { describe, it, expect } from 'vitest';
import { parseManifest, RenderError } from '@mcr/core';
import { PackRegistry } from '../src/registry';
import { fixturePack } from './fixture';

describe('PackRegistry', () => {
  it('layers a pack over its parent and lists ids in registration order', () => {
    const r = new PackRegistry(fixturePack('vanilla'));
    r.add(fixturePack('nexo', 'custom_stick'));
    expect(r.ids()).toEqual(['vanilla', 'nexo']);
    expect(r.get('nexo').hash).toBe('nexo-hash+vanilla-hash');
    expect(r.get('nexo').read('assets/minecraft/textures/item/custom_stick.png')).toBeDefined();
    expect(r.get('nexo').read('assets/minecraft/textures/item/stick.png')).toBeDefined(); // from vanilla
  });

  it('rejects an unknown parent', () => {
    const r = new PackRegistry(fixturePack('vanilla'));
    expect(() => r.add(fixturePack('x'), 'missing')).toThrow(RenderError);
  });

  it('replace() swaps a pack in place, keeping its parent; children see the new parent', () => {
    const r = new PackRegistry(fixturePack('vanilla'));
    r.add(fixturePack('base', 'a'));
    r.add(fixturePack('child', 'b'), 'base');
    const before = r.get('child').hash;

    const updated = fixturePack('base', 'c');
    Object.defineProperty(updated, 'hash', { value: 'base-v2' });
    r.replace(updated);

    expect(r.get('base').hash).toBe('base-v2+vanilla-hash');
    expect(r.get('base').read('assets/minecraft/textures/item/c.png')).toBeDefined();
    expect(r.get('child').hash).not.toBe(before);
    expect(r.get('child').read('assets/minecraft/textures/item/c.png')).toBeDefined();
  });

  it('replace() of an unregistered id throws PACK_NOT_FOUND', () => {
    const r = new PackRegistry(fixturePack('vanilla'));
    expect(() => r.replace(fixturePack('ghost'))).toThrow(RenderError);
  });

  it("keeps each pack's own item manifest; replace() can update it", () => {
    const r = new PackRegistry(fixturePack('vanilla'));
    const pack = fixturePack('nexo', 'custom_stick');
    const m1 = parseManifest({ version: 1, items: [{ id: 'nexo:a', base: 'stick' }] }, pack);
    r.add(pack, 'vanilla', m1);
    expect(r.manifest('nexo')).toBe(m1);
    expect(r.manifest('vanilla')).toBeUndefined();
    const m2 = parseManifest({ version: 1, items: [] }, pack);
    r.replace(pack, m2);
    expect(r.manifest('nexo')).toBe(m2);
    r.replace(pack); // pack only: the manifest stays
    expect(r.manifest('nexo')).toBe(m2);
  });
});

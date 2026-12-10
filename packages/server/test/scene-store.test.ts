import { describe, it, expect } from 'vitest';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SceneStore } from '../src/scene-store';

describe('SceneStore', () => {
  it('saves, lists (sorted), reads and replaces scenes per pack', () => {
    const store = new SceneStore(mkdtempSync(join(tmpdir(), 'mcr-scenes-')));
    store.save('srv', 'spawn', Uint8Array.from([1, 2]), { size: [2, 1, 1], blocks: 2 });
    store.save('srv', 'arena', Uint8Array.from([3]), { size: [1, 1, 1], blocks: 1 });
    expect(store.list('srv').map((s) => s.name)).toEqual(['arena', 'spawn']);
    expect(Array.from(store.read('srv', 'spawn')!)).toEqual([1, 2]);
    const before = store.info('srv', 'spawn')!.hash;
    store.save('srv', 'spawn', Uint8Array.from([9]), { size: [1, 1, 1], blocks: 1 });
    expect(store.info('srv', 'spawn')).toMatchObject({ name: 'spawn', size: [1, 1, 1], blocks: 1 });
    expect(store.info('srv', 'spawn')!.hash).not.toBe(before);
    expect(store.list('other')).toEqual([]);
  });

  it('refuses names outside [a-z0-9_-] (no path tricks)', () => {
    const store = new SceneStore(mkdtempSync(join(tmpdir(), 'mcr-scenes-')));
    expect(() => store.save('srv', '../x', Uint8Array.from([1]), { size: [1, 1, 1], blocks: 1 })).toThrow();
    expect(store.read('srv', '../x')).toBeUndefined();
  });
});

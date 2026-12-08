import { describe, it, expect } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { rendererVersion } from '../src/version';

describe('rendererVersion', () => {
  it('hashes the renderer source tree: stable when unchanged, different after any change', () => {
    const dir = mkdtempSync(join(tmpdir(), 'mcr-ver-'));
    mkdirSync(join(dir, 'player'));
    writeFileSync(join(dir, 'a.ts'), 'export const a = 1;');
    writeFileSync(join(dir, 'player', 'b.ts'), 'export const b = 2;');
    const v1 = rendererVersion([dir]);
    expect(v1).toMatch(/^[0-9a-f]{12}$/);
    expect(rendererVersion([dir])).toBe(v1);
    writeFileSync(join(dir, 'player', 'b.ts'), 'export const b = 3;');
    expect(rendererVersion([dir])).not.toBe(v1);
  });

  it('an explicit override wins (e.g. a release tag set by the operator)', () => {
    expect(rendererVersion([], 'release-42')).toBe('release-42');
  });
});

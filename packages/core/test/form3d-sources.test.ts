import { describe, it, expect } from 'vitest';
import { hasVanilla, vanillaPack } from './vanilla';
import { form3dSource } from '../src/form3d-sources';
import { supportsForm3d } from '../src/form3d';
import { renderItem } from '../src/render';

describe.skipIf(!hasVanilla)('3D sources (vanilla)', () => {
  const pack = vanillaPack();
  it('picks armour, then entities, then flat-icon blocks; cube blocks have none', () => {
    expect(form3dSource(pack, 'diamond_chestplate')?.kind).toBe('armour');
    expect(form3dSource(pack, 'oak_boat')?.kind).toBe('entity');
    expect(form3dSource(pack, 'oak_door')).toMatchObject({ kind: 'block', block: 'minecraft:oak_door', tall: true });
    expect(form3dSource(pack, 'cauldron')?.kind).toBe('block');
    expect(form3dSource(pack, 'oak_sign')?.kind).toBe('block');
    expect(form3dSource(pack, 'stone')).toBeUndefined();
    expect(form3dSource(pack, 'chest')).toBeUndefined();
    expect(supportsForm3d(pack, 'oak_boat')).toBe(true);
  });
  it('furniture comes before everything when the manifest gives a placed form', () => {
    const placed = { components: '{item_model:"minecraft:oak_door"}', display: 'fixed' as const, scale: [1, 1, 1] as [number, number, number], translation: [0, 0, 0] as [number, number, number] };
    expect(form3dSource(pack, 'diamond_chestplate', {}, placed)?.kind).toBe('armour');
    expect(form3dSource(pack, 'stick', {}, placed)?.kind).toBe('furniture');
  });
  it('renders 3D forms with faces, block views and no warnings', () => {
    for (const id of ['oak_boat', 'oak_chest_boat', 'bamboo_raft', 'minecart', 'hopper_minecart', 'armor_stand', 'end_crystal', 'item_frame', 'painting', 'oak_door', 'oak_sign', 'oak_hanging_sign', 'cauldron', 'brewing_stand', 'cake', 'flower_pot', 'lantern', 'oak_sapling']) {
      const mesh = renderItem(pack, id, { form: '3d' });
      expect(mesh.quads.length, id).toBeGreaterThan(0);
      expect(mesh.warnings, id).toEqual([]);
      expect(mesh.display.gui?.rotation, id).toEqual([30, 225, 0]);
    }
  });
  it('a tall block stacks both halves (twice as tall as wide before fitting)', () => {
    const ys = renderItem(pack, 'oak_door', { form: '3d' }).quads.flatMap((q) => [q.positions[1], q.positions[4], q.positions[7], q.positions[10]]);
    expect(Math.max(...ys) - Math.min(...ys)).toBeCloseTo(16); // 32 tall, fitted to 16
  });
  it('cube blocks still warn NO_3D_FORM', () => {
    expect(renderItem(pack, 'stone', { form: '3d' }).warnings.map((w) => w.code)).toContain('NO_3D_FORM');
  });
});

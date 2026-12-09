import { describe, it, expect } from 'vitest';
import { transformationMatrix } from '../src/transformation';
import { transformPoint } from '../src/player/mat4';
import { evaluateItem } from '../src/evaluator';
import { renderItem, type ItemMesh } from '../src/render';
import type { MeshQuad } from '../src/types';
import { fixturePack, makePng } from './helpers';
import { hasVanilla, vanillaPack } from './vanilla';

const A = 'assets/minecraft/';
const cube = { textures: { all: 'block/stone' }, elements: [{ from: [0, 0, 0], to: [16, 16, 16], faces: Object.fromEntries(['down', 'up', 'north', 'south', 'west', 'east'].map((f) => [f, { texture: '#all' }])) }] };
const pack = fixturePack({
  [`${A}models/block/cube.json`]: cube,
  [`${A}textures/block/stone.png`]: makePng(2, 2, () => [120, 120, 120, 255]),
  // 26.x: any item model node may carry a transformation; nested ones compose parent first (beds: the foot moved back)
  [`${A}items/moved.json`]: { model: { type: 'minecraft:model', model: 'block/cube', transformation: { translation: [0.5, 0, 0] } } },
  [`${A}items/nested.json`]: {
    model: {
      type: 'minecraft:select', property: 'minecraft:display_context', cases: [], transformation: { translation: [0, 1, 0] },
      fallback: { type: 'minecraft:model', model: 'block/cube', transformation: { scale: [0.5, 0.5, 0.5] } },
    },
  },
  [`${A}items/mirrored.json`]: { model: { type: 'minecraft:model', model: 'block/cube', transformation: { scale: [-1, 1, 1], translation: [1, 0, 0] } } },
  [`${A}items/turned.json`]: { model: { type: 'minecraft:model', model: 'block/cube', transformation: { left_rotation: [0, 0.7071068, 0, 0.7071068] } } },
});

function bounds(m: ItemMesh) {
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (const q of m.quads) for (let i = 0; i < 12; i++) {
    min[i % 3] = Math.min(min[i % 3], q.positions[i]);
    max[i % 3] = Math.max(max[i % 3], q.positions[i]);
  }
  return { min: min.map((v) => +v.toFixed(3)), max: max.map((v) => +v.toFixed(3)) };
}
/** Our corner order is TL,TR,BR,BL seen from outside: (p1−p0)×(p3−p0) points against the normal. */
function facesOutward(q: MeshQuad): boolean {
  const p = (i: number) => q.positions.slice(i * 3, i * 3 + 3);
  const a = p(1).map((v, i) => v - p(0)[i]), b = p(3).map((v, i) => v - p(0)[i]);
  const c = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  return c[0] * q.normal[0] + c[1] * q.normal[1] + c[2] * q.normal[2] < 0;
}

describe('transformationMatrix (Mojang Transformation: translation · left rotation · scale · right rotation)', () => {
  it('composes in Mojang order, quaternions as [x, y, z, w], translation in blocks', () => {
    const m = transformationMatrix({ translation: [1, 0, 0], left_rotation: [0, 0.7071068, 0, 0.7071068], scale: [2, 2, 2] })!;
    // (1,0,0) scaled ×2 → (2,0,0), turned 90° about +Y → (0,0,−2), then moved +1 x
    const p = transformPoint(m, [1, 0, 0]);
    expect(p.map((v) => +v.toFixed(5))).toEqual([1, 0, -2]);
  });

  it('accepts axis-angle rotations and fills defaults', () => {
    const m = transformationMatrix({ right_rotation: { axis: [1, 0, 0], angle: Math.PI } })!;
    expect(transformPoint(m, [0, 1, 0]).map((v) => +v.toFixed(5))).toEqual([0, -1, 0]);
    expect(transformationMatrix(undefined)).toBeUndefined();
  });
});

describe('item model transformations', () => {
  it('the evaluator composes transformations down the tree onto each part', () => {
    const { parts } = evaluateItem(pack, 'nested', { components: {}, display: 'gui', use: 0 });
    expect(transformPoint(parts[0].transform!, [1, 1, 1]).map((v) => +v.toFixed(5))).toEqual([0.5, 1.5, 0.5]);
  });

  it('moves, scales and turns the rendered faces (translation in blocks = 16 px)', () => {
    expect(bounds(renderItem(pack, 'moved'))).toEqual({ min: [8, 0, 0], max: [24, 16, 16] });
    expect(bounds(renderItem(pack, 'nested'))).toEqual({ min: [0, 16, 0], max: [8, 24, 8] });
    const turned = renderItem(pack, 'turned');
    expect(turned.quads.every(facesOutward)).toBe(true);
    // the +X face now faces −Z
    expect(turned.quads.some((q) => Math.abs(q.normal[2] + 1) < 1e-6)).toBe(true);
  });

  it('a mirroring transformation keeps faces pointing outward', () => {
    const m = renderItem(pack, 'mirrored');
    expect(bounds(m)).toEqual({ min: [0, 0, 0], max: [16, 16, 16] });
    expect(m.quads.every(facesOutward)).toBe(true);
  });
});

describe.skipIf(!hasVanilla)('item model transformations (vanilla)', () => {
  it('26.x beds are two block models, the foot moved one block back', () => {
    const m = renderItem(vanillaPack(), 'red_bed');
    expect(m.warnings).toEqual([]);
    const b = bounds(m);
    expect(b.max[2] - b.min[2]).toBeCloseTo(32, 1);
    expect(m.quads.every(facesOutward)).toBe(true);
  });

  it('special models are placed by their transformation: shulker fills the block, heads sit on its floor, the statue stands in it', () => {
    const v = vanillaPack();
    const shulker = bounds(renderItem(v, 'red_shulker_box'));
    for (let a = 0; a < 3; a++) {
      expect(shulker.min[a]).toBeGreaterThan(-0.05);
      expect(shulker.max[a]).toBeLessThan(16.05);
    }
    const skull = bounds(renderItem(v, 'skeleton_skull'));
    expect(skull).toEqual({ min: [4, 0, 4], max: [12, 8, 12] });
    const statue = renderItem(v, 'copper_golem_statue');
    expect(statue.warnings).toEqual([]);
    const s = bounds(statue);
    expect(s.min[1]).toBeGreaterThan(-0.5);
    expect((s.min[0] + s.max[0]) / 2).toBeCloseTo(8, 0);
    for (const id of ['red_shulker_box', 'skeleton_skull', 'copper_golem_statue', 'red_banner', 'conduit', 'shield', 'trident', 'chest', 'decorated_pot']) {
      expect(renderItem(v, id).quads.every(facesOutward), id).toBe(true);
    }
  });
});

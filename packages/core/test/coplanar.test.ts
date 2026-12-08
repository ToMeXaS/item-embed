import { describe, it, expect } from 'vitest';
import { COPLANAR_EPSILON, separateCoplanar } from '../src/coplanar';
import { elementQuads, makeQuad, type Quad } from '../src/geometry';
import type { ModelElement, Vec3 } from '../src/types';

const E = COPLANAR_EPSILON;
const south = (x1: number, y1: number, x2: number, y2: number, z: number): Quad =>
  makeQuad('south', [x1, y1, z - 1], [x2, y2, z], [0, 0, 1, 1], 't', 0xffffff, true);
const z = (q: Quad) => q.positions[0][2];
/** Each quad as its own solid. */
const solo = (quads: Quad[]) => separateCoplanar(quads.map((q) => [q])).map(([q]) => q);
const box = (from: Vec3, to: Vec3): Quad[] =>
  elementQuads({ from, to, faces: Object.fromEntries(['north', 'south', 'east', 'west', 'up', 'down'].map((f) => [f, { texture: 't' }])) } as ModelElement, []);
const bounds = (quads: Quad[]) => {
  const pts = quads.flatMap((q) => q.positions);
  return [0, 1, 2].map((a) => [Math.min(...pts.map((p) => p[a])), Math.max(...pts.map((p) => p[a]))]);
};

describe('separateCoplanar', () => {
  it('raises a later solid whose face overlaps an earlier coplanar face; the first stays put', () => {
    const [a, b] = solo([south(0, 0, 16, 16, 9), south(3, 3, 13, 13, 9)]);
    expect(z(a)).toBe(9);
    expect(z(b)).toBeCloseTo(9 + E, 10);
  });

  it('stacks by overlap depth: each solid sits above every earlier solid it overlaps', () => {
    const out = solo([south(0, 0, 16, 16, 9), south(2, 2, 14, 14, 9), south(4, 4, 6, 6, 9), south(10, 10, 12, 12, 9)]);
    expect(out.map(z).map((v) => Math.round((v - 9) / E))).toEqual([0, 1, 2, 2]);
  });

  it('a solid overlapping only an already-raised solid still ends up above it', () => {
    const out = solo([south(0, 0, 8, 8, 9), south(4, 4, 12, 12, 9), south(9, 9, 12, 12, 9)]);
    expect(out.map(z).map((v) => Math.round((v - 9) / E))).toEqual([0, 1, 2]);
  });

  it('leaves touching, non-overlapping, parallel-but-distinct and opposite-facing faces alone', () => {
    const north = makeQuad('north', [0, 0, 9], [16, 16, 10], [0, 0, 1, 1], 't', 0xffffff, true);
    const out = solo([south(0, 0, 8, 16, 9), south(8, 0, 16, 16, 9), south(0, 0, 16, 16, 9.5), north]);
    expect(out.map(z)).toEqual([9, 9, 9.5, 9]);
  });

  it('grows a raised solid as a whole, so its box stays closed (no cracks at the edges)', () => {
    // body 8×12×4 then an arm box whose front face is coplanar with the body front and overlaps it
    const [body, arm] = separateCoplanar([box([-4, 12, -2], [4, 24, 2]), box([2, 12, -2], [6, 24, 2])]);
    expect(bounds(body)).toEqual([[-4, 4], [12, 24], [-2, 2]]);
    const b = bounds(arm);
    [[2 - E, 6 + E], [12 - E, 24 + E], [-2 - E, 2 + E]].forEach(([lo, hi], i) => {
      expect(b[i][0]).toBeCloseTo(lo, 10);
      expect(b[i][1]).toBeCloseTo(hi, 10);
    });
    // every corner of every face is shared by exactly three faces of the grown box → closed
    const key = (p: Vec3) => p.map((v) => v.toFixed(6)).join(',');
    const counts = new Map<string, number>();
    for (const q of arm) for (const p of q.positions) counts.set(key(p), (counts.get(key(p)) ?? 0) + 1);
    expect([...counts.values()].every((c) => c === 3)).toBe(true);
    expect(counts.size).toBe(8);
  });

  it('faces of the same solid never raise each other', () => {
    const [same] = separateCoplanar([[south(0, 0, 16, 16, 9), south(3, 3, 13, 13, 9)]]);
    expect(same.map(z)).toEqual([9, 9]);
  });

  it('handles rotated solids (the plane moves along the rotated normal)', () => {
    const rot = { origin: [8, 8, 8] as Vec3, axis: 'y' as const, angle: 45 };
    const el = (from: Vec3, to: Vec3): ModelElement => ({ from, to, rotation: rot, faces: { south: { texture: 't' } } });
    const [a] = elementQuads(el([0, 0, 0], [16, 16, 9]), []);
    const [b] = elementQuads(el([4, 4, 0], [12, 12, 9]), []);
    const [, [b2]] = separateCoplanar([[a], [b]]);
    const plane = (q: Quad) => q.normal[0] * q.positions[0][0] + q.normal[1] * q.positions[0][1] + q.normal[2] * q.positions[0][2];
    expect(plane(b2) - plane(b)).toBeCloseTo(E, 10);
  });

  it('does not mutate its input', () => {
    const input = [[south(0, 0, 16, 16, 9)], [south(3, 3, 13, 13, 9)]];
    separateCoplanar(input);
    expect(z(input[1][0])).toBe(9);
  });
});

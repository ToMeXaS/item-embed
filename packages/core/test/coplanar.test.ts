import { describe, it, expect } from 'vitest';
import { COPLANAR_EPSILON, separateCoplanar } from '../src/coplanar';
import { elementQuads, makeQuad, type Quad } from '../src/geometry';
import type { ModelElement } from '../src/types';

const south = (x1: number, y1: number, x2: number, y2: number, z: number): Quad =>
  makeQuad('south', [x1, y1, z - 1], [x2, y2, z], [0, 0, 1, 1], 't', 0xffffff, true);
const z = (q: Quad) => q.positions[0][2];

describe('separateCoplanar', () => {
  it('pushes a later overlapping coplanar face out along its normal; the first stays put', () => {
    const [a, b] = separateCoplanar([south(0, 0, 16, 16, 9), south(3, 3, 13, 13, 9)]);
    expect(z(a)).toBe(9);
    expect(z(b)).toBeCloseTo(9 + COPLANAR_EPSILON, 10);
  });

  it('stacks by overlap depth: each face sits above every earlier face it overlaps', () => {
    const out = separateCoplanar([south(0, 0, 16, 16, 9), south(2, 2, 14, 14, 9), south(4, 4, 6, 6, 9), south(10, 10, 12, 12, 9)]);
    expect(out.map(z).map((v) => Math.round((v - 9) / COPLANAR_EPSILON))).toEqual([0, 1, 2, 2]);
  });

  it('a face overlapping only an already-raised face still ends up above it', () => {
    // b overlaps a (raised to 1), c overlaps only b → must be 2, not 1
    const out = separateCoplanar([south(0, 0, 8, 8, 9), south(4, 4, 12, 12, 9), south(9, 9, 12, 12, 9)]);
    expect(out.map(z).map((v) => Math.round((v - 9) / COPLANAR_EPSILON))).toEqual([0, 1, 2]);
  });

  it('leaves touching, non-overlapping, parallel-but-distinct and opposite-facing faces alone', () => {
    const north = makeQuad('north', [0, 0, 9], [16, 16, 10], [0, 0, 1, 1], 't', 0xffffff, true); // plane z=9 facing −Z
    const out = separateCoplanar([south(0, 0, 8, 16, 9), south(8, 0, 16, 16, 9), south(0, 0, 16, 16, 9.5), north]);
    expect(out.map(z)).toEqual([9, 9, 9.5, 9]);
  });

  it('handles rotated coplanar faces (offset along the rotated normal)', () => {
    const rot = { origin: [8, 8, 8] as [number, number, number], axis: 'y' as const, angle: 45 };
    const el = (from: [number, number, number], to: [number, number, number]): ModelElement => ({ from, to, rotation: rot, faces: { south: { texture: 't' } } });
    const [a] = elementQuads(el([0, 0, 0], [16, 16, 9]), []);
    const [b] = elementQuads(el([4, 4, 0], [12, 12, 9]), []);
    const [, b2] = separateCoplanar([a, b]);
    const moved = b2.positions[0].map((v, i) => v - b.positions[0][i]);
    moved.forEach((v, i) => expect(v).toBeCloseTo(b.normal[i] * COPLANAR_EPSILON, 10));
  });

  it('does not mutate its input', () => {
    const input = [south(0, 0, 16, 16, 9), south(3, 3, 13, 13, 9)];
    separateCoplanar(input);
    expect(z(input[1])).toBe(9);
  });
});

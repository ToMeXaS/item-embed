import type { Quad } from './geometry';
import type { Vec3 } from './types';

/**
 * Model pixels a later coplanar face is raised per overlap level. Invisible (1/1600 block), but well above the
 * viewer's depth-buffer resolution (see the viewer's camera near/max-distance limits).
 */
export const COPLANAR_EPSILON = 0.01;

const round = (n: number) => Math.round(n * 1e4) / 1e4;

interface Placed { lo: Vec3; hi: Vec3; rank: number }

/** Coplanar boxes overlap when their intersection has area (two extents > 0), not merely a shared edge. */
function overlaps(a: Placed | { lo: Vec3; hi: Vec3 }, b: Placed): boolean {
  const ext = [0, 1, 2].map((i) => Math.min(a.hi[i], b.hi[i]) - Math.max(a.lo[i], b.lo[i]));
  if (ext.some((e) => e < -1e-6)) return false;
  const [first, second] = ext.sort((x, y) => y - x);
  return first > 1e-3 && second > 1e-3;
}

/**
 * Minecraft draws a model's quads in order with a less-or-equal depth test, so where two faces lie in the same
 * plane and overlap, the later one is shown. A GPU only reproduces that if both faces produce bit-identical depth,
 * which differently shaped triangles don't — the result is z-fighting that flickers as the camera moves.
 * This makes the Minecraft result explicit: each face is raised along its normal one step above every earlier
 * face it overlaps in the same plane and orientation. Inputs are not mutated.
 */
export function separateCoplanar(quads: Quad[]): Quad[] {
  const planes = new Map<string, Placed[]>();
  return quads.map((q) => {
    const len = Math.hypot(q.normal[0], q.normal[1], q.normal[2]);
    if (!len) return q;
    const n: Vec3 = [q.normal[0] / len, q.normal[1] / len, q.normal[2] / len];
    const p0 = q.positions[0];
    const key = `${round(n[0])},${round(n[1])},${round(n[2])}|${round(n[0] * p0[0] + n[1] * p0[1] + n[2] * p0[2])}`;
    const lo = [0, 1, 2].map((a) => Math.min(...q.positions.map((p) => p[a]))) as Vec3;
    const hi = [0, 1, 2].map((a) => Math.max(...q.positions.map((p) => p[a]))) as Vec3;
    const earlier = planes.get(key) ?? [];
    const below = earlier.filter((e) => overlaps({ lo, hi }, e));
    const rank = below.length ? Math.max(...below.map((e) => e.rank)) + 1 : 0;
    earlier.push({ lo, hi, rank });
    planes.set(key, earlier);
    if (rank === 0) return q;
    const off = rank * COPLANAR_EPSILON;
    return { ...q, positions: q.positions.map((p) => [p[0] + n[0] * off, p[1] + n[1] * off, p[2] + n[2] * off]) as Quad['positions'] };
  });
}

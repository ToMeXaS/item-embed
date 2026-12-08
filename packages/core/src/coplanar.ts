import type { Quad } from './geometry';
import type { Vec3 } from './types';

/**
 * Model pixels a later solid is grown per overlap level. Invisible (1/1600 block), but well above the
 * viewer's depth-buffer resolution (see the viewer's camera near/max-distance limits).
 */
export const COPLANAR_EPSILON = 0.01;

const round = (n: number) => Math.round(n * 1e4) / 1e4;
const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const unit = (v: Vec3): Vec3 => {
  const len = Math.hypot(v[0], v[1], v[2]);
  return len > 1e-9 ? [v[0] / len, v[1] / len, v[2] / len] : [0, 0, 0];
};

interface Face { key: string; lo: Vec3; hi: Vec3 }
interface Placed extends Face { group: number; rank: number }

function faceOf(q: Quad): Face | undefined {
  const n = unit(q.normal);
  if (n[0] === 0 && n[1] === 0 && n[2] === 0) return undefined;
  const key = `${round(n[0])},${round(n[1])},${round(n[2])}|${round(dot(n, q.positions[0]))}`;
  const lo = [0, 1, 2].map((a) => Math.min(...q.positions.map((p) => p[a]))) as Vec3;
  const hi = [0, 1, 2].map((a) => Math.max(...q.positions.map((p) => p[a]))) as Vec3;
  return { key, lo, hi };
}

/** Coplanar faces overlap when their intersection has area (two extents > 0), not merely a shared edge. */
function overlaps(a: Face, b: Face): boolean {
  const ext = [0, 1, 2].map((i) => Math.min(a.hi[i], b.hi[i]) - Math.max(a.lo[i], b.lo[i]));
  if (ext.some((e) => e < -1e-6)) return false;
  const [first, second] = ext.sort((x, y) => y - x);
  return first > 1e-3 && second > 1e-3;
}

/**
 * Grows a face as part of its solid growing by `d`: out along its normal and out within its plane, so the
 * grown faces of a box still meet at their edges (no cracks).
 */
function grow(q: Quad, d: number): Quad {
  const [tl, tr, , bl] = q.positions;
  const n = unit(q.normal);
  const e1 = unit(sub(tr, tl));
  const e2 = unit(sub(bl, tl));
  const c = [0, 1, 2].map((a) => q.positions.reduce((s, p) => s + p[a], 0) / 4) as Vec3;
  const positions = q.positions.map((p) => {
    const rel = sub(p, c);
    const s1 = Math.sign(round(dot(rel, e1)));
    const s2 = Math.sign(round(dot(rel, e2)));
    return [0, 1, 2].map((a) => p[a] + d * (n[a] + s1 * e1[a] + s2 * e2[a])) as Vec3;
  }) as Quad['positions'];
  return { ...q, positions };
}

/**
 * Minecraft draws a model's quads in order with a less-or-equal depth test, so where faces of two solids
 * (elements, player parts…) lie in the same plane and overlap, the later solid is shown. A GPU only reproduces
 * that with bit-identical depths, which differently shaped triangles don't give — the result is z-fighting that
 * flickers as the camera moves. This makes the Minecraft result explicit: each solid (a group of quads, e.g.
 * one element's box) is grown as a whole, one step above every earlier solid it overlaps coplanarly. Growing
 * the whole solid (not single faces) keeps boxes closed. Groups are processed in order; inputs aren't mutated.
 */
export function separateCoplanar(groups: Quad[][]): Quad[][] {
  const planes = new Map<string, Placed[]>();
  return groups.map((quads, group) => {
    const faces = quads.map(faceOf);
    let rank = 0;
    for (const f of faces) {
      if (!f) continue;
      for (const e of planes.get(f.key) ?? []) if (e.group !== group && overlaps(f, e)) rank = Math.max(rank, e.rank + 1);
    }
    for (const f of faces) {
      if (!f) continue;
      const list = planes.get(f.key) ?? [];
      list.push({ ...f, group, rank });
      planes.set(f.key, list);
    }
    return rank === 0 ? quads : quads.map((q) => grow(q, rank * COPLANAR_EPSILON));
  });
}

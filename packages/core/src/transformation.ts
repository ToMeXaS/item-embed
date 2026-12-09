import type { Vec3 } from './types';
import { compose, multiply, scaling, transformPoint, translation, type Mat4 } from './player/mat4';

/**
 * Item model `transformation` (Minecraft 26.x; com.mojang.math.Transformation): an affine transform in block units,
 * matrix = translation · left_rotation · scale · right_rotation. Rotations are quaternions `[x, y, z, w]` or
 * axis-angle objects `{ axis: [x, y, z], angle: radians }`. Any item model node may carry one; nested ones
 * compose parent first. Returns undefined when absent or not an object.
 */
export function transformationMatrix(raw: unknown): Mat4 | undefined {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return undefined;
  const t = raw as Record<string, unknown>;
  const vec = (v: unknown, fallback: Vec3): Vec3 =>
    Array.isArray(v) && v.length === 3 && v.every((n) => typeof n === 'number' && Number.isFinite(n)) ? (v as Vec3) : fallback;
  const [tx, ty, tz] = vec(t.translation, [0, 0, 0]);
  const [sx, sy, sz] = vec(t.scale, [1, 1, 1]);
  return compose(translation(tx, ty, tz), rotation(t.left_rotation), scaling(sx, sy, sz), rotation(t.right_rotation));
}

/** A rotation given as a quaternion [x, y, z, w] or { axis, angle (radians) }; identity when absent. */
function rotation(raw: unknown): Mat4 {
  let x = 0, y = 0, z = 0, w = 1;
  if (Array.isArray(raw) && raw.length === 4 && raw.every((n) => typeof n === 'number')) {
    [x, y, z, w] = raw as number[];
  } else if (typeof raw === 'object' && raw !== null && !Array.isArray(raw)) {
    const r = raw as { axis?: unknown; angle?: unknown };
    const axis = Array.isArray(r.axis) && r.axis.length === 3 ? (r.axis as number[]) : [0, 1, 0];
    const len = Math.hypot(axis[0], axis[1], axis[2]) || 1;
    const half = (typeof r.angle === 'number' ? r.angle : 0) / 2;
    [x, y, z] = axis.map((a) => (a / len) * Math.sin(half));
    w = Math.cos(half);
  }
  const n = Math.hypot(x, y, z, w) || 1;
  [x, y, z, w] = [x / n, y / n, z / n, w / n];
  // column-major, like the rest of mat4
  return [
    1 - 2 * (y * y + z * z), 2 * (x * y + z * w), 2 * (x * z - y * w), 0,
    2 * (x * y - z * w), 1 - 2 * (x * x + z * z), 2 * (y * z + x * w), 0,
    2 * (x * z + y * w), 2 * (y * z - x * w), 1 - 2 * (x * x + y * y), 0,
    0, 0, 0, 1,
  ];
}

/** Parent · child, either possibly absent. */
export function composeTransforms(parent: Mat4 | undefined, child: Mat4 | undefined): Mat4 | undefined {
  if (!parent) return child;
  if (!child) return parent;
  return multiply(parent, child);
}

/** 3×3 determinant of the linear part: negative when the transform mirrors. */
export function mirrors(m: Mat4): boolean {
  return m[0] * (m[5] * m[10] - m[9] * m[6]) - m[4] * (m[1] * m[10] - m[9] * m[2]) + m[8] * (m[1] * m[6] - m[5] * m[2]) < 0;
}

/** A direction through the linear part, normalized. */
export function transformDirection(m: Mat4, v: Vec3 | number[]): Vec3 {
  const o = transformPoint(m, [0, 0, 0]);
  const p = transformPoint(m, v);
  const d: Vec3 = [p[0] - o[0], p[1] - o[1], p[2] - o[2]];
  const len = Math.hypot(d[0], d[1], d[2]) || 1;
  return [d[0] / len, d[1] / len, d[2] / len];
}

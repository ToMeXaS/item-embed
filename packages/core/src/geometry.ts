import { FACE_NAMES, type ElementRotation, type FaceName, type ModelElement, type ResolvedModel, type Vec3 } from './types';

export type UV = [number, number];
export interface Quad {
  positions: [Vec3, Vec3, Vec3, Vec3];
  uvs: [UV, UV, UV, UV];
  normal: Vec3;
  texture: string;
  tint: number;
  shade: boolean;
}

export const WHITE = 0xffffff;

const NORMALS: Record<FaceName, Vec3> = {
  down: [0, -1, 0], up: [0, 1, 0], north: [0, 0, -1], south: [0, 0, 1], west: [-1, 0, 0], east: [1, 0, 0],
};

/** Corners TL, TR, BR, BL as seen from outside the face (Minecraft texture orientation). */
export function faceCorners(face: FaceName, from: Vec3, to: Vec3): [Vec3, Vec3, Vec3, Vec3] {
  const [x1, y1, z1] = from;
  const [x2, y2, z2] = to;
  switch (face) {
    case 'north': return [[x2, y2, z1], [x1, y2, z1], [x1, y1, z1], [x2, y1, z1]];
    case 'south': return [[x1, y2, z2], [x2, y2, z2], [x2, y1, z2], [x1, y1, z2]];
    case 'west': return [[x1, y2, z1], [x1, y2, z2], [x1, y1, z2], [x1, y1, z1]];
    case 'east': return [[x2, y2, z2], [x2, y2, z1], [x2, y1, z1], [x2, y1, z2]];
    case 'up': return [[x1, y2, z1], [x2, y2, z1], [x2, y2, z2], [x1, y2, z2]];
    case 'down': return [[x1, y1, z2], [x2, y1, z2], [x2, y1, z1], [x1, y1, z1]];
  }
}

/** Minecraft's automatic UVs (0–16 units) for a face without an explicit "uv". */
export function defaultUv(face: FaceName, from: Vec3, to: Vec3): [number, number, number, number] {
  const [x1, y1, z1] = from;
  const [x2, y2, z2] = to;
  switch (face) {
    case 'down': return [x1, 16 - z2, x2, 16 - z1];
    case 'up': return [x1, z1, x2, z2];
    case 'north': return [16 - x2, 16 - y2, 16 - x1, 16 - y1];
    case 'south': return [x1, 16 - y2, x2, 16 - y1];
    case 'west': return [z1, 16 - y2, z2, 16 - y1];
    case 'east': return [16 - z2, 16 - y2, 16 - z1, 16 - y1];
  }
}

export function makeQuad(
  face: FaceName, from: Vec3, to: Vec3, uvRect: [number, number, number, number],
  texture: string, tint: number, shade: boolean, rotation = 0,
): Quad {
  const [u1, v1, u2, v2] = uvRect;
  const base: UV[] = [[u1, v1], [u2, v1], [u2, v2], [u1, v2]];
  const steps = ((Math.round(rotation / 90) % 4) + 4) % 4;
  const uvs = [0, 1, 2, 3].map((i) => base[(i - steps + 4) % 4]) as Quad['uvs'];
  return { positions: faceCorners(face, from, to), uvs, normal: NORMALS[face], texture, tint, shade };
}

function rotate(p: Vec3, axis: 'x' | 'y' | 'z', rad: number): Vec3 {
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  const [x, y, z] = p;
  if (axis === 'x') return [x, y * c - z * s, y * s + z * c];
  if (axis === 'y') return [x * c + z * s, y, -x * s + z * c];
  return [x * c - y * s, x * s + y * c, z];
}

type Axis = 'x' | 'y' | 'z';
interface RotationStep { axis: Axis; rad: number }

const toRad = (deg: unknown) => (typeof deg === 'number' && Number.isFinite(deg) ? (deg * Math.PI) / 180 : 0);

/**
 * Normalizes both rotation formats into the order the steps are applied to a vector.
 * Multi-axis rotations compose as X·Y·Z (like display transforms), so Z is applied first, then Y, then X.
 */
function rotationSteps(r: ElementRotation): RotationStep[] {
  if (r.axis === 'x' || r.axis === 'y' || r.axis === 'z') return [{ axis: r.axis, rad: toRad(r.angle) }];
  return (['z', 'y', 'x'] as const).map((axis) => ({ axis, rad: toRad(r[axis]) })).filter((s) => s.rad !== 0);
}

function rotateSteps(v: Vec3, steps: RotationStep[]): Vec3 {
  return steps.reduce((acc, s) => rotate(acc, s.axis, s.rad), v);
}

function rotatePoint(p: Vec3, r: ElementRotation, steps: RotationStep[]): Vec3 {
  const local: Vec3 = [p[0] - r.origin[0], p[1] - r.origin[1], p[2] - r.origin[2]];
  const out = rotateSteps(local, steps);
  // Rescale is defined for a single rotation axis (Minecraft's 22.5°/45° stretch); multi-axis rotations skip it.
  if (r.rescale && steps.length === 1) {
    const k = 1 / Math.cos(Math.abs(steps[0].rad));
    const axisIndex = { x: 0, y: 1, z: 2 }[steps[0].axis];
    for (let i = 0; i < 3; i++) if (i !== axisIndex) out[i] *= k;
  }
  return [out[0] + r.origin[0], out[1] + r.origin[1], out[2] + r.origin[2]];
}

export function elementQuads(el: ModelElement, tints: number[]): Quad[] {
  const quads: Quad[] = [];
  for (const face of FACE_NAMES) {
    const f = el.faces[face];
    if (!f) continue;
    const uv = (f.uv ?? defaultUv(face, el.from, el.to)).map((n) => n / 16) as [number, number, number, number];
    const tint = f.tintindex !== undefined && f.tintindex >= 0 ? tints[f.tintindex] ?? WHITE : WHITE;
    const quad = makeQuad(face, el.from, el.to, uv, f.texture, tint, el.shade ?? true, f.rotation ?? 0);
    if (el.rotation) {
      const r = el.rotation;
      const steps = rotationSteps(r);
      quad.positions = quad.positions.map((p) => rotatePoint(p, r, steps)) as Quad['positions'];
      quad.normal = rotateSteps(quad.normal, steps);
    }
    quads.push(quad);
  }
  return quads;
}

export function modelQuads(model: ResolvedModel, tints: number[]): Quad[] {
  return model.elements.flatMap((el) => elementQuads(el, tints));
}

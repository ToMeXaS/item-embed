import type { Pack } from './pack';
import { readJson } from './pack';
import { assetPath, withNs } from './ids';
import type { ModelResolver } from './resolver';
import { elementQuads, type Quad } from './geometry';
import { transformQuads } from './item-solids';
import { compose, rotationX, rotationY, rotationZ, translation } from './player/mat4';
import type { FaceName, ModelElement, Vec3 } from './types';

/** A model a blockstate draws, turned by x, y and z in degrees (z: 26.4+, e.g. icicles pointing up). */
export interface BlockModelRef { model: string; x: number; y: number; z: number; uvlock: boolean }
type Node = Record<string, unknown>;
const isNode = (v: unknown): v is Node => typeof v === 'object' && v !== null && !Array.isArray(v);

const ref = (v: unknown): BlockModelRef | undefined => {
  const m = Array.isArray(v) ? v[0] : v;
  if (!isNode(m) || typeof m.model !== 'string') return undefined;
  const angle = (v: unknown) => Number(v ?? 0) || 0;
  return { model: withNs(m.model), x: angle(m.x), y: angle(m.y), z: angle(m.z), uvlock: m.uvlock === true };
};

/** `facing=north,half=lower` (or "") matches when every listed property has that value. */
function keyMatches(key: string, state: Record<string, string>): boolean {
  if (key === '') return true;
  return key.split(',').every((kv) => { const [k, v] = kv.split('='); return state[k] === v; });
}

/** A multipart `when`: { prop: 'a|b' }, { OR: [...] } or { AND: [...] }. */
function whenMatches(when: unknown, state: Record<string, string>): boolean {
  if (!isNode(when)) return true;
  if (Array.isArray(when.OR)) return when.OR.some((w) => whenMatches(w, state));
  if (Array.isArray(when.AND)) return when.AND.every((w) => whenMatches(w, state));
  return Object.entries(when).every(([k, v]) => String(v).split('|').includes(state[k] ?? ''));
}

/** Models a blockstate draws for `state` (variants: the matching entry, first of a list; multipart: every matching part). */
export function blockStateModels(pack: Pack, block: string, state: Record<string, string>): BlockModelRef[] | undefined {
  const def = readJson(pack, assetPath(block, 'blockstates', '.json'));
  if (!isNode(def)) return undefined;
  if (isNode(def.variants)) {
    const key = Object.keys(def.variants).find((k) => keyMatches(k, state));
    const r = key === undefined ? undefined : ref(def.variants[key]);
    return r ? [r] : [];
  }
  if (Array.isArray(def.multipart)) {
    return def.multipart.filter((p) => isNode(p) && whenMatches(p.when, state)).map((p) => ref((p as Node).apply)).filter((r): r is BlockModelRef => !!r);
  }
  return [];
}

const DEG = Math.PI / 180;
/**
 * Minecraft turns blockstate models about the block centre, each axis negatively (y: 90 turns north to east, z: 90
 * turns up to east), x first, then y, then z (Quadrant.fromXYZAngles: rotZ.compose(rotY.compose(rotX))).
 */
const blockRotation = (r: BlockModelRef) =>
  compose(translation(0.5, 0.5, 0.5), rotationZ(-r.z * DEG), rotationY(-r.y * DEG), rotationX(-r.x * DEG), translation(-0.5, -0.5, -0.5));

const FACES: FaceName[] = ['down', 'up', 'north', 'south', 'west', 'east'];
const DIR: Record<FaceName, Vec3> = { down: [0, -1, 0], up: [0, 1, 0], north: [0, 0, -1], south: [0, 0, 1], west: [-1, 0, 0], east: [1, 0, 0] };

/** uvlock: the element's box rotated into the world, faces renamed to their new directions, default UVs. */
function uvlockedElement(el: ModelElement, m: number[]): ModelElement {
  const p = (v: Vec3) => { const w = [0, 1, 2].map((r) => m[r] * v[0] / 16 + m[4 + r] * v[1] / 16 + m[8 + r] * v[2] / 16 + m[12 + r]); return w.map((c) => Math.round(c * 16 * 1000) / 1000) as Vec3; };
  const a = p(el.from), b = p(el.to);
  const faces: ModelElement['faces'] = {};
  for (const f of FACES) {
    const face = el.faces[f];
    if (!face) continue;
    const d = DIR[f];
    const w = [0, 1, 2].map((r) => m[r] * d[0] + m[4 + r] * d[1] + m[8 + r] * d[2]).map(Math.round);
    const to = FACES.find((g) => DIR[g].every((c, i) => c === w[i]))!;
    faces[to] = { ...face, uv: undefined, rotation: undefined };
  }
  return { ...el, from: [0, 1, 2].map((i) => Math.min(a[i], b[i])) as Vec3, to: [0, 1, 2].map((i) => Math.max(a[i], b[i])) as Vec3, faces };
}

/** The block's quads in item pixels (0–16 per block); `yOffset` in pixels (tall blocks' upper half: 16). */
export function blockSolids(pack: Pack, block: string, state: Record<string, string>, resolver: ModelResolver, yOffset = 0, tints: number[] = []): { solids: Quad[][]; missing: string[] } {
  const solids: Quad[][] = [];
  const missing: string[] = [];
  const lift = translation(0, yOffset / 16, 0);
  for (const r of blockStateModels(pack, block, state) ?? []) {
    const model = resolver.resolve(r.model);
    if (!model) { missing.push(r.model); continue; }
    const rot = blockRotation(r);
    for (const el of model.elements) {
      if (r.uvlock && !el.rotation && (r.x || r.y || r.z)) solids.push(transformQuads(elementQuads(uvlockedElement(el, rot), tints), lift));
      else solids.push(transformQuads(elementQuads(el, tints), compose(lift, rot)));
    }
  }
  return { solids, missing };
}

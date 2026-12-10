import type { Pack } from '../pack';
import { ModelResolver } from '../resolver';
import { blockStateModels } from '../blockstate';
import { isTranslucent, toMeshQuads } from '../mesh-quads';
import type { RGBAImage } from '../textures';
import type { FaceName, MeshQuad, Vec3 } from '../types';
import { packAtlas } from './atlas';
import { blockShape, OPPOSITE, type BlockShape } from './shapes';
import { AIR_BLOCKS, type Schematic } from './schem';

/** One draw group: 4 vertices per quad (TL, TR, BR, BL), positions in blocks from the origin block's centre. */
export interface SceneBuffers { quads: number; position: Float32Array; uv: Float32Array; color: Uint8Array }
export interface SceneMesh {
  size: Vec3;
  origin: Vec3;
  atlas: { png: Uint8Array; width: number; height: number };
  opaque: SceneBuffers;
  translucent: SceneBuffers;
  warnings: string[];
}

export const MAX_SCENE_QUADS = 1_000_000;
export class SceneTooComplexError extends Error {}

const STEP: Record<FaceName, Vec3> = { down: [0, -1, 0], up: [0, 1, 0], north: [0, 0, -1], south: [0, 0, 1], west: [-1, 0, 0], east: [1, 0, 0] };

/** The game's diffuse face shade for a normal: up 1, down 0.5, north/south 0.8, east/west 0.6. */
export function faceShade(n: Vec3, shade: boolean): number {
  if (!shade) return 1;
  return Math.min(1, n[0] * n[0] * 0.6 + n[1] * n[1] * ((3 + n[1]) / 4) + n[2] * n[2] * 0.8);
}

const rgbOf = (m: MeshQuad): [number, number, number] => {
  const k = faceShade(m.normal, m.shade);
  return [(m.tint >> 16) & 255, (m.tint >> 8) & 255, m.tint & 255].map((c) => Math.round(c * k)) as [number, number, number];
};

class Buffers {
  quads = 0;
  private position = new Float32Array(12 * 256);
  private uv = new Float32Array(8 * 256);
  private color = new Uint8Array(12 * 256);

  push(m: MeshQuad, rgb: [number, number, number], dx: number, dy: number, dz: number): void {
    if ((this.quads + 1) * 12 > this.position.length) {
      const grow = <T extends Float32Array | Uint8Array>(a: T): T => {
        const next = new (a.constructor as new (n: number) => T)(a.length * 2);
        next.set(a);
        return next;
      };
      this.position = grow(this.position);
      this.uv = grow(this.uv);
      this.color = grow(this.color);
    }
    const p = this.quads * 12;
    const t = this.quads * 8;
    for (let v = 0; v < 4; v++) {
      this.position[p + v * 3] = m.positions[v * 3] / 16 + dx;
      this.position[p + v * 3 + 1] = m.positions[v * 3 + 1] / 16 + dy;
      this.position[p + v * 3 + 2] = m.positions[v * 3 + 2] / 16 + dz;
      this.uv[t + v * 2] = m.uvs[v * 2];
      this.uv[t + v * 2 + 1] = m.uvs[v * 2 + 1];
      this.color.set(rgb, p + v * 3);
    }
    this.quads++;
  }

  done(): SceneBuffers {
    return { quads: this.quads, position: this.position.slice(0, this.quads * 12), uv: this.uv.slice(0, this.quads * 8), color: this.color.slice(0, this.quads * 12) };
  }
}

const MAX_UNKNOWN_WARNINGS = 20;

/** Blocks in the schematic (not air) that the pack has no blockstate for: one warning each, the first 20 only. */
export function unknownBlockWarnings(pack: Pack, schem: Schematic): string[] {
  const names = new Set<string>();
  for (const i of new Set(schem.blocks)) {
    const s = schem.palette[i];
    if (!AIR_BLOCKS.has(s.name) && !blockStateModels(pack, s.name, s.props)) names.add(s.name);
  }
  const sorted = [...names].sort();
  const lines = sorted.slice(0, MAX_UNKNOWN_WARNINGS).map((n) => `unknown block ${n}: not drawn`);
  if (sorted.length > MAX_UNKNOWN_WARNINGS) lines.push(`and ${sorted.length - MAX_UNKNOWN_WARNINGS} more unknown blocks`);
  return lines;
}

/**
 * The scene's visible quads. Each palette entry is shaped, mapped into the atlas and shaded once; cells then only
 * place them. A quad on its block's boundary is culled when the neighbour covers that side opaquely, or when the
 * neighbour is the same block (not leaves) and covers it at all, as the game's skipRendering does for glass.
 */
export function buildSceneMesh(pack: Pack, schem: Schematic, opts: { maxQuads?: number } = {}): SceneMesh {
  const maxQuads = opts.maxQuads ?? MAX_SCENE_QUADS;
  const [W, H, L] = schem.size;
  const [ox, oy, oz] = schem.origin;
  const resolver = new ModelResolver(pack);
  const images = new Map<string, RGBAImage>();
  const shapes: (BlockShape | undefined)[] = new Array(schem.palette.length);
  for (const i of new Set(schem.blocks)) {
    const state = schem.palette[i];
    if (!AIR_BLOCKS.has(state.name)) shapes[i] = blockShape(pack, state, resolver, images);
  }

  const textures = new Map<string, RGBAImage>();
  for (const s of shapes) for (const q of s?.quads ?? []) textures.set(q.texture, images.get(q.texture)!);
  const atlas = packAtlas(textures);
  const translucent = new Set([...textures].filter(([, img]) => isTranslucent(img)).map(([id]) => id));
  const baked = shapes.map((s) => s && toMeshQuads(s.quads, atlas, translucent).map((m) => ({ m, rgb: rgbOf(m) })));

  const opaque = new Buffers();
  const clear = new Buffers();
  const at = (x: number, y: number, z: number) => x + z * W + y * W * L;
  for (let y = 0; y < H; y++) {
    for (let z = 0; z < L; z++) {
      for (let x = 0; x < W; x++) {
        const index = schem.blocks[at(x, y, z)];
        const shape = shapes[index];
        if (!shape) continue;
        const quads = baked[index]!;
        for (let i = 0; i < quads.length; i++) {
          const side = shape.sides[i];
          if (side) {
            const [sx, sy, sz] = STEP[side];
            const nx = x + sx;
            const ny = y + sy;
            const nz = z + sz;
            if (nx >= 0 && ny >= 0 && nz >= 0 && nx < W && ny < H && nz < L) {
              const n = shapes[schem.blocks[at(nx, ny, nz)]];
              const cover = n?.covers[OPPOSITE[side]] ?? 'none';
              if (cover === 'opaque') continue;
              if (cover === 'any' && n!.block === shape.block && !shape.block.endsWith('_leaves')) continue;
            }
          }
          const { m, rgb } = quads[i];
          (m.translucent ? clear : opaque).push(m, rgb, x - ox - 0.5, y - oy - 0.5, z - oz - 0.5);
          if (opaque.quads + clear.quads > maxQuads) throw new SceneTooComplexError(`the scene has more than ${maxQuads} visible faces`);
        }
      }
    }
  }
  return {
    size: schem.size,
    origin: schem.origin,
    atlas: { png: atlas.png, width: atlas.width, height: atlas.height },
    opaque: opaque.done(),
    translucent: clear.done(),
    warnings: unknownBlockWarnings(pack, schem),
  };
}

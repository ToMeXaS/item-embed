import { describe, it, expect } from 'vitest';
import { fixturePack, makePng } from '../helpers';
import { hasVanilla, vanillaPack } from '../vanilla';
import { buildSceneMesh, faceShade, SceneTooComplexError, unknownBlockWarnings } from '../../src/scene/mesh';
import { parseBlockState, type Schematic } from '../../src/scene/schem';
import type { Vec3 } from '../../src/types';

const A = 'assets/minecraft/';
const FACES = ['down', 'up', 'north', 'south', 'west', 'east'];
const cubeModel = (tex: string, shade = true) => ({ textures: { all: tex }, elements: [{ from: [0, 0, 0], to: [16, 16, 16], shade, faces: Object.fromEntries(FACES.map((f) => [f, { texture: '#all' }])) }] });
const block = (name: string, tex: string, pixel: [number, number, number, number] | ((x: number) => [number, number, number, number]), shade = true) => ({
  [`${A}blockstates/${name}.json`]: { variants: { '': { model: `block/${name}` } } },
  [`${A}models/block/${name}.json`]: cubeModel(`block/${tex}`, shade),
  [`${A}textures/block/${tex}.png`]: makePng(2, 2, typeof pixel === 'function' ? pixel : () => pixel),
});
const pack = fixturePack({
  ...block('stone', 'stone', [200, 200, 200, 255]),
  ...block('glass', 'glass', (x) => (x === 0 ? [255, 255, 255, 255] : [0, 0, 0, 0])),
  ...block('oak_leaves', 'oak_leaves', (x) => (x === 0 ? [255, 255, 255, 255] : [0, 0, 0, 0])),
  ...block('tinted', 'tinted', [255, 255, 255, 128]),
  ...block('glow', 'glow', [255, 255, 255, 255], false),
});

/** A schematic from a palette and the cells' palette ids (index x + z*W + y*W*L). */
function schem(size: Vec3, palette: string[], blocks: number[], origin: Vec3 = [0, 0, 0]): Schematic {
  return { size, origin, palette: palette.map(parseBlockState), blocks: Uint32Array.from(blocks), blockEntities: [] };
}
const total = (m: ReturnType<typeof buildSceneMesh>) => m.opaque.quads + m.translucent.quads;

describe('buildSceneMesh', () => {
  it('draws a lone block as 6 quads around the origin block centre', () => {
    const m = buildSceneMesh(pack, schem([1, 1, 1], ['stone'], [0]));
    expect(total(m)).toBe(6);
    expect(Math.min(...m.opaque.position)).toBeCloseTo(-0.5);
    expect(Math.max(...m.opaque.position)).toBeCloseTo(0.5);
  });

  it('places cells relative to the origin', () => {
    const m = buildSceneMesh(pack, schem([2, 1, 1], ['air', 'stone'], [0, 1], [0, 0, 0]));
    expect(Math.min(...m.opaque.position.filter((_, i) => i % 3 === 0))).toBeCloseTo(0.5);
  });

  it('subtracts a non-zero origin on every axis', () => {
    const blocks = new Array(18).fill(0);
    blocks[16] = 1; // cell (1,1,2): x + z*3 + y*9
    const range = (m: ReturnType<typeof buildSceneMesh>, a: number) => {
      const v = [...m.opaque.position].filter((_, i) => i % 3 === a);
      return [Math.min(...v), Math.max(...v)];
    };
    const atOrigin = buildSceneMesh(pack, schem([3, 2, 3], ['air', 'stone'], blocks, [1, 1, 2]));
    for (const a of [0, 1, 2]) {
      const [lo, hi] = range(atOrigin, a);
      expect(lo).toBeCloseTo(-0.5);
      expect(hi).toBeCloseTo(0.5);
    }
    blocks[0] = 1; // cell (0,0,0) is one block back on x and y, two on z
    const both = buildSceneMesh(pack, schem([3, 2, 3], ['air', 'stone'], blocks, [1, 1, 2]));
    expect(range(both, 0)[0]).toBeCloseTo(-1.5);
    expect(range(both, 1)[0]).toBeCloseTo(-1.5);
    expect(range(both, 2)[0]).toBeCloseTo(-2.5);
    // the far block still spans [-0.5, 0.5]; the near one's extent is [-1.5,-0.5] x [-1.5,-0.5] x [-2.5,-1.5]
    expect(range(both, 0)[1]).toBeCloseTo(0.5);
  });

  it('culls faces between opaque neighbours: 2 stones → 10 quads, a 3×3×3 cube → 54', () => {
    expect(total(buildSceneMesh(pack, schem([2, 1, 1], ['stone'], [0, 0])))).toBe(10);
    expect(total(buildSceneMesh(pack, schem([3, 3, 3], ['stone'], new Array(27).fill(0))))).toBe(54);
  });

  it('glass hides glass, stone keeps its face toward glass, leaves never hide leaves', () => {
    expect(total(buildSceneMesh(pack, schem([2, 1, 1], ['glass'], [0, 0])))).toBe(10);
    expect(total(buildSceneMesh(pack, schem([2, 1, 1], ['stone', 'glass'], [0, 1])))).toBe(11);
    expect(total(buildSceneMesh(pack, schem([2, 1, 1], ['oak_leaves'], [0, 0])))).toBe(12);
  });

  it('skips air and names unknown blocks once', () => {
    const s = schem([3, 1, 1], ['air', 'ghost', 'stone'], [0, 1, 1]);
    const m = buildSceneMesh(pack, schem([3, 1, 1], ['air', 'ghost', 'stone'], [0, 1, 2]));
    expect(total(m)).toBe(6);
    expect(m.warnings).toEqual(['unknown block minecraft:ghost: not drawn']);
    expect(unknownBlockWarnings(pack, s)).toEqual(['unknown block minecraft:ghost: not drawn']);
  });

  it('lists at most 20 unknown blocks, then counts the rest', () => {
    const names = Array.from({ length: 25 }, (_, i) => `ghost${String(i).padStart(2, '0')}`);
    const w = unknownBlockWarnings(pack, schem([25, 1, 1], names, names.map((_, i) => i)));
    expect(w).toHaveLength(21);
    expect(w[0]).toBe('unknown block minecraft:ghost00: not drawn');
    expect(w[19]).toBe('unknown block minecraft:ghost19: not drawn');
    expect(w[20]).toBe('and 5 more unknown blocks');
  });

  it('bakes the game\'s face shade into vertex colours; shade:false stays full bright', () => {
    const m = buildSceneMesh(pack, schem([1, 1, 1], ['stone'], [0]));
    const shades = new Set<number>();
    for (let q = 0; q < m.opaque.quads; q++) shades.add(m.opaque.color[q * 12]);
    // vertex colour = tint (white) × shade; the texture's own colour stays in the atlas
    expect([...shades].sort((a, b) => a - b)).toEqual([128, 153, 204, 255]); // 255 × 0.5, 0.6, 0.8, 1
    const flat = buildSceneMesh(pack, schem([1, 1, 1], ['glow'], [0]));
    expect(new Set(flat.opaque.color)).toEqual(new Set([255]));
    expect(faceShade([0, -1, 0], true)).toBeCloseTo(0.5);
  });

  it('puts translucent textures in their own group', () => {
    const m = buildSceneMesh(pack, schem([1, 1, 1], ['tinted'], [0]));
    expect(m.translucent.quads).toBe(6);
    expect(m.opaque.quads).toBe(0);
  });

  it('refuses scenes with too many visible faces', () => {
    expect(() => buildSceneMesh(pack, schem([2, 1, 1], ['stone'], [0, 0]), { maxQuads: 5 })).toThrow(SceneTooComplexError);
  });
});

describe.skipIf(!hasVanilla)('buildSceneMesh with vanilla blocks', () => {
  it('draws stone, oak stairs and glass with no warnings', () => {
    const m = buildSceneMesh(vanillaPack(), schem([3, 1, 1], ['minecraft:stone', 'minecraft:oak_stairs[facing=east,half=bottom,shape=straight,waterlogged=false]', 'minecraft:glass'], [0, 1, 2]));
    expect(m.warnings).toEqual([]);
    expect(total(m)).toBeGreaterThan(12);
  });
});

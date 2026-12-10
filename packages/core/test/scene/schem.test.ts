import { describe, it, expect } from 'vitest';
import { parseBlockState, parseSchematic, SchemError, solidBlockCount } from '../../src/scene/schem';
import { bytes, compound, int, short, str, schemV2, schemV3, writeNbt } from './nbt-writer';

describe('parseBlockState', () => {
  it('splits the id and properties and adds the namespace', () => {
    expect(parseBlockState('minecraft:oak_stairs[facing=east,half=bottom]')).toEqual({ name: 'minecraft:oak_stairs', props: { facing: 'east', half: 'bottom' } });
    expect(parseBlockState('stone')).toEqual({ name: 'minecraft:stone', props: {} });
  });
});

describe('parseSchematic', () => {
  // 2×2×1: x along the row, y up. Cells: (0,0,0)=stone (1,0,0)=air (0,1,0)=dirt (1,1,0)=stone
  const spec = {
    size: [2, 2, 1] as [number, number, number],
    palette: ['minecraft:air', 'minecraft:stone', 'minecraft:dirt'],
    data: [1, 0, 2, 1],
    offset: [-1, 0, 0] as [number, number, number],
    blockEntities: [{ pos: [0, 0, 0] as [number, number, number], id: 'minecraft:chest', data: { Lock: str('') } }],
  };

  for (const [version, build] of [['v3', schemV3], ['v2', schemV2]] as const) {
    it(`reads a Sponge ${version} file: size, palette, blocks, origin and block entities`, () => {
      const s = parseSchematic(build(spec));
      expect(s.size).toEqual([2, 2, 1]);
      expect(s.palette.map((p) => p.name)).toEqual(['minecraft:air', 'minecraft:stone', 'minecraft:dirt']);
      expect(Array.from(s.blocks)).toEqual([1, 0, 2, 1]);
      expect(s.origin).toEqual([1, 0, 0]);
      expect(s.blockEntities).toEqual([{ pos: [0, 0, 0], id: 'minecraft:chest', nbt: { Lock: '' } }]);
      expect(solidBlockCount(s)).toBe(3);
    });
  }

  it('reads palette ids past 127 (two-byte varints)', () => {
    const palette = Array.from({ length: 200 }, (_, i) => (i === 0 ? 'minecraft:air' : `minecraft:b${i}`));
    const s = parseSchematic(schemV3({ size: [2, 1, 1], palette, data: [150, 199] }));
    expect(Array.from(s.blocks)).toEqual([150, 199]);
  });

  it('clamps the origin into the schematic and defaults it to the bottom centre', () => {
    expect(parseSchematic(schemV3({ ...spec, offset: [-9, 5, 3] })).origin).toEqual([1, 0, 0]);
    const noOffset = writeNbt({ Version: int(2), Width: short(4), Height: short(1), Length: short(4), Palette: compound({ 'minecraft:air': int(0) }), BlockData: bytes(new Array(16).fill(0)) }, { name: 'Schematic' });
    expect(parseSchematic(noOffset).origin).toEqual([2, 0, 2]);
  });

  // The default origin for [4,3,4] is [2,0,2], so these expectations differ from it: they fail if the offset is ignored.
  for (const [version, build] of [['v3', schemV3], ['v2', schemV2]] as const) {
    it(`takes the origin from the ${version} offset, not the default`, () => {
      const s = parseSchematic(build({ size: [4, 3, 4], palette: ['minecraft:air'], data: new Array(48).fill(0), offset: [-1, 0, -3] }));
      expect(s.origin).toEqual([1, 0, 3]);
    });

    it(`clamps a ${version} offset that points outside the schematic, not to the default`, () => {
      const s = parseSchematic(build({ size: [4, 3, 4], palette: ['minecraft:air'], data: new Array(48).fill(0), offset: [-9, 0, 0] }));
      expect(s.origin).toEqual([3, 0, 0]);
    });
  }
  // v2 also writes Offset [100,64,100]; the [1,0,3] result above can only come from WEOffset, not that tag.

  it('refuses bad files with BAD_SCENE and big ones with SCENE_TOO_LARGE', () => {
    const code = (f: () => unknown) => { try { f(); } catch (e) { return (e as SchemError).code; } return 'none'; };
    expect(code(() => parseSchematic(Uint8Array.from([1, 2, 3])))).toBe('BAD_SCENE');
    expect(code(() => parseSchematic(schemV3({ ...spec, data: [1, 0, 2] })))).toBe('BAD_SCENE'); // data too short
    expect(code(() => parseSchematic(schemV3({ ...spec, data: [1, 0, 2, 7] })))).toBe('BAD_SCENE'); // past the palette
    expect(code(() => parseSchematic(schemV3({ ...spec, size: [300, 1, 1], data: new Array(300).fill(0) })))).toBe('SCENE_TOO_LARGE');
    const legacy = writeNbt({ Width: short(1), Height: short(1), Length: short(1), Materials: str('Alpha'), Blocks: bytes([1]), Data: bytes([0]) }, { name: 'Schematic' });
    expect(() => parseSchematic(legacy)).toThrow(/legacy MCEdit/);
  });
});

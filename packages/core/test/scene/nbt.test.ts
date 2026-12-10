import { describe, it, expect } from 'vitest';
import { readNbt, NbtError, NBT_MAX_DEPTH } from '../../src/scene/nbt';
import { byte, bytes, compound, double, float, int, ints, list, long, longs, short, str, writeNbt, type Tag } from './nbt-writer';

describe('readNbt', () => {
  it('reads every tag type', () => {
    const file = writeNbt({
      b: byte(-5), s: short(-300), i: int(70000), l: long(-(2n ** 40n)), f: float(1.5), d: double(-2.25),
      ba: bytes([1, 200]), st: str('stone ✓'), li: list(3, [int(1), int(2)]), c: compound({ x: int(9) }),
      ia: ints([1, -1]), la: longs([5n]), empty: list(0, []),
    }, { name: 'Schematic' });
    const { name, value } = readNbt(file);
    expect(name).toBe('Schematic');
    expect(value.b).toBe(-5);
    expect(value.s).toBe(-300);
    expect(value.i).toBe(70000);
    expect(value.l).toBe(-(2n ** 40n));
    expect(value.f).toBe(1.5);
    expect(value.d).toBe(-2.25);
    expect(Array.from(value.ba as Uint8Array)).toEqual([1, 200]);
    expect(value.st).toBe('stone ✓');
    expect(value.li).toEqual([1, 2]);
    expect(value.c).toEqual({ x: 9 });
    expect(Array.from(value.ia as Int32Array)).toEqual([1, -1]);
    expect(Array.from(value.la as BigInt64Array)).toEqual([5n]);
    expect(value.empty).toEqual([]);
  });

  it('reads uncompressed files too', () => {
    expect(readNbt(writeNbt({ a: int(1) }, { gzip: false })).value).toEqual({ a: 1 });
  });

  it('refuses truncated data, a non-compound root, and nesting past the depth limit', () => {
    const raw = writeNbt({ a: int(1), s: str('hello') }, { gzip: false });
    expect(() => readNbt(raw.subarray(0, raw.length - 4))).toThrow(NbtError);
    expect(() => readNbt(Uint8Array.from([8, 0, 0, 0, 0]))).toThrow(/not a compound/);
    let deep: Tag = int(1);
    for (let i = 0; i < NBT_MAX_DEPTH + 2; i++) deep = compound({ d: deep });
    expect(() => readNbt(writeNbt({ d: deep }, { gzip: false }))).toThrow(/deeper/);
  });

  it('refuses gzip data that inflates past the size cap', () => {
    // 10 KB of zeros compresses to a few dozen bytes
    const file = writeNbt({ a: bytes(new Uint8Array(10_000)) });
    expect(file.length).toBeLessThan(1024);
    expect(() => readNbt(file, { maxInflated: 1024 })).toThrow(/inflates past/);
    expect(readNbt(file).value.a).toHaveLength(10_000);
  });

  it('refuses a 32 MiB zero array that gzip shrinks to a few KB', () => {
    const file = writeNbt({ a: bytes(new Uint8Array(32 * 1024 * 1024)) });
    expect(file.length).toBeLessThan(64 * 1024);
    expect(() => readNbt(file, { maxInflated: 1024 * 1024 })).toThrow(/inflates past/);
  }, 60_000);

  it('rejects a maxInflated that is not a non-negative finite number', () => {
    const file = writeNbt({ a: int(1) });
    for (const maxInflated of [NaN, -1, Infinity]) {
      expect(() => readNbt(file, { maxInflated })).toThrow(RangeError);
    }
    expect(() => readNbt(file, { maxInflated: 0 })).toThrow(/inflates past/);
  });

  it('refuses garbage that starts with the gzip magic', () => {
    const raw = Uint8Array.from([0x1f, 0x8b, 1, 2, 3, 4, 5, 6, 7, 8]);
    expect(() => readNbt(raw)).toThrow(NbtError);
    expect(() => readNbt(raw)).toThrow(/bad gzip/);
  });

  it('caps the number of values a file may create', () => {
    // 5_000 empty compounds: 1 byte each, so they pass the "bytes left" list guard
    const file = writeNbt({ l: list(10, Array.from({ length: 5_000 }, () => compound({}))) });
    expect(() => readNbt(file, { maxValues: 1000 })).toThrow(/more than 1000 values/);
    expect((readNbt(file).value.l as unknown[]).length).toBe(5_000);
  });

  it('counts an array as one value however long it is', () => {
    const file = writeNbt({ a: bytes(new Uint8Array(1024 * 1024)) });
    expect(readNbt(file, { maxValues: 10 }).value.a).toHaveLength(1024 * 1024);
  });

  it('rejects a maxValues that is not a non-negative finite number', () => {
    const file = writeNbt({ a: int(1) });
    for (const maxValues of [NaN, -1, Infinity]) {
      expect(() => readNbt(file, { maxValues })).toThrow(RangeError);
    }
  });

  it('refuses array lengths past the end without allocating them', () => {
    // a byte array claiming 2^31-1 bytes
    const raw = Uint8Array.from([10, 0, 0, 7, 0, 1, 97, 0x7f, 0xff, 0xff, 0xff]);
    expect(() => readNbt(raw)).toThrow(/truncated/);
  });
});

import { Gunzip } from 'fflate';

/** A decoded NBT value. Byte, short, int, float and double are numbers; long is a bigint. */
export type NbtValue = number | bigint | string | Uint8Array | Int32Array | BigInt64Array | NbtValue[] | NbtCompound;
export interface NbtCompound { [key: string]: NbtValue }

export class NbtError extends Error {}

/** Deeper nesting than this is refused (the game's own NBT depth limit). */
export const NBT_MAX_DEPTH = 512;

/** Largest decompressed size accepted from gzip input (guards against gzip bombs). */
export const NBT_MAX_INFLATED = 128 * 1024 * 1024;

const decoder = new TextDecoder();

/**
 * Decompresses gzip data as a stream, refusing as soon as the output passes `max` bytes.
 * Streaming avoids trusting the gzip ISIZE trailer, which can claim a huge size.
 */
function gunzipCapped(bytes: Uint8Array, max: number): Uint8Array {
  const chunks: Uint8Array[] = [];
  let total = 0;
  const gz = new Gunzip((chunk) => {
    total += chunk.length;
    if (total > max) throw new NbtError(`NBT data inflates past ${max} bytes`);
    chunks.push(chunk);
  });
  // The input is pushed in slices, not in one call: fflate inflates everything it has been given before it
  // calls ondata, so one big push would allocate a bomb's whole output before the cap check runs. With slices,
  // the output between two checks is bounded by one slice's worth of deflate data.
  const SLICE = 64 * 1024;
  try {
    // Callers pass at least the 2-byte gzip magic, so the loop runs and the last slice is pushed as final.
    for (let i = 0; i < bytes.length; i += SLICE) {
      const end = Math.min(i + SLICE, bytes.length);
      gz.push(bytes.subarray(i, end), end === bytes.length);
    }
  } catch (e) {
    if (e instanceof NbtError) throw e;
    throw new NbtError(`bad gzip data: ${(e as Error).message}`);
  }
  if (chunks.length === 1) return chunks[0];
  const out = new Uint8Array(total);
  let at = 0;
  for (const c of chunks) { out.set(c, at); at += c.length; }
  return out;
}

/**
 * Most values (tags, list elements, compound entries) one file may create. Arrays count as one value, so real
 * schematics sit far below it; it stops a tiny gzip of millions of 1-byte values from exhausting the heap.
 */
export const NBT_MAX_VALUES = 4_000_000;

class Reader {
  private pos = 0;
  private values = 0;
  private readonly view: DataView;

  constructor(private readonly bytes: Uint8Array, private readonly maxValues: number) {
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }

  /** Claims the next `n` bytes and returns where they start. */
  private take(n: number): number {
    if (n < 0 || this.pos + n > this.bytes.length) throw new NbtError('truncated NBT');
    const at = this.pos;
    this.pos += n;
    return at;
  }

  u8() { return this.view.getUint8(this.take(1)); }
  private length(): number {
    const n = this.view.getInt32(this.take(4));
    if (n < 0) throw new NbtError(`negative length ${n}`);
    return n;
  }
  string(): string {
    const n = this.view.getUint16(this.take(2));
    const at = this.take(n);
    return decoder.decode(this.bytes.subarray(at, at + n));
  }

  payload(type: number, depth: number): NbtValue {
    if (depth > NBT_MAX_DEPTH) throw new NbtError(`NBT nested deeper than ${NBT_MAX_DEPTH}`);
    // Every list element and compound entry is read through here, so this counts each value once.
    if (++this.values > this.maxValues) throw new NbtError(`NBT has more than ${this.maxValues} values`);
    switch (type) {
      case 1: return this.view.getInt8(this.take(1));
      case 2: return this.view.getInt16(this.take(2));
      case 3: return this.view.getInt32(this.take(4));
      case 4: return this.view.getBigInt64(this.take(8));
      case 5: return this.view.getFloat32(this.take(4));
      case 6: return this.view.getFloat64(this.take(8));
      case 7: {
        const n = this.length();
        const at = this.take(n);
        return this.bytes.slice(at, at + n);
      }
      case 8: return this.string();
      case 9: {
        const of = this.u8();
        const n = this.length();
        if (of === 0 && n > 0) throw new NbtError('list of end tags');
        if (n > this.bytes.length - this.pos) throw new NbtError('truncated NBT');
        const out: NbtValue[] = [];
        for (let i = 0; i < n; i++) out.push(this.payload(of, depth + 1));
        return out;
      }
      case 10: return this.compound(depth + 1);
      case 11: {
        const n = this.length();
        const at = this.take(n * 4);
        const out = new Int32Array(n);
        for (let i = 0; i < n; i++) out[i] = this.view.getInt32(at + i * 4);
        return out;
      }
      case 12: {
        const n = this.length();
        const at = this.take(n * 8);
        const out = new BigInt64Array(n);
        for (let i = 0; i < n; i++) out[i] = this.view.getBigInt64(at + i * 8);
        return out;
      }
      default: throw new NbtError(`unknown NBT tag type ${type}`);
    }
  }

  compound(depth: number): NbtCompound {
    if (depth > NBT_MAX_DEPTH) throw new NbtError(`NBT nested deeper than ${NBT_MAX_DEPTH}`);
    const out: NbtCompound = {};
    for (;;) {
      const type = this.u8();
      if (type === 0) return out;
      const name = this.string();
      out[name] = this.payload(type, depth);
    }
  }
}

/**
 * Reads a binary NBT file (gzip-compressed or raw): the root compound's name and content.
 * Gzip input that inflates past `opts.maxInflated` bytes is refused.
 */
export function readNbt(
  bytes: Uint8Array,
  opts: { maxInflated?: number; maxValues?: number } = {},
): { name: string; value: NbtCompound } {
  const max = opts.maxInflated ?? NBT_MAX_INFLATED;
  if (!Number.isFinite(max) || max < 0) throw new RangeError('maxInflated must be a non-negative finite number');
  const maxValues = opts.maxValues ?? NBT_MAX_VALUES;
  if (!Number.isFinite(maxValues) || maxValues < 0) throw new RangeError('maxValues must be a non-negative finite number');
  let data = bytes;
  if (bytes[0] === 0x1f && bytes[1] === 0x8b) {
    data = gunzipCapped(bytes, max);
  }
  const r = new Reader(data, maxValues);
  const type = r.u8();
  if (type !== 10) throw new NbtError(`the root tag is type ${type}, not a compound`);
  const name = r.string();
  return { name, value: r.compound(0) };
}

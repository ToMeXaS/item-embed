import { gzipSync } from 'fflate';

/** An NBT tag to write (tests only): the type id and its value. */
export type Tag =
  | { type: 1 | 2 | 3 | 5 | 6; value: number }
  | { type: 4; value: bigint }
  | { type: 7; value: Uint8Array }
  | { type: 8; value: string }
  | { type: 9; of: number; value: Tag[] }
  | { type: 10; value: Record<string, Tag> }
  | { type: 11; value: number[] }
  | { type: 12; value: bigint[] };

export const byte = (value: number): Tag => ({ type: 1, value });
export const short = (value: number): Tag => ({ type: 2, value });
export const int = (value: number): Tag => ({ type: 3, value });
export const long = (value: bigint): Tag => ({ type: 4, value });
export const float = (value: number): Tag => ({ type: 5, value });
export const double = (value: number): Tag => ({ type: 6, value });
export const bytes = (value: Uint8Array | number[]): Tag => ({ type: 7, value: Uint8Array.from(value) });
export const str = (value: string): Tag => ({ type: 8, value });
export const list = (of: number, value: Tag[]): Tag => ({ type: 9, of, value });
export const compound = (value: Record<string, Tag>): Tag => ({ type: 10, value });
export const ints = (value: number[]): Tag => ({ type: 11, value });
export const longs = (value: bigint[]): Tag => ({ type: 12, value });

class Out {
  private buf = new Uint8Array(256);
  private view = new DataView(this.buf.buffer);
  len = 0;
  private room(n: number): number {
    if (this.len + n > this.buf.length) {
      const next = new Uint8Array(Math.max(this.buf.length * 2, this.len + n));
      next.set(this.buf);
      this.buf = next;
      this.view = new DataView(next.buffer);
    }
    const at = this.len;
    this.len += n;
    return at;
  }
  // Claim the room first: room() may replace buf and view, so they must be read after it.
  u8(v: number) { const at = this.room(1); this.view.setUint8(at, v & 0xff); }
  i16(v: number) { const at = this.room(2); this.view.setInt16(at, v); }
  u16(v: number) { const at = this.room(2); this.view.setUint16(at, v); }
  i32(v: number) { const at = this.room(4); this.view.setInt32(at, v); }
  i64(v: bigint) { const at = this.room(8); this.view.setBigInt64(at, v); }
  f32(v: number) { const at = this.room(4); this.view.setFloat32(at, v); }
  f64(v: number) { const at = this.room(8); this.view.setFloat64(at, v); }
  raw(b: Uint8Array) { const at = this.room(b.length); this.buf.set(b, at); }
  string(s: string) { const b = new TextEncoder().encode(s); this.u16(b.length); this.raw(b); }
  result(): Uint8Array { return this.buf.slice(0, this.len); }
}

function payload(out: Out, tag: Tag): void {
  switch (tag.type) {
    case 1: return out.u8(tag.value);
    case 2: return out.i16(tag.value);
    case 3: return out.i32(tag.value);
    case 4: return out.i64(tag.value);
    case 5: return out.f32(tag.value);
    case 6: return out.f64(tag.value);
    case 7: out.i32(tag.value.length); return out.raw(tag.value);
    case 8: return out.string(tag.value);
    case 9: out.u8(tag.of); out.i32(tag.value.length); for (const t of tag.value) payload(out, t); return;
    case 10:
      for (const [name, t] of Object.entries(tag.value)) { out.u8(t.type); out.string(name); payload(out, t); }
      return out.u8(0);
    case 11: out.i32(tag.value.length); for (const v of tag.value) out.i32(v); return;
    case 12: out.i32(tag.value.length); for (const v of tag.value) out.i64(v); return;
  }
}

/** A binary NBT file whose root compound holds `root`; gzip-compressed unless `gzip: false`. */
export function writeNbt(root: Record<string, Tag>, opts: { name?: string; gzip?: boolean } = {}): Uint8Array {
  const out = new Out();
  out.u8(10);
  out.string(opts.name ?? '');
  payload(out, compound(root));
  const data = out.result();
  return opts.gzip === false ? data : gzipSync(data);
}

/** Minecraft varints (7 bits per byte, low bits first), as Sponge schematics store block data. */
export function varints(values: number[]): Uint8Array {
  const out: number[] = [];
  for (let v of values) {
    while (v >= 0x80) { out.push((v & 0x7f) | 0x80); v >>>= 7; }
    out.push(v);
  }
  return Uint8Array.from(out);
}

export interface SchemSpec {
  size: [number, number, number];
  /** Block-state strings; the index is the palette id. */
  palette: string[];
  /** Palette id per cell, index x + z*W + y*W*L. */
  data: number[];
  /** WorldEdit's offset: the minimum corner minus the copy origin (so the origin is at -offset). */
  offset?: [number, number, number];
  blockEntities?: { pos: [number, number, number]; id: string; data?: Record<string, Tag> }[];
}

const paletteTag = (palette: string[]) => compound(Object.fromEntries(palette.map((name, i) => [name, int(i)])));

/** A Sponge v3 schematic laid out the way WorldEdit 7.3 and FAWE write it. */
export function schemV3(s: SchemSpec): Uint8Array {
  const [w, h, l] = s.size;
  return writeNbt({
    Schematic: compound({
      Version: int(3), DataVersion: int(4671),
      Width: short(w), Height: short(h), Length: short(l),
      Offset: ints(s.offset ?? [0, 0, 0]),
      Metadata: compound({ WorldEdit: compound({ Version: str('7.3.0') }) }),
      Blocks: compound({
        Palette: paletteTag(s.palette),
        Data: bytes(varints(s.data)),
        BlockEntities: list(10, (s.blockEntities ?? []).map((e) => compound({ Pos: ints(e.pos), Id: str(e.id), Data: compound(e.data ?? {}) }))),
      }),
    }),
  });
}

/** A Sponge v2 schematic laid out the way WorldEdit 7.2 writes it (root named "Schematic"). */
export function schemV2(s: SchemSpec): Uint8Array {
  const [w, h, l] = s.size;
  const [ox, oy, oz] = s.offset ?? [0, 0, 0];
  return writeNbt({
    Version: int(2), DataVersion: int(3465),
    Width: short(w), Height: short(h), Length: short(l),
    Offset: ints([100, 64, 100]), // the world position of the minimum corner: not used
    Metadata: compound({ WEOffsetX: int(ox), WEOffsetY: int(oy), WEOffsetZ: int(oz) }),
    PaletteMax: int(s.palette.length),
    Palette: paletteTag(s.palette),
    BlockData: bytes(varints(s.data)),
    BlockEntities: list(10, (s.blockEntities ?? []).map((e) => compound({ Pos: ints(e.pos), Id: str(e.id), ...(e.data ?? {}) }))),
  }, { name: 'Schematic' });
}

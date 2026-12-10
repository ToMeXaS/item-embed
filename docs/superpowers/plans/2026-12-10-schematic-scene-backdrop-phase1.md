# Schematic scene backdrop, phase 1 — implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or
> superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** a server owner runs `/itemembed scene upload <name>` on a WorldEdit/FAWE `.schem`, then picks it in the
playground's **Scene** dropdown. The build is drawn around the previewed item: block models, culled faces, the
game's face shading.

**Architecture:**
- **Plugin:** sends the raw `.schem` to `PUT /api/packs/:id/scenes/:name`.
- **Server:** stores it under `DATA_DIR/scenes/<pack>/`.
- **Core:** parses it (binary NBT → Sponge v2/v3) and builds a culled scene mesh from the pack's blockstates.
- **Server:** serves the mesh, compressed and ETag-cached, at `GET /api/scenes/:name/mesh`.
- **Playground:** sends the chosen scene to the embed iframe (`mcr:scene`). The embed draws it in its own render
  pass behind the item.

**Tech stack:**
- TypeScript, vitest, fflate (gzip), Fastify 5 with `@fastify/compress`, three.js 0.170, Playwright;
- Kotlin with JUnit 5 for the Paper plugin.

**Spec:** `docs/superpowers/specs/2026-12-10-schematic-scene-backdrop-design.md`. This plan covers phase 1.
Phases 2 (fluids and tinting) and 3 (block entities) each get their own plan once this one has landed.

## Global constraints

- **Scene names:** `^[a-z0-9][a-z0-9_-]{0,63}$`, in the plugin and on the server.
- **Limits:** `MAX_SCENE_BYTES` = 20 MiB, `MAX_SCENE_SIDE` = 256 blocks, `MAX_SCENE_QUADS` = 1 000 000 visible quads.
- **Error codes:** `BAD_SCENE` (400), `SCENE_TOO_LARGE` (413), `UNKNOWN_SCENE` (404), `SCENE_TOO_COMPLEX` (422).
  The embed posts `SCENE` for client-side scene failures.
- **Air:** `minecraft:air`, `cave_air`, `void_air` and `structure_void` are never drawn and not counted as blocks.
- **Block data:** cell index `x + z*W + y*W*L`; varint, 7 bits per byte, low bits first.
- **Origin:** `-Offset` (v3) or `-Metadata.WEOffset{X,Y,Z}` (v2), clamped into the schematic's bounds. Without
  either, use `[floor(W/2), 0, floor(L/2)]`.
- **Scale:** one block = one world unit. The origin block's centre is the item's centre, at world (0, 0, 0).
- **Commits:** never add `Co-Authored-By: Claude …` or any other Claude or Anthropic attribution (CLAUDE.md).
- **Windows / Git Bash:** edit files with the file tools, never `sed` or `node -e`.
- **Tests:** TDD. Write the failing test first and watch it fail.
  - Focused run: `cd packages/<pkg> && pnpm exec vitest run test/<file>`. `pnpm --filter … exec vitest` does not
    work in this repo.

---

## File map

| File | Responsibility |
|---|---|
| `packages/core/src/scene/nbt.ts` | Binary NBT reader (gzip or raw) |
| `packages/core/src/scene/schem.ts` | Sponge v2/v3 → `Schematic`; block-state strings; block count |
| `packages/core/src/scene/atlas.ts` | Shelf-packed texture atlas for scenes |
| `packages/core/src/scene/shapes.ts` | Per palette entry: placed quads, the side each quad lies on, how well each side is covered |
| `packages/core/src/scene/mesh.ts` | Culled, shaded scene mesh as typed arrays; unknown-block warnings |
| `packages/core/src/scene/index.ts` | Re-exports for `@mcr/core` |
| `packages/core/src/wire.ts` | `SceneMeshJson`, `SceneInfoJson`, new `ApiError` codes |
| `packages/core/test/scene/nbt-writer.ts` | Test-only NBT writer and Sponge `.schem` builders (also used by server tests and e2e) |
| `packages/server/src/scene-store.ts` | `DATA_DIR/scenes/<pack>/<name>.{schem,json}` |
| `packages/server/src/uploads.ts` | + `PUT /api/packs/:id/scenes/:name` |
| `packages/server/src/app.ts` | + `GET /api/scenes`, `GET /api/scenes/:name/mesh` |
| `packages/server/src/wire.ts` | + `toSceneWire` |
| `packages/server/src/main.ts` | Wires `SceneStore` in |
| `packages/viewer/src/scene/texture.ts` | `loadAtlasTexture` (moved out of `view.ts`) |
| `packages/viewer/src/scene/scene-backdrop.ts` | `SceneMeshJson` → `THREE.Group` |
| `packages/viewer/src/scene/view.ts` | `setScene()`, two-pass rendering |
| `packages/viewer/src/embed/protocol.ts`, `embed/main.ts` | `mcr:scene` message |
| `packages/viewer/src/api/scene-picker.ts`, `api/main.ts`, `api/index.html`, `api/style.css` | Scene dropdown |
| `plugins/itemembed/.../core/Uploader.kt` | Retry loop extracted to `sendWithRetries` |
| `plugins/itemembed/.../core/SceneUploader.kt` | Scene upload and list |
| `plugins/itemembed/.../core/SchematicFiles.kt` | Finding `.schem` files in the WorldEdit/FAWE folders |
| `plugins/itemembed/.../config/ItemEmbedConfig.kt` | + `scene-dir` |
| `plugins/itemembed/.../command/ItemEmbedCommand.kt`, `ItemEmbedPlugin.kt`, `plugin.yml`, `config.yml` | `/itemembed scene …` |

---

### Task 1: Binary NBT reader

**Files:**
- Create: `packages/core/src/scene/nbt.ts`
- Create: `packages/core/test/scene/nbt-writer.ts` (test helper)
- Test: `packages/core/test/scene/nbt.test.ts`

**Interfaces:**
- Produces:
  - `readNbt(bytes: Uint8Array): { name: string; value: NbtCompound }`
  - `type NbtValue`, `interface NbtCompound`, `class NbtError`, `NBT_MAX_DEPTH`
  - test helper: `writeNbt(root, opts?)`, the tag constructors `byte short int long float double bytes str list
    compound ints longs`, `varints(values)`

- [ ] **Step 1: Write the test helper** `packages/core/test/scene/nbt-writer.ts`

```ts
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
  u8(v: number) { this.view.setUint8(this.room(1), v & 0xff); }
  i16(v: number) { this.view.setInt16(this.room(2), v); }
  u16(v: number) { this.view.setUint16(this.room(2), v); }
  i32(v: number) { this.view.setInt32(this.room(4), v); }
  i64(v: bigint) { this.view.setBigInt64(this.room(8), v); }
  f32(v: number) { this.view.setFloat32(this.room(4), v); }
  f64(v: number) { this.view.setFloat64(this.room(8), v); }
  raw(b: Uint8Array) { this.buf.set(b, this.room(b.length)); }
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
```

- [ ] **Step 2: Write the failing test** `packages/core/test/scene/nbt.test.ts`

```ts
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

  it('refuses array lengths past the end without allocating them', () => {
    // a byte array claiming 2^31-1 bytes
    const raw = Uint8Array.from([10, 0, 0, 7, 0, 1, 97, 0x7f, 0xff, 0xff, 0xff]);
    expect(() => readNbt(raw)).toThrow(/truncated/);
  });
});
```

- [ ] **Step 3: Run it and check it fails**

Run: `cd packages/core && pnpm exec vitest run test/scene/nbt.test.ts`
Expected: FAIL, cannot resolve `../../src/scene/nbt`.

- [ ] **Step 4: Implement** `packages/core/src/scene/nbt.ts`

```ts
import { gunzipSync } from 'fflate';

/** A decoded NBT value. Byte, short, int, float and double are numbers; long is a bigint. */
export type NbtValue = number | bigint | string | Uint8Array | Int32Array | BigInt64Array | NbtValue[] | NbtCompound;
export interface NbtCompound { [key: string]: NbtValue }

export class NbtError extends Error {}

/** Deeper nesting than this is refused (the game's own NBT depth limit). */
export const NBT_MAX_DEPTH = 512;

const decoder = new TextDecoder();

class Reader {
  private pos = 0;
  private readonly view: DataView;

  constructor(private readonly bytes: Uint8Array) {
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

/** Reads a binary NBT file (gzip-compressed or raw): the root compound's name and content. */
export function readNbt(bytes: Uint8Array): { name: string; value: NbtCompound } {
  let data = bytes;
  if (bytes[0] === 0x1f && bytes[1] === 0x8b) {
    try {
      data = gunzipSync(bytes);
    } catch (e) {
      throw new NbtError(`bad gzip data: ${(e as Error).message}`);
    }
  }
  const r = new Reader(data);
  const type = r.u8();
  if (type !== 10) throw new NbtError(`the root tag is type ${type}, not a compound`);
  const name = r.string();
  return { name, value: r.compound(0) };
}
```

- [ ] **Step 5: Run the test and check it passes**

Run: `cd packages/core && pnpm exec vitest run test/scene/nbt.test.ts`
Expected: PASS (4 tests).

- [ ] **Step 6: Commit**

```bash
git add packages/core/src/scene/nbt.ts packages/core/test/scene/nbt-writer.ts packages/core/test/scene/nbt.test.ts
git commit -m "feat(core): binary NBT reader for schematics"
```

---

### Task 2: Sponge schematic parser

**Files:**
- Create: `packages/core/src/scene/schem.ts`
- Modify: `packages/core/test/scene/nbt-writer.ts` (add `schemV2`, `schemV3`)
- Test: `packages/core/test/scene/schem.test.ts`

**Interfaces:**
- Consumes: `readNbt`, `NbtError`, `NbtCompound`, `NbtValue` (Task 1); `withNs` from `src/ids.ts`.
- Produces:
  - `parseSchematic(bytes: Uint8Array): Schematic`
  - `parseBlockState(s: string): BlockState`
  - `solidBlockCount(s: Schematic): number`
  - `interface Schematic { size: Vec3; origin: Vec3; palette: BlockState[]; blocks: Uint32Array; blockEntities: SchemBlockEntity[] }`
  - `interface BlockState { name: string; props: Record<string, string> }`
  - `interface SchemBlockEntity { pos: Vec3; id: string; nbt: NbtCompound }`
  - `class SchemError { code: 'BAD_SCENE' | 'SCENE_TOO_LARGE' }`
  - `MAX_SCENE_SIDE = 256`, `AIR_BLOCKS: ReadonlySet<string>`
  - test helpers: `schemV3(spec)`, `schemV2(spec)` with `SchemSpec`

- [ ] **Step 1: Add the `.schem` builders** to the end of `packages/core/test/scene/nbt-writer.ts`

```ts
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
```

- [ ] **Step 2: Write the failing test** `packages/core/test/scene/schem.test.ts`

```ts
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
```

- [ ] **Step 3: Run it and check it fails**

Run: `cd packages/core && pnpm exec vitest run test/scene/schem.test.ts`
Expected: FAIL, cannot resolve `../../src/scene/schem`.

- [ ] **Step 4: Implement** `packages/core/src/scene/schem.ts`

```ts
import { readNbt, NbtError, type NbtCompound, type NbtValue } from './nbt';
import { withNs } from '../ids';
import type { Vec3 } from '../types';

export interface BlockState { name: string; props: Record<string, string> }
export interface SchemBlockEntity { pos: Vec3; id: string; nbt: NbtCompound }
/** A parsed schematic. `blocks` holds a palette index per cell: x + z*W + y*W*L. */
export interface Schematic {
  size: Vec3;
  /** The cell the item stands in (WorldEdit's copy origin), in schematic coordinates. */
  origin: Vec3;
  palette: BlockState[];
  blocks: Uint32Array;
  blockEntities: SchemBlockEntity[];
}

export const MAX_SCENE_SIDE = 256;
/** Blocks never drawn and not counted. */
export const AIR_BLOCKS: ReadonlySet<string> = new Set(['minecraft:air', 'minecraft:cave_air', 'minecraft:void_air', 'minecraft:structure_void']);

export class SchemError extends Error {
  constructor(readonly code: 'BAD_SCENE' | 'SCENE_TOO_LARGE', message: string) {
    super(message);
  }
}

const isCompound = (v: unknown): v is NbtCompound =>
  typeof v === 'object' && v !== null && !Array.isArray(v) && !ArrayBuffer.isView(v);
const num = (v: NbtValue | undefined): number | undefined => (typeof v === 'number' ? v : undefined);

/** `minecraft:oak_stairs[facing=east,half=bottom]` → name and properties. */
export function parseBlockState(s: string): BlockState {
  const m = /^([^[\]]+)(?:\[(.*)\])?$/.exec(s.trim());
  if (!m) throw new SchemError('BAD_SCENE', `bad block state "${s}"`);
  const props: Record<string, string> = {};
  for (const kv of (m[2] ?? '').split(',').filter(Boolean)) {
    const [k, v] = kv.split('=');
    if (!k || v === undefined) throw new SchemError('BAD_SCENE', `bad block state "${s}"`);
    props[k.trim()] = v.trim();
  }
  return { name: withNs(m[1].trim()), props };
}

/** Reads a Sponge schematic (v1–v3, gzip-compressed NBT) as WorldEdit and FAWE save it. */
export function parseSchematic(bytes: Uint8Array): Schematic {
  let root: NbtCompound;
  try {
    root = readNbt(bytes).value;
  } catch (e) {
    if (e instanceof NbtError) throw new SchemError('BAD_SCENE', `not a schematic: ${e.message}`);
    throw e;
  }
  const s = isCompound(root.Schematic) ? root.Schematic : root;
  if (typeof s.Materials === 'string' || s.Blocks instanceof Uint8Array) {
    throw new SchemError('BAD_SCENE', 'legacy MCEdit .schematic files are not supported: save the build with WorldEdit 7 or FAWE as .schem');
  }
  const version = num(s.Version);
  if (version === undefined || version < 1 || version > 3) throw new SchemError('BAD_SCENE', `unsupported Sponge schematic version ${version ?? '(none)'}`);

  const size = [num(s.Width), num(s.Height), num(s.Length)].map((v) => (v ?? 0) & 0xffff) as Vec3;
  if (size.some((v) => v === 0)) throw new SchemError('BAD_SCENE', 'the schematic is empty (a side is 0)');
  if (size.some((v) => v > MAX_SCENE_SIDE)) {
    throw new SchemError('SCENE_TOO_LARGE', `the schematic is ${size.join('×')}; at most ${MAX_SCENE_SIDE} blocks per side`);
  }

  const container = version === 3 ? s.Blocks : s;
  if (!isCompound(container)) throw new SchemError('BAD_SCENE', 'the schematic has no Blocks');
  const paletteTag = version === 3 ? container.Palette : s.Palette;
  const data = version === 3 ? container.Data : s.BlockData;
  if (!isCompound(paletteTag) || !(data instanceof Uint8Array)) throw new SchemError('BAD_SCENE', 'the schematic has no block palette or block data');

  const palette: BlockState[] = [];
  for (const [state, index] of Object.entries(paletteTag)) {
    if (typeof index !== 'number' || index < 0 || index >= 1 << 20) throw new SchemError('BAD_SCENE', `bad palette index for ${state}`);
    palette[index] = parseBlockState(state);
  }
  for (let i = 0; i < palette.length; i++) palette[i] ??= { name: 'minecraft:air', props: {} };

  const count = size[0] * size[1] * size[2];
  const blocks = new Uint32Array(count);
  let p = 0;
  for (let i = 0; i < count; i++) {
    let value = 0;
    let shift = 0;
    let b: number;
    do {
      if (shift >= 28) throw new SchemError('BAD_SCENE', 'bad varint in the block data');
      if (p >= data.length) throw new SchemError('BAD_SCENE', 'the block data is shorter than the schematic');
      b = data[p++];
      value |= (b & 0x7f) << shift;
      shift += 7;
    } while (b & 0x80);
    if (value >= palette.length) throw new SchemError('BAD_SCENE', `block data refers to palette entry ${value}, past the palette's end`);
    blocks[i] = value;
  }

  const meta = isCompound(s.Metadata) ? s.Metadata : {};
  let offset: number[] | undefined;
  if (version === 3 && s.Offset instanceof Int32Array && s.Offset.length === 3) offset = Array.from(s.Offset);
  else if (version !== 3) {
    const we = [meta.WEOffsetX, meta.WEOffsetY, meta.WEOffsetZ];
    if (we.every((v) => typeof v === 'number')) offset = we as number[];
  }
  const origin = (offset ? offset.map((v) => -v) : [Math.floor(size[0] / 2), 0, Math.floor(size[2] / 2)])
    .map((v, a) => Math.min(size[a] - 1, Math.max(0, v))) as Vec3;

  const entityTag = version === 3 ? container.BlockEntities : (s.BlockEntities ?? s.TileEntities);
  const blockEntities: SchemBlockEntity[] = [];
  for (const e of Array.isArray(entityTag) ? entityTag : []) {
    if (!isCompound(e)) continue;
    const pos = e.Pos;
    const id = e.Id;
    if (!(pos instanceof Int32Array) || pos.length !== 3 || typeof id !== 'string') continue;
    const rest: NbtCompound = { ...e };
    delete rest.Pos;
    delete rest.Id;
    blockEntities.push({ pos: [pos[0], pos[1], pos[2]], id: withNs(id), nbt: version === 3 ? (isCompound(e.Data) ? e.Data : {}) : rest });
  }
  return { size, origin, palette, blocks, blockEntities };
}

/** Cells that are not air. */
export function solidBlockCount(s: Schematic): number {
  const air = s.palette.map((p) => AIR_BLOCKS.has(p.name));
  let n = 0;
  for (const b of s.blocks) if (!air[b]) n++;
  return n;
}
```

- [ ] **Step 5: Run the test and check it passes**

Run: `cd packages/core && pnpm exec vitest run test/scene/schem.test.ts`
Expected: PASS (6 tests).

- [ ] **Step 6: Commit**

```bash
git add packages/core/src/scene/schem.ts packages/core/test/scene/nbt-writer.ts packages/core/test/scene/schem.test.ts
git commit -m "feat(core): parse Sponge v2/v3 schematics"
```

---

### Task 3: Shelf-packed scene atlas

**Files:**
- Create: `packages/core/src/scene/atlas.ts`
- Test: `packages/core/test/scene/atlas.test.ts`

**Interfaces:**
- Consumes: `Atlas` from `src/atlas.ts`; `encodePng`, `decodePng`, `RGBAImage` from `src/textures.ts`.
- Produces: `packAtlas(images: Map<string, RGBAImage>): Atlas`. It has the same shape as `buildAtlas`, so
  `toMeshQuads` accepts it.

- [ ] **Step 1: Write the failing test** `packages/core/test/scene/atlas.test.ts`

```ts
import { describe, it, expect } from 'vitest';
import { packAtlas } from '../../src/scene/atlas';
import { decodePng, type RGBAImage } from '../../src/textures';

const solid = (w: number, h: number, v: number): RGBAImage => ({ width: w, height: h, data: new Uint8Array(w * h * 4).fill(v) });

describe('packAtlas', () => {
  it('packs 300 block textures into a roughly square atlas, well inside WebGL limits', () => {
    const images = new Map(Array.from({ length: 300 }, (_, i) => [`t${i}`, solid(16, 16, 255)] as const));
    const atlas = packAtlas(images);
    expect(atlas.width).toBeLessThanOrEqual(512);
    expect(atlas.height).toBeLessThanOrEqual(512);
    expect(atlas.rects.size).toBe(300);
  });

  it('places every image inside the atlas without overlaps, pixels copied', () => {
    const images = new Map<string, RGBAImage>([['big', solid(32, 32, 10)], ['a', solid(16, 16, 20)], ['b', solid(16, 8, 30)]]);
    const atlas = packAtlas(images);
    const png = decodePng(atlas.png);
    const px = (r: { u0: number; v0: number }) => png.data[(Math.round(r.v0 * atlas.height) * atlas.width + Math.round(r.u0 * atlas.width)) * 4];
    const rects = [...atlas.rects.values()];
    for (const r of rects) {
      expect(r.u0).toBeGreaterThanOrEqual(0);
      expect(r.u1).toBeLessThanOrEqual(1);
      expect(r.v1).toBeLessThanOrEqual(1);
    }
    for (let i = 0; i < rects.length; i++) for (let j = i + 1; j < rects.length; j++) {
      const [p, q] = [rects[i], rects[j]];
      const overlap = p.u0 < q.u1 && q.u0 < p.u1 && p.v0 < q.v1 && q.v0 < p.v1;
      expect(overlap).toBe(false);
    }
    expect(px(atlas.rects.get('big')!)).toBe(10);
    expect(px(atlas.rects.get('a')!)).toBe(20);
    expect(px(atlas.rects.get('b')!)).toBe(30);
  });
});
```

- [ ] **Step 2: Run it and check it fails**

Run: `cd packages/core && pnpm exec vitest run test/scene/atlas.test.ts`
Expected: FAIL, cannot resolve `../../src/scene/atlas`.

- [ ] **Step 3: Implement** `packages/core/src/scene/atlas.ts`

```ts
import { encodePng, type RGBAImage } from '../textures';
import type { Atlas, AtlasRect } from '../atlas';

/**
 * Shelf-packs images into a roughly square atlas: tallest first, then by id, so the result is deterministic.
 * The item atlas stacks images in one column; a scene's hundreds of block textures would exceed WebGL's size limit.
 */
export function packAtlas(images: Map<string, RGBAImage>): Atlas {
  const ids = [...images.keys()].sort((a, b) => images.get(b)!.height - images.get(a)!.height || (a < b ? -1 : a > b ? 1 : 0));
  let area = 0;
  let maxWidth = 1;
  for (const id of ids) {
    const img = images.get(id)!;
    area += img.width * img.height;
    maxWidth = Math.max(maxWidth, img.width);
  }
  const width = Math.max(maxWidth, Math.ceil(Math.sqrt(area) / 16) * 16);
  const places = new Map<string, [number, number]>();
  let x = 0;
  let y = 0;
  let rowHeight = 0;
  for (const id of ids) {
    const img = images.get(id)!;
    if (x + img.width > width) {
      x = 0;
      y += rowHeight;
      rowHeight = 0;
    }
    places.set(id, [x, y]);
    x += img.width;
    rowHeight = Math.max(rowHeight, img.height);
  }
  const height = Math.max(1, y + rowHeight);
  const data = new Uint8Array(width * height * 4);
  const rects = new Map<string, AtlasRect>();
  for (const id of ids) {
    const img = images.get(id)!;
    const [px, py] = places.get(id)!;
    for (let row = 0; row < img.height; row++) {
      data.set(img.data.subarray(row * img.width * 4, (row + 1) * img.width * 4), ((py + row) * width + px) * 4);
    }
    rects.set(id, { u0: px / width, v0: py / height, u1: (px + img.width) / width, v1: (py + img.height) / height });
  }
  return { png: encodePng({ width, height, data }), width, height, rects };
}
```

- [ ] **Step 4: Run the test and check it passes**

Run: `cd packages/core && pnpm exec vitest run test/scene/atlas.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/core/src/scene/atlas.ts packages/core/test/scene/atlas.test.ts
git commit -m "feat(core): shelf-packed texture atlas for scenes"
```

---

### Task 4: Block shapes (placed quads, sides, coverage)

**Files:**
- Create: `packages/core/src/scene/shapes.ts`
- Test: `packages/core/test/scene/shapes.test.ts`

**Interfaces:**
- Consumes:
  - `blockStateModels`, `blockSolids` (`src/blockstate.ts`);
  - `ModelResolver`;
  - `loadTexture`, `RGBAImage`;
  - `isInvisible` (`src/mesh-quads.ts`);
  - `BlockState` (Task 2).
- Produces:
  - `blockShape(pack, state, resolver, images): BlockShape | undefined`. It returns undefined when the pack has no
    blockstate for the block.
  - `interface BlockShape { block: string; quads: Quad[]; sides: (FaceName | undefined)[]; covers: Record<FaceName, Cover> }`
  - `type Cover = 'none' | 'any' | 'opaque'`
  - `OPPOSITE: Record<FaceName, FaceName>`, `sideOf(q: Quad)`, `isOpaque(img)`

- [ ] **Step 1: Write the failing test** `packages/core/test/scene/shapes.test.ts`

```ts
import { describe, it, expect } from 'vitest';
import { fixturePack, makePng } from '../helpers';
import { ModelResolver } from '../../src/resolver';
import { blockShape } from '../../src/scene/shapes';
import type { RGBAImage } from '../../src/textures';

const A = 'assets/minecraft/';
const cube = (tex: string) => ({ textures: { all: tex }, elements: [{ from: [0, 0, 0], to: [16, 16, 16], faces: Object.fromEntries(['down', 'up', 'north', 'south', 'west', 'east'].map((f) => [f, { texture: '#all' }])) }] });
const pack = fixturePack({
  [`${A}blockstates/stone.json`]: { variants: { '': { model: 'block/stone' } } },
  [`${A}models/block/stone.json`]: cube('block/stone'),
  [`${A}textures/block/stone.png`]: makePng(2, 2, () => [120, 120, 120, 255]),
  [`${A}blockstates/glass.json`]: { variants: { '': { model: 'block/glass' } } },
  [`${A}models/block/glass.json`]: cube('block/glass'),
  [`${A}textures/block/glass.png`]: makePng(2, 2, (x) => (x === 0 ? [255, 255, 255, 255] : [0, 0, 0, 0])),
  [`${A}blockstates/slab.json`]: { variants: { 'type=bottom': { model: 'block/slab' } } },
  [`${A}models/block/slab.json`]: { textures: { all: 'block/stone' }, elements: [{ from: [0, 0, 0], to: [16, 8, 16], faces: { down: { texture: '#all' }, up: { texture: '#all' }, north: { texture: '#all' } } }] },
  // the south half of a block; facing=east turns it 90° clockwise seen from above, so the full face moves to the west
  [`${A}blockstates/half.json`]: { variants: { 'facing=south': { model: 'block/half' }, 'facing=east': { model: 'block/half', y: 90 } } },
  [`${A}models/block/half.json`]: { textures: { all: 'block/stone' }, elements: [{ from: [0, 0, 8], to: [16, 16, 16], faces: { south: { texture: '#all' }, north: { texture: '#all' } } }] },
});
const shape = (name: string, props: Record<string, string> = {}) =>
  blockShape(pack, { name: `minecraft:${name}`, props }, new ModelResolver(pack), new Map<string, RGBAImage>());

describe('blockShape', () => {
  it('a full opaque cube covers every side opaquely; each quad lies on its side', () => {
    const s = shape('stone')!;
    expect(s.quads).toHaveLength(6);
    expect(Object.values(s.covers)).toEqual(['opaque', 'opaque', 'opaque', 'opaque', 'opaque', 'opaque']);
    expect(new Set(s.sides)).toEqual(new Set(['down', 'up', 'north', 'south', 'west', 'east']));
  });

  it('a see-through cube covers its sides, but not opaquely', () => {
    expect(shape('glass')!.covers.north).toBe('any');
  });

  it('a slab covers only its bottom; its top face is inside the block', () => {
    const s = shape('slab', { type: 'bottom' })!;
    expect(s.covers).toMatchObject({ down: 'opaque', up: 'none', north: 'none' });
    expect(s.sides).toEqual(['down', undefined, 'north']);
  });

  it('works on the rotated quads: a turned half block covers the side it now faces', () => {
    expect(shape('half', { facing: 'south' })!.covers).toMatchObject({ south: 'opaque', west: 'none' });
    expect(shape('half', { facing: 'east' })!.covers).toMatchObject({ west: 'opaque', south: 'none', east: 'none' });
  });

  it('is undefined when the pack has no blockstate', () => {
    expect(shape('ghost')).toBeUndefined();
  });
});
```

- [ ] **Step 2: Run it and check it fails**

Run: `cd packages/core && pnpm exec vitest run test/scene/shapes.test.ts`
Expected: FAIL, cannot resolve `../../src/scene/shapes`.

- [ ] **Step 3: Implement** `packages/core/src/scene/shapes.ts`

```ts
import type { Pack } from '../pack';
import type { ModelResolver } from '../resolver';
import type { Quad } from '../geometry';
import { blockStateModels, blockSolids } from '../blockstate';
import { loadTexture, type RGBAImage } from '../textures';
import { isInvisible } from '../mesh-quads';
import type { FaceName, Vec3 } from '../types';
import type { BlockState } from './schem';

/** How fully a block's quads cover one side's 16×16 square: not at all, fully, or fully with opaque textures. */
export type Cover = 'none' | 'any' | 'opaque';

export interface BlockShape {
  /** Namespaced block id (states of one block share it). */
  block: string;
  /** Quads in block pixels (0–16), after the blockstate's rotation. */
  quads: Quad[];
  /** Per quad: the side of the block it lies on, facing out, if any. Only these can be culled. */
  sides: (FaceName | undefined)[];
  covers: Record<FaceName, Cover>;
}

const SIDES: Record<FaceName, { axis: 0 | 1 | 2; at: 0 | 16; normal: Vec3 }> = {
  down: { axis: 1, at: 0, normal: [0, -1, 0] },
  up: { axis: 1, at: 16, normal: [0, 1, 0] },
  north: { axis: 2, at: 0, normal: [0, 0, -1] },
  south: { axis: 2, at: 16, normal: [0, 0, 1] },
  west: { axis: 0, at: 0, normal: [-1, 0, 0] },
  east: { axis: 0, at: 16, normal: [1, 0, 0] },
};
const FACES = Object.keys(SIDES) as FaceName[];
export const OPPOSITE: Record<FaceName, FaceName> = { down: 'up', up: 'down', north: 'south', south: 'north', west: 'east', east: 'west' };
const EPS = 1e-3;

/** Every texel (nearly) opaque, the translucency test's upper bound: nothing behind it ever shows. */
export function isOpaque(image: RGBAImage): boolean {
  for (let i = 3; i < image.data.length; i += 4) if (image.data[i] < 230) return false;
  return true;
}

/** The side of the block a quad lies on, facing out, if any. */
export function sideOf(q: Quad): FaceName | undefined {
  for (const face of FACES) {
    const s = SIDES[face];
    if (s.normal.some((c, i) => Math.abs(q.normal[i] - c) > EPS)) continue;
    if (q.positions.every((p) => Math.abs(p[s.axis] - s.at) < EPS)) return face;
  }
  return undefined;
}

/** Whether quads lying on one side cover its whole 16×16 square (sampled at texel centres). */
function coversSide(quads: Quad[], axis: number): boolean {
  if (!quads.length) return false;
  const [a, b] = [0, 1, 2].filter((i) => i !== axis);
  const rects = quads.map((q) => {
    const as = q.positions.map((p) => p[a]);
    const bs = q.positions.map((p) => p[b]);
    return [Math.min(...as), Math.max(...as), Math.min(...bs), Math.max(...bs)];
  });
  for (let i = 0; i < 16; i++) {
    for (let j = 0; j < 16; j++) {
      const u = i + 0.5;
      const v = j + 0.5;
      if (!rects.some(([a0, a1, b0, b1]) => u > a0 && u < a1 && v > b0 && v < b1)) return false;
    }
  }
  return true;
}

/**
 * A palette entry's shape: its quads after the blockstate's rotation (faces with fully invisible textures left
 * out), the side each lies on and how each side is covered. Textures are loaded into `images`, shared across
 * entries. Undefined when the pack has no blockstate for the block.
 */
export function blockShape(pack: Pack, state: BlockState, resolver: ModelResolver, images: Map<string, RGBAImage>): BlockShape | undefined {
  if (!blockStateModels(pack, state.name, state.props)) return undefined;
  const image = (id: string): RGBAImage => {
    let img = images.get(id);
    if (!img) {
      img = loadTexture(pack, id).image;
      images.set(id, img);
    }
    return img;
  };
  const quads = blockSolids(pack, state.name, state.props, resolver).solids.flat().filter((q) => !isInvisible(image(q.texture)));
  const sides = quads.map(sideOf);
  const covers = {} as Record<FaceName, Cover>;
  for (const face of FACES) {
    const on = quads.filter((_, i) => sides[i] === face);
    const axis = SIDES[face].axis;
    covers[face] = coversSide(on.filter((q) => isOpaque(image(q.texture))), axis) ? 'opaque' : coversSide(on, axis) ? 'any' : 'none';
  }
  return { block: state.name, quads, sides, covers };
}
```

- [ ] **Step 4: Run the test and check it passes**

Run: `cd packages/core && pnpm exec vitest run test/scene/shapes.test.ts`
Expected: PASS (5 tests). If the rotated case fails, print `shape('half', { facing: 'east' })!.quads.map((q) => q.normal)` and compare it
with the comment in `blockstate.ts` ("y: 90 turns north to east"). Fix the test's expectation only if the game's
rule says otherwise.

- [ ] **Step 5: Commit**

```bash
git add packages/core/src/scene/shapes.ts packages/core/test/scene/shapes.test.ts
git commit -m "feat(core): block shapes for scene culling"
```

---

### Task 5: Scene mesh (culling, shading, buffers)

**Files:**
- Create: `packages/core/src/scene/mesh.ts`
- Create: `packages/core/src/scene/index.ts`
- Modify: `packages/core/src/index.ts` (append `export * from './scene';`)
- Test: `packages/core/test/scene/mesh.test.ts`

**Interfaces:**
- Consumes:
  - `blockShape`, `OPPOSITE`, `BlockShape` (Task 4);
  - `packAtlas` (Task 3);
  - `Schematic`, `AIR_BLOCKS` (Task 2);
  - `toMeshQuads`, `isTranslucent` (`src/mesh-quads.ts`);
  - `blockStateModels`.
- Produces:
  - `buildSceneMesh(pack: Pack, schem: Schematic, opts?: { maxQuads?: number }): SceneMesh`
  - `unknownBlockWarnings(pack: Pack, schem: Schematic): string[]`, formatted as `unknown block <id>: not drawn`
  - `faceShade(normal: Vec3, shade: boolean): number`
  - `interface SceneBuffers { quads: number; position: Float32Array; uv: Float32Array; color: Uint8Array }`
  - `interface SceneMesh { size: Vec3; origin: Vec3; atlas: { png: Uint8Array; width: number; height: number }; opaque: SceneBuffers; translucent: SceneBuffers; warnings: string[] }`
  - `MAX_SCENE_QUADS = 1_000_000`, `class SceneTooComplexError`
  - `scene/index.ts` re-exports everything public from `nbt.ts`, `schem.ts`, `atlas.ts`, `shapes.ts` and
    `mesh.ts`.

- [ ] **Step 1: Write the failing test** `packages/core/test/scene/mesh.test.ts`

```ts
import { describe, it, expect } from 'vitest';
import { fixturePack, makePng } from '../helpers';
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
```

- [ ] **Step 2: Run it and check it fails**

Run: `cd packages/core && pnpm exec vitest run test/scene/mesh.test.ts`
Expected: FAIL, cannot resolve `../../src/scene/mesh`.

- [ ] **Step 3: Implement** `packages/core/src/scene/mesh.ts`

```ts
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

/** Blocks in the schematic (not air) that the pack has no blockstate for: one warning each. */
export function unknownBlockWarnings(pack: Pack, schem: Schematic): string[] {
  const names = new Set<string>();
  for (const i of new Set(schem.blocks)) {
    const s = schem.palette[i];
    if (!AIR_BLOCKS.has(s.name) && !blockStateModels(pack, s.name, s.props)) names.add(s.name);
  }
  return [...names].sort().map((n) => `unknown block ${n}: not drawn`);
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
```

- [ ] **Step 4: Create** `packages/core/src/scene/index.ts`

```ts
export { readNbt, NbtError, NBT_MAX_DEPTH, type NbtCompound, type NbtValue } from './nbt';
export { parseSchematic, parseBlockState, solidBlockCount, SchemError, MAX_SCENE_SIDE, AIR_BLOCKS, type Schematic, type BlockState, type SchemBlockEntity } from './schem';
export { packAtlas } from './atlas';
export { buildSceneMesh, unknownBlockWarnings, faceShade, SceneTooComplexError, MAX_SCENE_QUADS, type SceneMesh, type SceneBuffers } from './mesh';
```

Append to `packages/core/src/index.ts`:

```ts
export * from './scene';
```

- [ ] **Step 5: Run the tests and check they pass**

Run: `cd packages/core && pnpm exec vitest run test/scene`
Expected: PASS (every scene test).

Run: `cd packages/core && pnpm exec tsc --noEmit -p .`
Expected: no errors.

- [ ] **Step 6: Vanilla check.** Append this to `mesh.test.ts`. It skips without `.cache`.

```ts
import { hasVanilla, vanillaPack } from '../vanilla';

describe.skipIf(!hasVanilla)('buildSceneMesh with vanilla blocks', () => {
  it('draws stone, oak stairs and glass with no warnings', () => {
    const m = buildSceneMesh(vanillaPack(), schem([3, 1, 1], ['minecraft:stone', 'minecraft:oak_stairs[facing=east,half=bottom,shape=straight,waterlogged=false]', 'minecraft:glass'], [0, 1, 2]));
    expect(m.warnings).toEqual([]);
    expect(total(m)).toBeGreaterThan(12);
  });
});
```

Run: `cd packages/core && pnpm exec vitest run test/scene/mesh.test.ts`
Expected: PASS, or the vanilla block skipped.

- [ ] **Step 7: Commit**

```bash
git add packages/core/src/scene packages/core/src/index.ts packages/core/test/scene/mesh.test.ts
git commit -m "feat(core): culled, shaded scene mesh from a schematic"
```

---

### Task 6: Scene storage and the upload route

**Files:**
- Create: `packages/server/src/scene-store.ts`
- Modify: `packages/server/src/uploads.ts` (option `scenes`; new route)
- Modify: `packages/core/src/wire.ts` (new `ApiError` codes, `SceneInfoJson`)
- Test: `packages/server/test/scenes.test.ts`, `packages/server/test/scene-store.test.ts`

**Interfaces:**
- Consumes: `parseSchematic`, `SchemError`, `solidBlockCount`, `unknownBlockWarnings` from `@mcr/core` (Tasks 2 and
  5); `schemV3` from `../../core/test/scene/nbt-writer` (tests).
- Produces:
  - `class SceneStore(dataDir)` with `save(pack, name, bytes, { size, blocks }): SceneInfo`,
    `info(pack, name): SceneInfo | undefined`, `list(pack): SceneInfo[]` and
    `read(pack, name): Uint8Array | undefined`
  - `SCENE_NAME` regex; `interface SceneInfo { name: string; size: Vec3; blocks: number; hash: string }`
  - `UploadOptions.scenes?: SceneStore`, `UploadOptions.maxSceneBytes?: number` (default 20 MiB)
  - `PUT /api/packs/:id/scenes/:name` → `{ name, size, blocks, warnings }`
  - `@mcr/core/wire`: `SceneInfoJson { name: string; size: Vec3; blocks: number }`, plus `ApiError.code` gains
    `'BAD_SCENE' | 'SCENE_TOO_LARGE' | 'UNKNOWN_SCENE' | 'SCENE_TOO_COMPLEX' | 'SCENE'`

- [ ] **Step 1: Write the failing store test** `packages/server/test/scene-store.test.ts`

```ts
import { describe, it, expect } from 'vitest';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SceneStore } from '../src/scene-store';

describe('SceneStore', () => {
  it('saves, lists (sorted), reads and replaces scenes per pack', () => {
    const store = new SceneStore(mkdtempSync(join(tmpdir(), 'mcr-scenes-')));
    store.save('srv', 'spawn', Uint8Array.from([1, 2]), { size: [2, 1, 1], blocks: 2 });
    store.save('srv', 'arena', Uint8Array.from([3]), { size: [1, 1, 1], blocks: 1 });
    expect(store.list('srv').map((s) => s.name)).toEqual(['arena', 'spawn']);
    expect(Array.from(store.read('srv', 'spawn')!)).toEqual([1, 2]);
    const before = store.info('srv', 'spawn')!.hash;
    store.save('srv', 'spawn', Uint8Array.from([9]), { size: [1, 1, 1], blocks: 1 });
    expect(store.info('srv', 'spawn')).toMatchObject({ name: 'spawn', size: [1, 1, 1], blocks: 1 });
    expect(store.info('srv', 'spawn')!.hash).not.toBe(before);
    expect(store.list('other')).toEqual([]);
  });

  it('refuses names outside [a-z0-9_-] (no path tricks)', () => {
    const store = new SceneStore(mkdtempSync(join(tmpdir(), 'mcr-scenes-')));
    expect(() => store.save('srv', '../x', Uint8Array.from([1]), { size: [1, 1, 1], blocks: 1 })).toThrow();
    expect(store.read('srv', '../x')).toBeUndefined();
  });
});
```

- [ ] **Step 2: Run it and check it fails**

Run: `cd packages/server && pnpm exec vitest run test/scene-store.test.ts`
Expected: FAIL, cannot resolve `../src/scene-store`.

- [ ] **Step 3: Implement** `packages/server/src/scene-store.ts`

```ts
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Vec3 } from '@mcr/core';

/** Scene names: what /itemembed scene upload <name> accepts, and safe as file names. */
export const SCENE_NAME = /^[a-z0-9][a-z0-9_-]{0,63}$/;

export interface SceneInfo { name: string; size: Vec3; blocks: number; hash: string }

/**
 * Uploaded schematics: DATA_DIR/scenes/<pack>/<name>.schem, with <name>.json holding its size, block count and
 * content hash (so listing never re-parses files). Kept apart from DATA_DIR/packs/<pack>/, which pack uploads
 * replace as a whole. Each file is written to a temporary name and renamed into place.
 */
export class SceneStore {
  private readonly root: string;

  constructor(dataDir: string) {
    this.root = join(dataDir, 'scenes');
  }

  private dir(pack: string): string {
    return join(this.root, pack);
  }

  save(pack: string, name: string, bytes: Uint8Array, info: { size: Vec3; blocks: number }): SceneInfo {
    if (!SCENE_NAME.test(name)) throw new Error(`bad scene name "${name}"`);
    const dir = this.dir(pack);
    mkdirSync(dir, { recursive: true });
    const full: SceneInfo = { name, ...info, hash: createHash('sha1').update(bytes).digest('hex').slice(0, 16) };
    const tmp = join(dir, `.${name}.${process.pid}.${Date.now()}.tmp`);
    writeFileSync(tmp, bytes);
    renameSync(tmp, join(dir, `${name}.schem`));
    writeFileSync(tmp, JSON.stringify(full));
    renameSync(tmp, join(dir, `${name}.json`));
    return full;
  }

  info(pack: string, name: string): SceneInfo | undefined {
    if (!SCENE_NAME.test(name)) return undefined;
    const json = join(this.dir(pack), `${name}.json`);
    if (!existsSync(json) || !existsSync(join(this.dir(pack), `${name}.schem`))) return undefined;
    return JSON.parse(readFileSync(json, 'utf8')) as SceneInfo;
  }

  list(pack: string): SceneInfo[] {
    const dir = this.dir(pack);
    if (!existsSync(dir)) return [];
    return readdirSync(dir)
      .filter((f) => f.endsWith('.json') && !f.startsWith('.'))
      .map((f) => this.info(pack, f.slice(0, -'.json'.length)))
      .filter((s): s is SceneInfo => !!s)
      .sort((a, b) => (a.name < b.name ? -1 : 1));
  }

  read(pack: string, name: string): Uint8Array | undefined {
    if (!SCENE_NAME.test(name)) return undefined;
    const path = join(this.dir(pack), `${name}.schem`);
    return existsSync(path) ? new Uint8Array(readFileSync(path)) : undefined;
  }
}
```

- [ ] **Step 4: Run the store test and check it passes**

Run: `cd packages/server && pnpm exec vitest run test/scene-store.test.ts`
Expected: PASS.

- [ ] **Step 5: Write the failing route test** `packages/server/test/scenes.test.ts`

```ts
import { describe, it, expect } from 'vitest';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import pngjs from 'pngjs';
import { MemoryPack } from '@mcr/core';
import { buildApp } from '../src/app';
import { PackRegistry } from '../src/registry';
import { UploadStore, packFromUpload } from '../src/upload-store';
import { SceneStore } from '../src/scene-store';
import { schemV3 } from '../../core/test/scene/nbt-writer';

const TOKEN = 'secret-token-123';
const enc = new TextEncoder();
const json = (v: unknown) => enc.encode(JSON.stringify(v));
function png(): Uint8Array {
  const p = new pngjs.PNG({ width: 2, height: 2 });
  p.data.fill(255);
  return new Uint8Array(pngjs.PNG.sync.write(p));
}
/** A base pack with one block: stone (a full cube). */
function blockPack(): MemoryPack {
  return new MemoryPack('vanilla', new Map([
    ['assets/minecraft/blockstates/stone.json', json({ variants: { '': { model: 'block/stone' } } })],
    ['assets/minecraft/models/block/stone.json', json({ textures: { all: 'block/stone' }, elements: [{ from: [0, 0, 0], to: [16, 16, 16], faces: Object.fromEntries(['down', 'up', 'north', 'south', 'west', 'east'].map((f) => [f, { texture: '#all' }])) }] })],
    ['assets/minecraft/textures/block/stone.png', png()],
  ]), 'vanilla-hash');
}
const floor = schemV3({ size: [2, 1, 1], palette: ['minecraft:air', 'minecraft:stone', 'minecraft:ghost'], data: [1, 2] });

export function setupScenes() {
  const dataDir = mkdtempSync(join(tmpdir(), 'mcr-scn-'));
  const registry = new PackRegistry(blockPack());
  registry.add(packFromUpload('srv', undefined, undefined));
  const scenes = new SceneStore(dataDir);
  const app = buildApp({ registry, scenes, uploads: { store: new UploadStore(dataDir), tokens: new Map([['srv', TOKEN]]), scenes } });
  const put = (name: string, body: Uint8Array, auth = TOKEN) =>
    app.inject({ method: 'PUT', url: `/api/packs/srv/scenes/${name}`, payload: Buffer.from(body), headers: { 'content-type': 'application/octet-stream', authorization: `Bearer ${auth}` } });
  return { app, put, scenes };
}

describe('PUT /api/packs/:id/scenes/:name', () => {
  it('stores a schematic and describes it, warning about unknown blocks', async () => {
    const { put, scenes } = setupScenes();
    const res = await put('spawn', floor);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ name: 'spawn', size: [2, 1, 1], blocks: 2, warnings: ['unknown block minecraft:ghost: not drawn'] });
    expect(scenes.list('srv').map((s) => s.name)).toEqual(['spawn']);
  });

  it('needs the pack token', async () => {
    const { put } = setupScenes();
    expect((await put('spawn', floor, 'nope')).statusCode).toBe(403);
  });

  it('refuses bad names, non-schematics and oversized schematics', async () => {
    const { put } = setupScenes();
    expect((await put('Bad.Name', floor)).json()).toMatchObject({ code: 'BAD_SCENE' });
    const junk = await put('spawn', Uint8Array.from([1, 2, 3]));
    expect(junk.statusCode).toBe(400);
    expect(junk.json()).toMatchObject({ code: 'BAD_SCENE' });
    const big = await put('spawn', schemV3({ size: [300, 1, 1], palette: ['minecraft:air'], data: new Array(300).fill(0) }));
    expect(big.statusCode).toBe(413);
    expect(big.json()).toMatchObject({ code: 'SCENE_TOO_LARGE' });
  });
});
```

`pngjs` is already a server dev dependency.

- [ ] **Step 6: Run it and check it fails**

Run: `cd packages/server && pnpm exec vitest run test/scenes.test.ts`
Expected: FAIL. `buildApp` doesn't know `scenes` (a type error is ignored at runtime) and the route returns 404.

- [ ] **Step 7: Add the wire types.** In `packages/core/src/wire.ts`, extend `ApiError.code` with
  `| 'BAD_SCENE' | 'SCENE_TOO_LARGE' | 'UNKNOWN_SCENE' | 'SCENE_TOO_COMPLEX' | 'SCENE'`, and add:

```ts
/** One entry of GET /api/scenes. */
export interface SceneInfoJson { name: string; size: Vec3; blocks: number }
```

- [ ] **Step 8: Implement the route** in `packages/server/src/uploads.ts`

Add to the imports:

```ts
import { parseSchematic, SchemError, solidBlockCount, unknownBlockWarnings } from '@mcr/core';
import { SCENE_NAME, type SceneStore } from './scene-store';
```

Add to `UploadOptions`:

```ts
  /** Enables PUT /api/packs/:id/scenes/:name (schematic backdrops for the playground). */
  scenes?: SceneStore;
  /** Largest accepted .schem file (default 20 MiB). */
  maxSceneBytes?: number;
```

At the end of `registerUploadRoutes`, after the manifest route, add:

```ts
  const scenes = opts.scenes;
  if (scenes) {
    const maxSceneBytes = opts.maxSceneBytes ?? 20 * 1024 * 1024;
    app.put('/api/packs/:id/scenes/:name', async (req, reply) => {
      try {
        const id = authorize(req);
        const { name } = req.params as { name: string };
        if (!SCENE_NAME.test(name)) throw new UploadError(400, 'BAD_SCENE', 'scene names are lowercase letters, digits, "-" or "_" (at most 64)');
        if (!Buffer.isBuffer(req.body)) throw new UploadError(400, 'BAD_SCENE', 'send the .schem file as application/octet-stream');
        const bytes = new Uint8Array(req.body);
        if (bytes.length > maxSceneBytes) throw new UploadError(413, 'SCENE_TOO_LARGE', `the file is larger than ${maxSceneBytes} bytes`);
        let schem;
        try {
          schem = parseSchematic(bytes);
        } catch (e) {
          if (e instanceof SchemError) throw new UploadError(e.code === 'SCENE_TOO_LARGE' ? 413 : 400, e.code, e.message);
          throw e;
        }
        const info = scenes.save(id, name, bytes, { size: schem.size, blocks: solidBlockCount(schem) });
        return { name, size: info.size, blocks: info.blocks, warnings: unknownBlockWarnings(registry.get(id), schem) };
      } catch (e) {
        return fail(reply, e);
      }
    });
  }
```

The `application/octet-stream` parser registered at the top of `registerUploadRoutes` already accepts bodies up to
`maxPackBytes`, so the explicit size check above is what enforces 20 MiB.

In `packages/server/src/app.ts`, add `scenes?: SceneStore` to `AppOptions`, documented as "Enables
GET /api/scenes and /api/scenes/:name/mesh", import the type from `./scene-store`, and add it to the
destructuring in `buildApp`. The routes come in Task 7.

- [ ] **Step 9: Run the tests and check they pass**

Run: `cd packages/server && pnpm exec vitest run test/scenes.test.ts test/scene-store.test.ts test/upload.test.ts`
Expected: PASS.

- [ ] **Step 10: Commit**

```bash
git add packages/server/src/scene-store.ts packages/server/src/uploads.ts packages/server/src/app.ts packages/server/test/scene-store.test.ts packages/server/test/scenes.test.ts packages/core/src/wire.ts
git commit -m "feat(server): upload schematics as scenes (PUT /api/packs/:id/scenes/:name)"
```

---

### Task 7: Scene list and mesh routes

**Files:**
- Modify: `packages/server/package.json` (add `"@fastify/compress": "^8"`), then run `pnpm install`
- Modify: `packages/server/src/app.ts`, `packages/server/src/wire.ts`, `packages/server/src/main.ts`
- Modify: `packages/core/src/wire.ts` (`SceneMeshJson`)
- Test: `packages/server/test/scenes.test.ts` (extend)

**Interfaces:**
- Consumes: `SceneStore` (Task 6); `buildSceneMesh`, `parseSchematic`, `SceneTooComplexError`, `SceneMesh`
  (Task 5).
- Produces:
  - `GET /api/scenes?pack=` → `{ pack: string; scenes: SceneInfoJson[] }`
  - `GET /api/scenes/:name/mesh?pack=` → `SceneMeshJson`, with an ETag, compressed
  - `@mcr/core/wire`:
    - `SceneBuffersJson { quads: number; position: string; uv: string; color: string }`
    - `SceneMeshJson { size: Vec3; origin: Vec3; atlas: { png: string; width: number; height: number }; groups: { opaque: SceneBuffersJson; translucent: SceneBuffersJson }; warnings: string[] }`
  - `toSceneWire(mesh: SceneMesh): SceneMeshJson` in `packages/server/src/wire.ts`

- [ ] **Step 1: Write the failing tests.** Append to `packages/server/test/scenes.test.ts`:

```ts
import { gunzipSync } from 'node:zlib';
import type { SceneMeshJson } from '@mcr/core/wire';

describe('GET /api/scenes and /api/scenes/:name/mesh', () => {
  it('lists a pack\'s scenes; other packs have none', async () => {
    const { app, put } = setupScenes();
    await put('spawn', floor);
    expect((await app.inject('/api/scenes?pack=srv')).json()).toEqual({ pack: 'srv', scenes: [{ name: 'spawn', size: [2, 1, 1], blocks: 2 }] });
    expect((await app.inject('/api/scenes')).json()).toEqual({ pack: 'vanilla', scenes: [] });
  });

  it('serves the mesh with an ETag (304 when unchanged) that moves when the pack changes', async () => {
    const { app, put } = setupScenes();
    await put('spawn', floor);
    const res = await app.inject('/api/scenes/spawn/mesh?pack=srv');
    expect(res.statusCode).toBe(200);
    const mesh = res.json<SceneMeshJson>();
    expect(mesh.groups.opaque.quads).toBe(6); // one stone; the ghost is not drawn
    expect(Buffer.from(mesh.groups.opaque.position, 'base64').length).toBe(6 * 4 * 3 * 4);
    expect(mesh.warnings).toEqual(['unknown block minecraft:ghost: not drawn']);
    const etag = res.headers.etag as string;
    expect((await app.inject({ url: '/api/scenes/spawn/mesh?pack=srv', headers: { 'if-none-match': etag } })).statusCode).toBe(304);
    // a pack upload moves the pack hash, and with it the ETag
    const { zipSync } = await import('fflate');
    const zip = zipSync({ 'pack.mcmeta': enc.encode('{"pack":{"pack_format":60,"description":"x"}}'), 'assets/x/items/a.json': json({ model: { type: 'minecraft:model', model: 'minecraft:block/stone' } }) });
    await app.inject({ method: 'PUT', url: '/api/packs/srv', payload: Buffer.from(zip), headers: { 'content-type': 'application/zip', authorization: `Bearer ${TOKEN}` } });
    expect((await app.inject('/api/scenes/spawn/mesh?pack=srv')).headers.etag).not.toBe(etag);
  });

  it('compresses the mesh when the client accepts gzip', async () => {
    const { app, put } = setupScenes();
    await put('spawn', floor);
    const res = await app.inject({ url: '/api/scenes/spawn/mesh?pack=srv', headers: { 'accept-encoding': 'gzip' } });
    expect(res.headers['content-encoding']).toBe('gzip');
    expect(JSON.parse(gunzipSync(res.rawPayload).toString()).groups.opaque.quads).toBe(6);
  });

  it('404s an unknown scene with UNKNOWN_SCENE', async () => {
    const { app } = setupScenes();
    const res = await app.inject('/api/scenes/nope/mesh?pack=srv');
    expect(res.statusCode).toBe(404);
    expect(res.json()).toMatchObject({ code: 'UNKNOWN_SCENE' });
  });
});
```

- [ ] **Step 2: Run it and check it fails**

Run: `cd packages/server && pnpm exec vitest run test/scenes.test.ts`
Expected: the new tests FAIL with 404 `NOT_FOUND`.

- [ ] **Step 3: Add the wire types** to `packages/core/src/wire.ts`

```ts
/** One draw group of a scene: base64 little-endian typed arrays, 4 vertices per quad (TL, TR, BR, BL). */
export interface SceneBuffersJson {
  quads: number;
  /** Float32 ×3 per vertex, in blocks, relative to the origin block's centre (the item's centre). */
  position: string;
  /** Float32 ×2 per vertex, atlas UV. */
  uv: string;
  /** Uint8 ×3 per vertex, sRGB colour = tint × face shade. */
  color: string;
}

/** JSON body of GET /api/scenes/:name/mesh. */
export interface SceneMeshJson {
  size: Vec3;
  origin: Vec3;
  atlas: { png: string; width: number; height: number };
  groups: { opaque: SceneBuffersJson; translucent: SceneBuffersJson };
  warnings: string[];
}
```

- [ ] **Step 4: Add `toSceneWire`** to `packages/server/src/wire.ts`

```ts
import type { SceneBuffers, SceneMesh } from '@mcr/core';
import type { SceneBuffersJson, SceneMeshJson } from '@mcr/core/wire';

const typed = (a: Float32Array | Uint8Array) => Buffer.from(a.buffer, a.byteOffset, a.byteLength).toString('base64');
const buffersWire = (b: SceneBuffers): SceneBuffersJson => ({ quads: b.quads, position: typed(b.position), uv: typed(b.uv), color: typed(b.color) });

export function toSceneWire(mesh: SceneMesh): SceneMeshJson {
  return {
    size: mesh.size,
    origin: mesh.origin,
    atlas: { ...mesh.atlas, png: b64(mesh.atlas.png) },
    groups: { opaque: buffersWire(mesh.opaque), translucent: buffersWire(mesh.translucent) },
    warnings: mesh.warnings,
  };
}
```

Merge these imports into the file's existing import lines. `b64` is already defined in this file.

- [ ] **Step 5: Add `@fastify/compress`**

In `packages/server/package.json` `dependencies`, add `"@fastify/compress": "^8"`, then run `pnpm install` at the
repo root. Read `node_modules/@fastify/compress/README.md` ("Per Route options") and confirm that with
`global: false`, a route opts in with the route option `compress: {}`. If the installed version says otherwise,
follow it; the gzip test in Step 1 decides.

- [ ] **Step 6: Implement the routes** in `packages/server/src/app.ts`

Imports:

```ts
import compress from '@fastify/compress';
import { buildSceneMesh, parseSchematic, SceneTooComplexError } from '@mcr/core';
import { toSceneWire } from './wire';
```

Merge these into the existing import lines. Inside `buildApp`, after the `/api/items` route and before the uploads
registration:

```ts
  if (scenes) {
    // scene meshes are large: few kept, bounded by size
    const sceneCache = new LRUCache<string, { etag: string; body: string }>({ max: 16, maxSize: 512 * 1024 * 1024, sizeCalculation: (e) => e.body.length + 1 });
    app.register(compress, { global: false, threshold: 0 }); // threshold 0: even the tests' tiny meshes are compressed

    app.get('/api/scenes', async (req, reply) => {
      const { pack } = resolvePack(req.query as Record<string, unknown>);
      reply.header('cache-control', 'no-store');
      return { pack: pack.id, scenes: scenes.list(pack.id).map(({ name, size, blocks }) => ({ name, size, blocks })) };
    });

    app.get('/api/scenes/:name/mesh', { compress: {} }, async (req, reply) => {
      const { name } = req.params as { name: string };
      const { pack } = resolvePack(req.query as Record<string, unknown>);
      const info = scenes.info(pack.id, name);
      if (!info) return reply.status(404).send({ code: 'UNKNOWN_SCENE', message: `pack "${pack.id}" has no scene "${name}"` });
      const key = canonicalKey({ renderer: rendererVersion, scene: name, file: info.hash, pack: pack.id, hash: pack.hash });
      let entry = sceneCache.get(key);
      if (!entry) {
        let body: string;
        try {
          body = JSON.stringify(toSceneWire(buildSceneMesh(pack, parseSchematic(scenes.read(pack.id, name)!))));
        } catch (e) {
          if (e instanceof SceneTooComplexError) return reply.status(422).send({ code: 'SCENE_TOO_COMPLEX', message: e.message });
          throw e;
        }
        entry = { body, etag: `"${createHash('sha1').update(key).digest('hex').slice(0, 16)}"` };
        sceneCache.set(key, entry);
      }
      reply.header('etag', entry.etag).header('cache-control', REVALIDATE);
      if (req.headers['if-none-match'] === entry.etag) return reply.status(304).send();
      return reply.type('application/json').send(entry.body);
    });
  }
```

If TypeScript rejects `{ compress: {} }` as a route option, the plugin's type augmentation isn't loaded. The
`import compress from '@fastify/compress'` line loads it. Check that the import is at the top of the file.

- [ ] **Step 7: Wire it in** `packages/server/src/main.ts`

```ts
import { SceneStore } from './scene-store';
// …
const scenes = new SceneStore(config.dataDir);
const uploads = uploadTokens.size ? { store, tokens: uploadTokens, scenes } : undefined;
const app = buildApp({ registry, skins, uploads, scenes, rendererVersion: version, viewerDir: existsSync(config.viewerDir) ? config.viewerDir : undefined });
```

This replaces the existing `uploads` and `app` lines.

- [ ] **Step 8: Run the server tests and typecheck**

Run: `cd packages/server && pnpm exec vitest run`
Expected: PASS (all server tests).

Run: `pnpm -r exec tsc --noEmit -p .`
Expected: no errors.

- [ ] **Step 9: Commit**

```bash
git add packages/server packages/core/src/wire.ts pnpm-lock.yaml
git commit -m "feat(server): list scenes and serve their meshes (ETag, gzip)"
```

---

### Task 8: Viewer — decode a scene and draw it behind the item

**Files:**
- Create: `packages/viewer/src/scene/texture.ts` (move `loadTexture` out of `view.ts` as `loadAtlasTexture`)
- Create: `packages/viewer/src/scene/scene-backdrop.ts`
- Modify: `packages/viewer/src/scene/view.ts`
- Test: `packages/viewer/test/scene-backdrop.test.ts`

**Interfaces:**
- Consumes: `SceneMeshJson`, `SceneBuffersJson` (Task 7).
- Produces:
  - `loadAtlasTexture(base64: string): Promise<THREE.Texture>`
  - `sceneGeometry(b: SceneBuffersJson): THREE.BufferGeometry`
  - `buildSceneObject(mesh: SceneMeshJson, atlas: THREE.Texture): THREE.Group`, whose children are named `scene-opaque`
    and `scene-translucent`
  - `ItemView.setScene(obj: THREE.Object3D | null): void`

- [ ] **Step 1: Write the failing test** `packages/viewer/test/scene-backdrop.test.ts`

```ts
import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { buildSceneObject, sceneGeometry } from '../src/scene/scene-backdrop';
import type { SceneBuffersJson, SceneMeshJson } from '@mcr/core/wire';

const b64 = (a: Float32Array | Uint8Array) => Buffer.from(a.buffer, a.byteOffset, a.byteLength).toString('base64');
/** One quad: the up face of the origin block. */
const oneQuad = (): SceneBuffersJson => ({
  quads: 1,
  position: b64(Float32Array.from([-0.5, 0.5, -0.5, 0.5, 0.5, -0.5, 0.5, 0.5, 0.5, -0.5, 0.5, 0.5])),
  uv: b64(Float32Array.from([0, 0, 1, 0, 1, 1, 0, 1])),
  color: b64(Uint8Array.from([255, 255, 255, 255, 255, 255, 255, 255, 255, 128, 128, 128])),
});
const empty: SceneBuffersJson = { quads: 0, position: '', uv: '', color: '' };

describe('sceneGeometry', () => {
  it('decodes positions and UVs, adds two triangles per quad, and turns sRGB colours linear', () => {
    const g = sceneGeometry(oneQuad());
    expect(g.getAttribute('position').count).toBe(4);
    expect(Array.from(g.getAttribute('position').array.slice(0, 3))).toEqual([-0.5, 0.5, -0.5]);
    expect(Array.from(g.getIndex()!.array)).toEqual([0, 3, 2, 0, 2, 1]);
    const c = g.getAttribute('color');
    expect(c.getX(0)).toBeCloseTo(1);
    expect(c.getX(3)).toBeCloseTo(new THREE.Color().setRGB(128 / 255, 0, 0, THREE.SRGBColorSpace).r);
  });
});

describe('buildSceneObject', () => {
  it('makes one unlit mesh per non-empty group, the translucent one after and without depth writes', () => {
    const mesh: SceneMeshJson = { size: [1, 1, 1], origin: [0, 0, 0], atlas: { png: '', width: 1, height: 1 }, groups: { opaque: oneQuad(), translucent: oneQuad() }, warnings: [] };
    const group = buildSceneObject(mesh, new THREE.Texture());
    const [opaque, translucent] = group.children as THREE.Mesh[];
    expect(opaque.name).toBe('scene-opaque');
    expect(opaque.material).toBeInstanceOf(THREE.MeshBasicMaterial);
    expect(translucent.name).toBe('scene-translucent');
    expect((translucent.material as THREE.Material).depthWrite).toBe(false);
    expect(translucent.renderOrder).toBe(1);
    const onlyOpaque = buildSceneObject({ ...mesh, groups: { opaque: oneQuad(), translucent: empty } }, new THREE.Texture());
    expect(onlyOpaque.children).toHaveLength(1);
  });
});
```

- [ ] **Step 2: Run it and check it fails**

Run: `cd packages/viewer && pnpm exec vitest run test/scene-backdrop.test.ts`
Expected: FAIL, cannot resolve `../src/scene/scene-backdrop`.

- [ ] **Step 3: Move the texture loader.** Create `packages/viewer/src/scene/texture.ts` with the body of
  `loadTexture` from `view.ts`, renamed:

```ts
import * as THREE from 'three';

/** A base64 PNG atlas as a pixel-exact texture (nearest filtering, no mipmaps, no flip, sRGB). */
export async function loadAtlasTexture(base64: string): Promise<THREE.Texture> {
  const texture = await new THREE.TextureLoader().loadAsync(`data:image/png;base64,${base64}`);
  texture.magFilter = THREE.NearestFilter;
  texture.minFilter = THREE.NearestFilter;
  texture.generateMipmaps = false;
  texture.flipY = false;
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}
```

In `view.ts`, delete the local `loadTexture` function, add `import { loadAtlasTexture } from './texture';`, and
replace each `loadTexture(` call with `loadAtlasTexture(`.

- [ ] **Step 4: Implement** `packages/viewer/src/scene/scene-backdrop.ts`

```ts
import * as THREE from 'three';
import type { SceneBuffersJson, SceneMeshJson } from '@mcr/core/wire';

function bytesOf(b64: string): Uint8Array {
  const s = atob(b64);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

/** sRGB byte → linear float, as three.js expects vertex colours. */
const LINEAR = Array.from({ length: 256 }, (_, v) => new THREE.Color().setRGB(v / 255, 0, 0, THREE.SRGBColorSpace).r);

/** One draw group of a scene as geometry: 4 vertices per quad (TL, TR, BR, BL), two CCW triangles each. */
export function sceneGeometry(b: SceneBuffersJson): THREE.BufferGeometry {
  const position = new Float32Array(bytesOf(b.position).buffer);
  const uv = new Float32Array(bytesOf(b.uv).buffer);
  const srgb = bytesOf(b.color);
  const color = new Float32Array(srgb.length);
  for (let i = 0; i < srgb.length; i++) color[i] = LINEAR[srgb[i]];
  const index = new Uint32Array(b.quads * 6);
  for (let q = 0; q < b.quads; q++) {
    const v = q * 4;
    index.set([v, v + 3, v + 2, v, v + 2, v + 1], q * 6);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(position, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  g.setAttribute('color', new THREE.BufferAttribute(color, 3));
  g.setIndex(new THREE.BufferAttribute(index, 1));
  g.computeBoundingSphere();
  return g;
}

/**
 * The scene as unlit meshes: face shading is baked into the vertex colours, so the item's lights must not touch it.
 * Translucent faces are drawn after the rest without writing depth, like the game's translucent layer.
 */
export function buildSceneObject(mesh: SceneMeshJson, atlas: THREE.Texture): THREE.Group {
  const group = new THREE.Group();
  for (const translucent of [false, true]) {
    const buffers = translucent ? mesh.groups.translucent : mesh.groups.opaque;
    if (buffers.quads === 0) continue;
    const material = new THREE.MeshBasicMaterial({ map: atlas, vertexColors: true, alphaTest: 0.1, ...(translucent ? { transparent: true, depthWrite: false } : {}) });
    const m = new THREE.Mesh(sceneGeometry(buffers), material);
    m.name = translucent ? 'scene-translucent' : 'scene-opaque';
    m.renderOrder = translucent ? 1 : 0;
    group.add(m);
  }
  return group;
}
```

- [ ] **Step 5: Run the test and check it passes**

Run: `cd packages/viewer && pnpm exec vitest run test/scene-backdrop.test.ts`
Expected: PASS.

- [ ] **Step 6: Two-pass rendering** in `packages/viewer/src/scene/view.ts`

Add the fields:

```ts
  /** The schematic backdrop: its own scene and camera (a far plane fitted to it), drawn before the item. */
  private readonly backdrop = new THREE.Scene();
  private readonly backdropCamera = new THREE.PerspectiveCamera();
  private backdropObject: THREE.Object3D | null = null;
  private backdropFar: number = CAMERA.far;
```

Add the methods. Put `setScene` next to `clear()` and `renderFrame` next to `resize()`:

```ts
  /** Shows a scene backdrop behind the item (null removes it); the previous one is disposed. */
  setScene(obj: THREE.Object3D | null): void {
    if (this.backdropObject) {
      this.backdrop.remove(this.backdropObject);
      disposeObject(this.backdropObject);
    }
    this.backdropObject = obj;
    if (obj) {
      this.backdrop.add(obj);
      const sphere = new THREE.Box3().setFromObject(obj).getBoundingSphere(new THREE.Sphere());
      this.backdropFar = sphere.center.length() + sphere.radius + CAMERA.maxDistance + 1;
    }
  }

  /**
   * The backdrop first, with its own far plane, then (depth cleared) the item exactly as before: the item keeps its
   * depth range (see render-config.ts) and is never hidden inside the build. Both share the camera's position,
   * orbit and view offset.
   */
  private renderFrame(): void {
    if (!this.backdropObject) {
      this.renderer.autoClear = true;
      this.renderer.render(this.scene, this.camera);
      return;
    }
    this.renderer.autoClear = false;
    this.renderer.clear();
    this.backdropCamera.copy(this.camera);
    this.backdropCamera.far = this.backdropFar;
    this.backdropCamera.updateProjectionMatrix();
    this.renderer.render(this.backdrop, this.backdropCamera);
    this.renderer.clearDepth();
    this.renderer.render(this.scene, this.camera);
  }
```

Replace both `this.renderer.render(this.scene, this.camera);` lines (the animation loop in the constructor and
`screenshot`) with `this.renderFrame();`. In `dispose()`, call `this.setScene(null);` before the renderer is
disposed.

- [ ] **Step 7: Run the viewer tests and typecheck**

Run: `cd packages/viewer && pnpm exec vitest run`
Expected: PASS.

Run: `pnpm -r exec tsc --noEmit -p .`
Expected: no errors.

- [ ] **Step 8: Commit**

```bash
git add packages/viewer/src/scene packages/viewer/test/scene-backdrop.test.ts
git commit -m "feat(viewer): draw a scene backdrop behind the item in its own pass"
```

---

### Task 9: `mcr:scene` message and the playground's Scene dropdown

**Files:**
- Modify: `packages/viewer/src/embed/protocol.ts`, `packages/viewer/src/embed/main.ts`
- Create: `packages/viewer/src/api/scene-picker.ts`
- Modify: `packages/viewer/src/api/embed-url.ts` (`PlaygroundState.scene`), `packages/viewer/src/api/main.ts`,
  `packages/viewer/api/index.html`, `packages/viewer/src/api/style.css`
- Test: `packages/viewer/test/scene-picker.test.ts`

**Interfaces:**
- Consumes: `buildSceneObject`, `loadAtlasTexture`, `ItemView.setScene` (Task 8); `GET /api/scenes`,
  `GET /api/scenes/:name/mesh` (Task 7).
- Produces:
  - inbound message `{ type: 'mcr:scene'; pack: string; name: string | null }`
  - `sceneChoice(scenes: { name: string }[], current: string | null): { names: string[]; selected: string | null }`
  - `PlaygroundState.scene: string | null` (default `null`), not part of `embedUrl`
  - DOM: `#scene-pick` (label, hidden when the pack has no scenes) containing `#scene-select`

- [ ] **Step 1: Write the failing test** `packages/viewer/test/scene-picker.test.ts`

```ts
import { describe, it, expect } from 'vitest';
import { sceneChoice } from '../src/api/scene-picker';
import { embedUrl, initialState } from '../src/api/embed-url';

describe('sceneChoice', () => {
  it('keeps the selection while the scene exists, falls back to none when it is gone', () => {
    expect(sceneChoice([{ name: 'arena' }, { name: 'spawn' }], 'spawn')).toEqual({ names: ['arena', 'spawn'], selected: 'spawn' });
    expect(sceneChoice([{ name: 'arena' }], 'spawn')).toEqual({ names: ['arena'], selected: null });
    expect(sceneChoice([], null)).toEqual({ names: [], selected: null });
  });
});

describe('the scene stays out of embed links', () => {
  it('embedUrl ignores state.scene', () => {
    const s = { ...initialState(), scene: 'spawn' };
    expect(embedUrl('http://x', s)).not.toContain('scene');
  });
});
```

- [ ] **Step 2: Run it and check it fails**

Run: `cd packages/viewer && pnpm exec vitest run test/scene-picker.test.ts`
Expected: FAIL, cannot resolve `../src/api/scene-picker`.

- [ ] **Step 3: Implement the pure helper and the state field**

`packages/viewer/src/api/scene-picker.ts`:

```ts
/** What the Scene dropdown shows: the pack's scenes and the selection (none once the selected scene is gone). */
export function sceneChoice(scenes: { name: string }[], current: string | null): { names: string[]; selected: string | null } {
  const names = scenes.map((s) => s.name);
  return { names, selected: current !== null && names.includes(current) ? current : null };
}
```

In `packages/viewer/src/api/embed-url.ts`, add this to `PlaygroundState`:

```ts
  /** The schematic drawn behind the preview (playground only: sent to the embed as mcr:scene, never in links). */
  scene: string | null;
```

and `scene: null,` to `initialState()`.

- [ ] **Step 4: Run the test and check it passes**

Run: `cd packages/viewer && pnpm exec vitest run test/scene-picker.test.ts`
Expected: PASS.

- [ ] **Step 5: The embed side**

`packages/viewer/src/embed/protocol.ts`: add `| { type: 'mcr:scene'; pack: string; name: string | null }` to
`InboundMessage` and `'mcr:scene'` to `INBOUND`.

`packages/viewer/src/embed/main.ts`: add these imports:

```ts
import type { SceneMeshJson } from '@mcr/core/wire';
import { buildSceneObject } from '../scene/scene-backdrop';
import { loadAtlasTexture } from '../scene/texture';
import { disposeObject } from '../scene/dispose';
```

then, after `load()`:

```ts
let sceneToken = 0;

/** Draws a scene behind the item (from this server only), or removes it. Failures leave the item as it is. */
async function loadScene(pack: string, name: string | null): Promise<void> {
  const token = ++sceneToken;
  if (!name) return view.setScene(null);
  try {
    const q = new URLSearchParams();
    if (pack !== 'vanilla') q.set('pack', pack);
    const res = await fetch(`/api/scenes/${encodeURIComponent(name)}/mesh?${q}`);
    if (token !== sceneToken) return;
    if (!res.ok) {
      const err = (await res.json().catch(() => ({ message: res.statusText }))) as { message: string };
      if (token === sceneToken) post({ type: 'mcr:error', code: 'SCENE', message: err.message });
      return;
    }
    const mesh = (await res.json()) as SceneMeshJson;
    const obj = buildSceneObject(mesh, await loadAtlasTexture(mesh.atlas.png));
    if (token !== sceneToken) return disposeObject(obj);
    view.setScene(obj);
  } catch (e) {
    if (token === sceneToken) post({ type: 'mcr:error', code: 'SCENE', message: (e as Error).message });
  }
}
```

and in the message `switch`:

```ts
    case 'mcr:scene':
      void loadScene(typeof msg.pack === 'string' ? msg.pack : 'vanilla', typeof msg.name === 'string' ? msg.name : null);
      break;
```

- [ ] **Step 6: The playground side**

`packages/viewer/api/index.html`: right after the closing `</div>` of `.swatches`, add:

```html
        <label class="scene-pick" id="scene-pick" hidden>Scene
          <select id="scene-select"><option value="">None</option></select>
        </label>
```

`packages/viewer/src/api/style.css`: add next to the `.swatches` rules:

```css
.scene-pick { display: inline-flex; align-items: center; gap: 6px; }
.scene-pick[hidden] { display: none; }
```

`packages/viewer/src/api/main.ts`:
- Add `import { sceneChoice } from './scene-picker';`.
- Right after the `$('download')` listener (where `send` is defined), add:

```ts
// ---------- scene backdrop (uploaded schematics; playground only) ----------
function sendScene(): void {
  send({ type: 'mcr:scene', pack: state.pack.id, name: state.scene });
}

/** Fills the Scene dropdown with the pack's scenes; a selection the pack no longer has falls back to none. */
async function loadScenes(): Promise<void> {
  let list: { name: string }[] = [];
  try {
    const res = await fetch(`/api/scenes?${packQuery(state)}`);
    if (res.ok) list = ((await res.json()) as { scenes: { name: string }[] }).scenes;
  } catch {
    // no scenes
  }
  const { names, selected } = sceneChoice(list, state.scene);
  const select = $<HTMLSelectElement>('scene-select');
  select.replaceChildren(new Option('None', ''), ...names.map((n) => new Option(n, n)));
  select.value = selected ?? '';
  $('scene-pick').hidden = names.length === 0;
  if (selected !== state.scene) {
    state.scene = selected;
    sendScene();
  }
}

$('scene-select').addEventListener('change', () => {
  state.scene = $<HTMLSelectElement>('scene-select').value || null;
  sendScene();
});
```

- In the `pack-select` `input` listener, after `void loadItems(true);`, add `void loadScenes();`.
- In `init()`, after `await loadItems(…);`, add `await loadScenes();`.
- In the "events from the embed" listener, after the `event.source` check, add:
  `if (data.type === 'mcr:ready') sendScene();`. The iframe reloads whenever its URL changes, which loses its
  scene.

- [ ] **Step 7: Run the viewer tests, typecheck and build**

Run: `cd packages/viewer && pnpm exec vitest run`
Expected: PASS.

Run: `pnpm -r exec tsc --noEmit -p . && pnpm build`
Expected: no errors; the build succeeds.

- [ ] **Step 8: Commit**

```bash
git add packages/viewer
git commit -m "feat(viewer): Scene dropdown in the playground, sent to the embed as mcr:scene"
```

---

### Task 10: End-to-end — pick an uploaded scene and see it

**Files:**
- Modify: `e2e/playground.spec.ts`

**Interfaces:**
- Consumes: `schemV3` (Task 2); upload route (Task 6); `#scene-pick`, `#scene-select`, the `mcr:scene` message
  (Task 9). The `uploads` pack and token `e2e-upload-token` come from `e2e/packs.json` and `playwright.config.ts`.

- [ ] **Step 1: Write the failing e2e test.** Append to `e2e/playground.spec.ts`. Add `type Page` to its
  `@playwright/test` import.

```ts
/** Grey, opaque pixels in the embed's WebGL canvas (stone is grey; the playground's backdrops are CSS, not in it). */
async function embedGreyPixels(page: Page): Promise<number> {
  const frame = page.frames().find((f) => f.url().includes('/embed/'));
  if (!frame) return 0;
  return frame.evaluate(() => {
    const src = document.getElementById('view') as HTMLCanvasElement;
    const c = document.createElement('canvas');
    c.width = src.width;
    c.height = src.height;
    const ctx = c.getContext('2d')!;
    ctx.drawImage(src, 0, 0);
    const d = ctx.getImageData(0, 0, c.width, c.height).data;
    let grey = 0;
    for (let i = 0; i < d.length; i += 4) {
      const [r, g, b, a] = [d[i], d[i + 1], d[i + 2], d[i + 3]];
      if (a > 200 && Math.abs(r - g) < 14 && Math.abs(g - b) < 14 && r > 60 && r < 180) grey++;
    }
    return grey;
  });
}

test('an uploaded schematic is drawn behind the item when picked as the scene', async ({ page, request }) => {
  const { schemV3 } = await import('../packages/core/test/scene/nbt-writer');
  // a 9×9 stone floor directly under the item: the origin is the middle cell of the empty top layer
  const data = Array.from({ length: 9 * 2 * 9 }, (_, i) => (i < 81 ? 1 : 0));
  const schem = schemV3({ size: [9, 2, 9], palette: ['minecraft:air', 'minecraft:stone'], data, offset: [-4, -1, -4] });
  const res = await request.put('/api/packs/uploads/scenes/floor', {
    data: Buffer.from(schem),
    headers: { authorization: 'Bearer e2e-upload-token', 'content-type': 'application/octet-stream' },
  });
  expect(res.status()).toBe(200);
  expect(await res.json()).toMatchObject({ name: 'floor', size: [9, 2, 9], blocks: 81, warnings: [] });

  await page.goto('/api?pack=uploads');
  await expect(page.locator('#scene-pick')).toBeVisible();
  await expect(page.locator('#log')).toContainText('mcr:loaded', { timeout: 30_000 });
  const before = await embedGreyPixels(page);
  await page.selectOption('#scene-select', 'floor');
  await expect.poll(() => embedGreyPixels(page), { timeout: 30_000 }).toBeGreaterThan(before + 1000);
});
```

- [ ] **Step 2: Run it**

Run: `pnpm e2e -- --grep "uploaded schematic"`
Expected: PASS in chromium and firefox. If it fails, check before changing anything:
1. The upload's status and body.
2. The `#log` panel for `mcr:error` with code `SCENE`.
3. A Playwright screenshot of `#frame`.

Then use superpowers:systematic-debugging to find the root cause.

- [ ] **Step 3: Run the whole e2e suite** (existing tests must not regress)

Run: `pnpm e2e`
Expected: PASS.

- [ ] **Step 4: Commit**

```bash
git add e2e/playground.spec.ts
git commit -m "test(e2e): an uploaded scene shows up behind the item"
```

---

### Task 11: Plugin — `SceneUploader` (with the retry loop shared)

**Files:**
- Modify: `plugins/itemembed/src/main/kotlin/lt/tomexas/itemembed/core/Uploader.kt`
- Create: `plugins/itemembed/src/main/kotlin/lt/tomexas/itemembed/core/SceneUploader.kt`
- Test: `plugins/itemembed/src/test/kotlin/lt/tomexas/itemembed/core/SceneUploaderTest.kt`

**Interfaces:**
- Produces:
  - `internal fun sendWithRetries(http: HttpClient, request: HttpRequest, sleep: (Long) -> Unit, retryDelaysMs: List<Long>): UploadOutcome`
  - `class SceneUploader(apiUrl, packId, token, http, sleep, retryDelaysMs)` with
    `upload(name: String, schem: ByteArray): UploadOutcome` and `list(): List<String>?`
  - `fun describeSceneReply(body: String): String`, for example `"9×2×9, 81 blocks"` plus `"; <warning>"` for each
    warning

- [ ] **Step 1: Write the failing test** `SceneUploaderTest.kt`

```kotlin
package lt.tomexas.itemembed.core

import com.sun.net.httpserver.HttpServer
import java.net.InetSocketAddress
import java.util.concurrent.CopyOnWriteArrayList
import kotlin.test.AfterTest
import kotlin.test.Test
import kotlin.test.assertContentEquals
import kotlin.test.assertEquals
import kotlin.test.assertIs
import kotlin.test.assertNull

class SceneUploaderTest {
    private data class Seen(val method: String, val path: String, val query: String?, val auth: String?, val contentType: String?, val body: ByteArray)

    private val seen = CopyOnWriteArrayList<Seen>()
    private val statuses = ArrayDeque<Int>()
    private val server = HttpServer.create(InetSocketAddress("127.0.0.1", 0), 0).apply {
        createContext("/") { ex ->
            seen += Seen(ex.requestMethod, ex.requestURI.path, ex.requestURI.query, ex.requestHeaders.getFirst("Authorization"), ex.requestHeaders.getFirst("Content-Type"), ex.requestBody.readAllBytes())
            val status = statuses.removeFirstOrNull() ?: 200
            val body = when {
                status != 200 -> "{\"code\":\"BAD_SCENE\",\"message\":\"reason $status\"}"
                ex.requestMethod == "GET" -> "{\"pack\":\"nexo\",\"scenes\":[{\"name\":\"arena\",\"size\":[1,1,1],\"blocks\":1},{\"name\":\"spawn\",\"size\":[9,2,9],\"blocks\":81}]}"
                else -> "{\"name\":\"spawn\",\"size\":[9,2,9],\"blocks\":81,\"warnings\":[\"unknown block nexo:x: not drawn\"]}"
            }
            ex.sendResponseHeaders(status, body.length.toLong())
            ex.responseBody.use { it.write(body.toByteArray()) }
        }
        start()
    }
    private val api = "http://127.0.0.1:${server.address.port}"
    private val sleeps = mutableListOf<Long>()
    private fun uploader() = SceneUploader(api, "nexo", "tok-123", sleep = { sleeps += it })

    @AfterTest
    fun stop() = server.stop(0)

    @Test
    fun `PUTs the schematic bytes with the bearer token`() {
        val outcome = uploader().upload("spawn", byteArrayOf(1, 2, 3))
        assertIs<UploadOutcome.Ok>(outcome)
        val req = seen.single()
        assertEquals("PUT", req.method)
        assertEquals("/api/packs/nexo/scenes/spawn", req.path)
        assertEquals("Bearer tok-123", req.auth)
        assertEquals("application/octet-stream", req.contentType)
        assertContentEquals(byteArrayOf(1, 2, 3), req.body)
        assertEquals("9×2×9, 81 blocks; unknown block nexo:x: not drawn", describeSceneReply(outcome.body))
    }

    @Test
    fun `refusals are not retried, server errors are`() {
        statuses.addLast(400)
        val refused = uploader().upload("spawn", byteArrayOf(1))
        assertIs<UploadOutcome.Rejected>(refused)
        assertEquals("reason 400", refused.message)
        seen.clear()
        statuses.addAll(listOf(500, 500))
        assertIs<UploadOutcome.Ok>(uploader().upload("spawn", byteArrayOf(1)))
        assertEquals(3, seen.size)
        assertEquals(listOf(5_000L, 30_000L), sleeps)
    }

    @Test
    fun `lists the pack's scenes, null when the API cannot be reached`() {
        assertEquals(listOf("arena", "spawn"), uploader().list())
        assertEquals("pack=nexo", seen.single().query)
        assertNull(SceneUploader("http://127.0.0.1:1", "nexo", "tok-123").list()) // nothing listens on port 1
    }
}
```

- [ ] **Step 2: Run it and check it fails**

Run: `cd plugins/itemembed && ./gradlew test --tests '*SceneUploaderTest*'`
Expected: FAIL, compilation error (unresolved `SceneUploader`).

- [ ] **Step 3: Extract the retry loop** in `Uploader.kt`. Add above `class Uploader`:

```kotlin
/**
 * Sends `request`, retrying connection errors and 5xx answers after each of `retryDelaysMs`. 4xx answers are final:
 * retrying a refusal would not help.
 */
internal fun sendWithRetries(http: HttpClient, request: HttpRequest, sleep: (Long) -> Unit, retryDelaysMs: List<Long>): UploadOutcome {
    var lastFailure = ""
    for (attempt in 0..retryDelaysMs.size) {
        if (attempt > 0) sleep(retryDelaysMs[attempt - 1])
        try {
            val res = http.send(request, HttpResponse.BodyHandlers.ofString())
            when (res.statusCode()) {
                200 -> return UploadOutcome.Ok(res.body())
                in 400..499 -> return UploadOutcome.Rejected(res.statusCode(), apiMessage(res.body()))
                else -> lastFailure = "the API answered ${res.statusCode()}: ${apiMessage(res.body())}"
            }
        } catch (e: Exception) {
            // never include the request (it carries the token); the exception type and message are enough
            lastFailure = "${e.javaClass.simpleName}: ${e.message ?: "no details"}"
        }
    }
    return UploadOutcome.Failed(lastFailure)
}
```

In `Uploader.upload`, replace everything from `var lastFailure = ""` to the end of the function with:

```kotlin
        return sendWithRetries(http, request, sleep, retryDelaysMs)
```

- [ ] **Step 4: Implement** `SceneUploader.kt`

```kotlin
package lt.tomexas.itemembed.core

import java.net.URI
import java.net.URLEncoder
import java.net.http.HttpClient
import java.net.http.HttpRequest
import java.net.http.HttpResponse
import java.time.Duration

/**
 * Uploads WorldEdit/FAWE schematics as playground scenes (PUT /api/packs/{packId}/scenes/{name}) and lists them.
 * Blocking: call it off the main thread. Retries like [Uploader].
 */
class SceneUploader(
    apiUrl: String,
    private val packId: String,
    private val token: String,
    private val http: HttpClient = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(10)).build(),
    private val sleep: (Long) -> Unit = Thread::sleep,
    private val retryDelaysMs: List<Long> = listOf(5_000, 30_000, 120_000),
) {
    private val base = apiUrl.trimEnd('/')

    fun upload(name: String, schem: ByteArray): UploadOutcome {
        require(SchematicFiles.NAME.matches(name)) { "bad scene name \"$name\"" }
        val request = HttpRequest.newBuilder(URI.create("$base/api/packs/$packId/scenes/$name"))
            .timeout(Duration.ofMinutes(2))
            .header("Authorization", "Bearer $token")
            .header("Content-Type", "application/octet-stream")
            .PUT(HttpRequest.BodyPublishers.ofByteArray(schem))
            .build()
        return sendWithRetries(http, request, sleep, retryDelaysMs)
    }

    /** The pack's scene names, or null when the API cannot be reached or refuses. */
    fun list(): List<String>? = try {
        val request = HttpRequest.newBuilder(URI.create("$base/api/scenes?pack=${URLEncoder.encode(packId, Charsets.UTF_8)}"))
            .timeout(Duration.ofSeconds(15))
            .GET()
            .build()
        val res = http.send(request, HttpResponse.BodyHandlers.ofString())
        if (res.statusCode() != 200) null
        else Regex("\"name\"\\s*:\\s*\"([^\"]+)\"").findAll(res.body()).map { it.groupValues[1] }.toList()
    } catch (_: Exception) {
        null
    }
}

/** "9×2×9, 81 blocks" from an upload reply, each warning appended after "; ". */
fun describeSceneReply(body: String): String {
    val size = Regex("\"size\"\\s*:\\s*\\[\\s*(\\d+)\\s*,\\s*(\\d+)\\s*,\\s*(\\d+)\\s*]").find(body)?.groupValues?.drop(1)?.joinToString("×")
    val blocks = Regex("\"blocks\"\\s*:\\s*(\\d+)").find(body)?.groupValues?.get(1)
    val warnings = Regex("\"warnings\"\\s*:\\s*\\[(.*?)]").find(body)?.groupValues?.get(1)
        ?.let { list -> Regex("\"((?:\\\\.|[^\"\\\\])*)\"").findAll(list).map { it.groupValues[1] }.toList() }
        .orEmpty()
    return (listOf("${size ?: "?"}, ${blocks ?: "?"} blocks") + warnings).joinToString("; ")
}
```

`SchematicFiles.NAME` comes in Task 12. Until then, so this task compiles on its own, create
`SchematicFiles.kt` with only:

```kotlin
package lt.tomexas.itemembed.core

object SchematicFiles {
    /** Scene names the API accepts (and the .schem file names the plugin offers). */
    val NAME = Regex("^[a-z0-9][a-z0-9_-]{0,63}$")
}
```

- [ ] **Step 5: Run the plugin tests**

Run: `cd plugins/itemembed && ./gradlew test`
Expected: PASS (`UploaderTest` still passes, `SceneUploaderTest` passes).

- [ ] **Step 6: Commit**

```bash
git add plugins/itemembed/src
git commit -m "feat(plugin): SceneUploader uploads and lists schematic scenes"
```

---

### Task 12: Plugin — find schematics, `scene-dir`, `/itemembed scene …`

**Files:**
- Modify: `plugins/itemembed/src/main/kotlin/lt/tomexas/itemembed/core/SchematicFiles.kt`
- Modify: `plugins/itemembed/src/main/kotlin/lt/tomexas/itemembed/config/ItemEmbedConfig.kt`
- Modify: `plugins/itemembed/src/main/kotlin/lt/tomexas/itemembed/command/ItemEmbedCommand.kt`
- Modify: `plugins/itemembed/src/main/kotlin/lt/tomexas/itemembed/ItemEmbedPlugin.kt`
- Modify: `plugins/itemembed/src/main/resources/plugin.yml`, `plugins/itemembed/src/main/resources/config.yml`
- Test: `plugins/itemembed/src/test/kotlin/lt/tomexas/itemembed/core/SchematicFilesTest.kt`,
  `plugins/itemembed/src/test/kotlin/lt/tomexas/itemembed/config/ItemEmbedConfigTest.kt`

**Interfaces:**
- Consumes: `SceneUploader`, `describeSceneReply`, `UploadOutcome` (Task 11).
- Produces:
  - `SchematicFiles.dirs(pluginsDir: File, sceneDir: String?): List<File>`
  - `SchematicFiles.find(name: String, dirs: List<File>): File?`
  - `SchematicFiles.names(dirs: List<File>): List<String>`
  - `ItemEmbedConfig.sceneDir: String?`
  - the `/itemembed scene upload <name>` and `/itemembed scene list` commands

- [ ] **Step 1: Write the failing tests**

`SchematicFilesTest.kt`:

```kotlin
package lt.tomexas.itemembed.core

import java.io.File
import kotlin.io.path.createTempDirectory
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull

class SchematicFilesTest {
    private val server = createTempDirectory("ie-server").toFile()
    private val plugins = File(server, "plugins").apply { mkdirs() }
    private fun schem(dir: String, name: String) = File(server, dir).apply { mkdirs() }.resolve(name).apply { writeBytes(byteArrayOf(1)) }

    @Test
    fun `searches FAWE, then WorldEdit, then scene-dir (relative to the server folder)`() {
        val dirs = SchematicFiles.dirs(plugins, "builds")
        assertEquals(listOf(File(plugins, "FastAsyncWorldEdit/schematics"), File(plugins, "WorldEdit/schematics"), File(server, "builds")), dirs)
        schem("plugins/WorldEdit/schematics", "spawn.schem")
        val fawe = schem("plugins/FastAsyncWorldEdit/schematics", "spawn.schem")
        schem("builds", "arena.schem")
        assertEquals(fawe, SchematicFiles.find("spawn", dirs))
        assertEquals(File(server, "builds/arena.schem"), SchematicFiles.find("arena", dirs))
        assertNull(SchematicFiles.find("nope", dirs))
    }

    @Test
    fun `offers only valid names, each once, sorted, and never resolves bad names`() {
        val dirs = SchematicFiles.dirs(plugins, null)
        schem("plugins/WorldEdit/schematics", "b.schem")
        schem("plugins/WorldEdit/schematics", "Upper.schem")
        schem("plugins/WorldEdit/schematics", "notes.txt")
        schem("plugins/FastAsyncWorldEdit/schematics", "b.schem")
        schem("plugins/FastAsyncWorldEdit/schematics", "a.schem")
        assertEquals(listOf("a", "b"), SchematicFiles.names(dirs))
        assertNull(SchematicFiles.find("../b", dirs))
    }
}
```

Append to `ItemEmbedConfigTest.kt`, inside the class:

```kotlin
    @Test
    fun `scene-dir is optional; blank means none`() {
        assertEquals(null, ItemEmbedConfig.parse(mapOf("upload-token" to "t"), emptyMap()).sceneDir)
        assertEquals(null, ItemEmbedConfig.parse(mapOf("upload-token" to "t", "scene-dir" to "  "), emptyMap()).sceneDir)
        assertEquals("builds", ItemEmbedConfig.parse(mapOf("upload-token" to "t", "scene-dir" to "builds"), emptyMap()).sceneDir)
    }
```

Add `import kotlin.test.assertEquals` if that file lacks it.

- [ ] **Step 2: Run them and check they fail**

Run: `cd plugins/itemembed && ./gradlew test --tests '*SchematicFilesTest*' --tests '*ItemEmbedConfigTest*'`
Expected: FAIL, unresolved `dirs`, `find`, `names` and `sceneDir`.

- [ ] **Step 3: Implement** `SchematicFiles.kt` (replace the file)

```kotlin
package lt.tomexas.itemembed.core

import java.io.File

/** Where schematics saved with //schem save live, and finding them by scene name. */
object SchematicFiles {
    /** Scene names the API accepts (and the .schem file names the plugin offers). */
    val NAME = Regex("^[a-z0-9][a-z0-9_-]{0,63}$")

    /** FAWE's folder, then WorldEdit's, then `scene-dir` (relative to the server folder unless absolute). */
    fun dirs(pluginsDir: File, sceneDir: String?): List<File> = listOfNotNull(
        File(pluginsDir, "FastAsyncWorldEdit/schematics"),
        File(pluginsDir, "WorldEdit/schematics"),
        sceneDir?.let { File(it).takeIf(File::isAbsolute) ?: File(pluginsDir.absoluteFile.parentFile, it) },
    )

    /** The first `<name>.schem` in `dirs`, or null (also for names the API would refuse). */
    fun find(name: String, dirs: List<File>): File? =
        if (!NAME.matches(name)) null else dirs.map { File(it, "$name.schem") }.firstOrNull(File::isFile)

    /** Every uploadable scene name in `dirs`, once each, sorted. */
    fun names(dirs: List<File>): List<String> = dirs
        .flatMap { it.listFiles { f -> f.isFile && f.name.endsWith(".schem") }?.toList().orEmpty() }
        .map { it.name.removeSuffix(".schem") }
        .filter(NAME::matches)
        .distinct()
        .sorted()
}
```

`ItemEmbedConfig.kt`: add `val sceneDir: String? = null,` as the last constructor parameter. In `parse`, pass
`sceneDir = (values["scene-dir"] as? String)?.trim()?.ifEmpty { null },`.

- [ ] **Step 4: Run them and check they pass**

Run: `cd plugins/itemembed && ./gradlew test --tests '*SchematicFilesTest*' --tests '*ItemEmbedConfigTest*'`
Expected: PASS.

- [ ] **Step 5: The command** in `ItemEmbedCommand.kt`. Replace the class header and `subcommands`, then add the
  `scene` branch, the `scene` function and the new tab completion:

```kotlin
/** /itemembed sync | status | scene upload <name> | scene list */
class ItemEmbedCommand(
    private val config: () -> ItemEmbedConfig,
    private val sync: () -> SyncService?,
    private val scenes: () -> SceneUploader?,
    private val schematicDirs: () -> List<File>,
    private val async: (() -> Unit) -> Unit,
) : TabExecutor {
    private val subcommands = listOf("sync", "status", "scene")
```

In `onCommand`'s `when`, add `"scene" -> scene(sender, label, args.drop(1))`. Change the usage line to
`"Usage: /$label <sync|status|scene>"`. Add:

```kotlin
    private fun scene(sender: CommandSender, label: String, args: List<String>) {
        val uploader = scenes()
        when (args.firstOrNull()?.lowercase()) {
            "upload" -> {
                val name = args.getOrNull(1)?.lowercase()
                    ?: return sender.sendMessage(Component.text("Usage: /$label scene upload <name>", NamedTextColor.RED))
                if (uploader == null) return sender.sendMessage(Component.text("Uploads are off: ${config().disabledReason}", NamedTextColor.RED))
                val dirs = schematicDirs()
                val file = SchematicFiles.find(name, dirs)
                    ?: return sender.sendMessage(Component.text("No $name.schem in ${dirs.joinToString { it.path }}. Save one with //schem save $name.", NamedTextColor.RED))
                sender.sendMessage(Component.text("Uploading $name.schem to ${config().apiUrl}…", NamedTextColor.YELLOW))
                async {
                    val message = when (val r = uploader.upload(name, file.readBytes())) {
                        is UploadOutcome.Ok -> Component.text("Scene $name uploaded: ${describeSceneReply(r.body)}", NamedTextColor.GREEN)
                        is UploadOutcome.Rejected -> Component.text("Scene $name refused (${r.status}): ${r.message}", NamedTextColor.RED)
                        is UploadOutcome.Failed -> Component.text("Scene $name upload failed: ${r.reason}", NamedTextColor.RED)
                    }
                    sender.sendMessage(message)
                }
            }
            "list" -> {
                if (uploader == null) return sender.sendMessage(Component.text("Uploads are off: ${config().disabledReason}", NamedTextColor.RED))
                async {
                    val names = uploader.list()
                    sender.sendMessage(
                        when {
                            names == null -> Component.text("Could not reach ${config().apiUrl}.", NamedTextColor.RED)
                            names.isEmpty() -> Component.text("No scenes for pack ${config().packId} yet.", NamedTextColor.GRAY)
                            else -> Component.text("Scenes: ${names.joinToString()}", NamedTextColor.GRAY)
                        },
                    )
                }
            }
            else -> sender.sendMessage(Component.text("Usage: /$label scene <upload <name>|list>", NamedTextColor.RED))
        }
    }

    override fun onTabComplete(sender: CommandSender, command: Command, label: String, args: Array<out String>): List<String> {
        val last = args.lastOrNull()?.lowercase().orEmpty()
        val options = when {
            args.size == 1 -> subcommands
            args.size == 2 && args[0].equals("scene", true) -> listOf("upload", "list")
            args.size == 3 && args[0].equals("scene", true) && args[1].equals("upload", true) -> SchematicFiles.names(schematicDirs())
            else -> emptyList()
        }
        return options.filter { it.startsWith(last) }
    }
```

Replace the old `onTabComplete` with this one. Add imports: `java.io.File`,
`lt.tomexas.itemembed.core.SceneUploader`, `lt.tomexas.itemembed.core.SchematicFiles`,
`lt.tomexas.itemembed.core.UploadOutcome`, `lt.tomexas.itemembed.core.describeSceneReply`.

- [ ] **Step 6: Wire it** in `ItemEmbedPlugin.onEnable`. Before `getCommand(…)`:

```kotlin
        val scenes = token?.let { SceneUploader(settings.apiUrl, settings.packId, it) }
```

and replace the executor line with:

```kotlin
            val executor = ItemEmbedCommand(
                { settings },
                { sync },
                { scenes },
                { SchematicFiles.dirs(dataFolder.parentFile, settings.sceneDir) },
                { task -> server.scheduler.runTaskAsynchronously(this, Runnable(task)) },
            )
```

Add the imports `lt.tomexas.itemembed.core.SceneUploader` and `lt.tomexas.itemembed.core.SchematicFiles`.

`plugin.yml`: set the command description to `Sync Nexo items to the item API, upload schematic scenes, or show
the last sync` and its `usage` to `/<command> <sync|status|scene>`.

`config.yml`: append

```yaml

# Another folder to look in for <name>.schem when running /itemembed scene upload <name>, after
# plugins/FastAsyncWorldEdit/schematics and plugins/WorldEdit/schematics. Relative to the server folder.
scene-dir: ""
```

- [ ] **Step 7: Build the plugin with all its tests**

Run: `cd plugins/itemembed && ./gradlew build`
Expected: BUILD SUCCESSFUL.

- [ ] **Step 8: Commit**

```bash
git add plugins/itemembed/src
git commit -m "feat(plugin): /itemembed scene upload|list from the WorldEdit/FAWE schematics folders"
```

---

### Task 13: Docs and a manual check against the running playground

**Files:**
- Modify: `README.md` (a "Scenes" section after "Player view (worn armour)")
- Modify: `CLAUDE.md` (the "How the parts fit" bullets for core, server and plugin)

- [ ] **Step 1: README.** Add:

````markdown
## Scenes (schematic backdrops in the playground)

Save a build with WorldEdit or FAWE (`//schem save spawn`), then run `/itemembed scene upload spawn` on the server.
The playground's **Scene** dropdown lists the pack's scenes; the chosen one is drawn around the previewed item at
real block scale, with the schematic's origin (where you stood for `//copy`) on the item. Scenes are a preview
feature: embed links never include them.

- `PUT /api/packs/<id>/scenes/<name>` — the `.schem` file (`application/octet-stream`), with the pack's upload
  token. At most 20 MiB and 256 blocks per side.
- `GET /api/scenes?pack=<id>` — `{ pack, scenes: [{ name, size, blocks }] }`.
- `GET /api/scenes/<name>/mesh?pack=<id>` — the scene mesh (gzip/br, ETag).

Not drawn yet: water and lava, grass and leaf tint, chests, beds, signs, banners, heads and other block entities,
and mobs or other entities.
````

The last line goes away as phases 2 and 3 land.

- [ ] **Step 2: CLAUDE.md.** Under `packages/core`, add the bullet
  ``- `src/scene/`: `.schem` (Sponge v2/v3, binary NBT) → culled scene mesh for playground backdrops.``. Under
  `packages/server`, add ``- Scenes (uploaded `.schem` files) are stored in `DATA_DIR/scenes/<pack>/`.``. Under
  `plugins/itemembed`, add ``- `/itemembed scene upload <name>` uploads `<name>.schem` from the FAWE/WorldEdit
  schematics folders.``

- [ ] **Step 3: Full verification**

Run, in order:

```bash
pnpm test
pnpm -r exec tsc --noEmit -p .
pnpm e2e
cd plugins/itemembed && ./gradlew build
```

Expected: all pass.

- [ ] **Step 4: Manual check.**
1. Stop this project's `:3000` server (match only command lines containing `item-embed`).
2. Restart it in the background: `pnpm build && pnpm start`.
3. Upload a real WorldEdit `.schem` with curl:
   `curl -X PUT --data-binary @spawn.schem -H "Authorization: Bearer $ITEMEMBED_TOKEN" -H "Content-Type: application/octet-stream" http://localhost:3000/api/packs/nexo-live/scenes/spawn`.
4. Open `http://localhost:3000/api?pack=nexo-live`, pick **spawn**, and check that:
   - the build surrounds the item;
   - stairs and slabs face the right way;
   - there are no holes between blocks;
   - rotating, shift-dragging and zooming still move only the view.

   Note anything that looks wrong for phases 2 and 3, or fix it here if it's a phase 1 bug (root cause first).

- [ ] **Step 5: Commit**

```bash
git add README.md CLAUDE.md
git commit -m "docs: scenes (schematic backdrops) in README and CLAUDE.md"
```

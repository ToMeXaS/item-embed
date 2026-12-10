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

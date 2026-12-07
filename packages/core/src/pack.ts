import { RenderError } from './errors';

export interface Pack {
  readonly id: string;
  /** Changes whenever the pack's content changes; part of every cache key. */
  readonly hash: string;
  read(path: string): Uint8Array | undefined;
  list(prefix: string): string[];
}

export class MemoryPack implements Pack {
  constructor(
    readonly id: string,
    private readonly files: Map<string, Uint8Array>,
    readonly hash: string,
  ) {}

  read(path: string): Uint8Array | undefined {
    return this.files.get(path);
  }

  list(prefix: string): string[] {
    return [...this.files.keys()].filter((p) => p.startsWith(prefix)).sort();
  }
}

/** Minecraft-style resource pack stack: earlier layers override later ones. */
export class LayeredPack implements Pack {
  readonly hash: string;

  constructor(readonly id: string, private readonly layers: Pack[]) {
    this.hash = layers.map((l) => l.hash).join('+');
  }

  read(path: string): Uint8Array | undefined {
    for (const layer of this.layers) {
      const data = layer.read(path);
      if (data) return data;
    }
    return undefined;
  }

  list(prefix: string): string[] {
    const all = new Set<string>();
    for (const layer of this.layers) for (const p of layer.list(prefix)) all.add(p);
    return [...all].sort();
  }
}

const decoder = new TextDecoder();

export function readJson(pack: Pack, path: string): unknown | undefined {
  const data = pack.read(path);
  if (!data) return undefined;
  try {
    return JSON.parse(decoder.decode(data));
  } catch (e) {
    throw new RenderError('INTERNAL', `invalid JSON in ${pack.id}:${path}: ${(e as Error).message}`);
  }
}

import { readJson, type Pack } from './pack';
import { assetPath, withNs } from './ids';
import { RenderError } from './errors';
import { MISSING_TEXTURE } from './textures';
import type { DisplayContext, ModelElement, ModelFace, ResolvedModel, Transform, Vec3 } from './types';

const MAX_DEPTH = 32;
const GENERATED = 'minecraft:builtin/generated';

type TextureValue = string | { sprite: string };
interface RawModel {
  parent?: string;
  textures?: Record<string, TextureValue>;
  elements?: ModelElement[];
  display?: Record<string, Partial<Transform>>;
  gui_light?: 'front' | 'side';
}

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));
const vec = (v: unknown, fallback: Vec3): Vec3 =>
  Array.isArray(v) && v.length === 3 && v.every((n) => typeof n === 'number') ? (v as Vec3) : fallback;

export function normalizeTransform(t: Partial<Transform>): Transform {
  return {
    rotation: vec(t.rotation, [0, 0, 0]),
    translation: vec(t.translation, [0, 0, 0]).map((n) => clamp(n, -80, 80)) as Vec3,
    scale: vec(t.scale, [1, 1, 1]).map((n) => clamp(n, -4, 4)) as Vec3,
  };
}

export class ModelResolver {
  private readonly cache = new Map<string, ResolvedModel | undefined>();

  constructor(private readonly pack: Pack) {}

  resolve(id: string): ResolvedModel | undefined {
    const key = withNs(id);
    if (!this.cache.has(key)) this.cache.set(key, this.load(key));
    return this.cache.get(key);
  }

  private load(id: string): ResolvedModel | undefined {
    const chain: RawModel[] = [];
    const seen = new Set<string>();
    let generated = false;
    let current: string | undefined = id;
    while (current) {
      if (current === GENERATED) {
        generated = true;
        break;
      }
      if (seen.has(current)) throw new RenderError('INTERNAL', `model parent cycle at ${current} (resolving ${id})`);
      if (seen.size >= MAX_DEPTH) throw new RenderError('INTERNAL', `model parent chain deeper than ${MAX_DEPTH} (resolving ${id})`);
      seen.add(current);
      const raw = readJson(this.pack, assetPath(current, 'models', '.json')) as RawModel | undefined;
      if (!raw) {
        if (chain.length === 0) return undefined;
        break; // missing parent: use what we have
      }
      chain.push(raw);
      current = raw.parent ? withNs(raw.parent) : undefined;
    }

    const textures: Record<string, string> = {};
    let elements: ModelElement[] = [];
    const display: Partial<Record<DisplayContext, Transform>> = {};
    let guiLight: 'front' | 'side' = 'side';
    for (const raw of [...chain].reverse()) {
      for (const [k, v] of Object.entries(raw.textures ?? {})) textures[k] = typeof v === 'string' ? v : v.sprite;
      if (raw.elements) elements = raw.elements;
      for (const [ctx, t] of Object.entries(raw.display ?? {})) display[ctx as DisplayContext] = normalizeTransform(t);
      if (raw.gui_light) guiLight = raw.gui_light;
    }

    const resolveRef = (ref: string): string => {
      let cur = ref;
      for (let i = 0; i < MAX_DEPTH && cur.startsWith('#'); i++) cur = textures[cur.slice(1)] ?? MISSING_TEXTURE;
      return cur.startsWith('#') ? MISSING_TEXTURE : withNs(cur);
    };

    return {
      id,
      generated: generated && elements.length === 0,
      textures: Object.fromEntries(Object.entries(textures).map(([k, v]) => [k, resolveRef(v)])),
      elements: elements.map((el) => ({
        ...el,
        faces: Object.fromEntries(
          // A face's texture always names a slot; Minecraft accepts it with or without '#' (heavy_core: "all").
          Object.entries(el.faces ?? {}).map(([name, face]) => {
            const t = String((face as ModelFace).texture ?? '');
            return [name, { ...(face as ModelFace), texture: resolveRef(t.startsWith('#') ? t : `#${t}`) }];
          }),
        ),
      })),
      display,
      guiLight,
    };
  }
}

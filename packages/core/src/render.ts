import type { Pack } from './pack';
import type { Components } from './components';
import type { DisplayContext, MeshQuad, ResolvedModel, Transform, Warning } from './types';
import { evaluateItem, type EvalContext } from './evaluator';
import { ModelResolver } from './resolver';
import { resolveTint } from './tints';
import { elementQuads, WHITE, type Quad } from './geometry';
import { generatedQuads, type GeneratedLayer } from './generated';
import { loadTexture, MISSING_TEXTURE, type RGBAImage } from './textures';
import { buildAtlas, type Atlas } from './atlas';
import { separateCoplanar } from './coplanar';
import { assetPath, withNs } from './ids';

export interface ItemMesh {
  item: string;
  quads: MeshQuad[];
  atlas: { png: Uint8Array; width: number; height: number };
  glint: boolean;
  glintTexture?: Uint8Array;
  display: Partial<Record<DisplayContext, Transform>>;
  guiLight: 'front' | 'side';
  resolvedModels: string[];
  warnings: Warning[];
}

export interface RenderOptions { components?: Components; display?: DisplayContext; use?: number }

const PLACEHOLDER_FACES = Object.fromEntries(['down', 'up', 'north', 'south', 'west', 'east'].map((f) => [f, { texture: MISSING_TEXTURE }]));

function placeholderQuads(): Quad[] {
  return elementQuads({ from: [4, 4, 4], to: [12, 12, 12], faces: PLACEHOLDER_FACES }, []);
}

/** Malformed pack JSON can yield NaN, which JSON-serializes to null and silently collapses faces to the origin. */
function isFiniteQuad(q: Quad): boolean {
  return [...q.positions.flat(), ...q.uvs.flat(), ...q.normal].every(Number.isFinite);
}

/**
 * Texels each face's UV corners are pulled toward the face's UV centre (Minecraft's "UV shrink"). Pixels whose
 * centre lies exactly on a face edge otherwise sample the texel just outside the face — with packed
 * (Blockbench) textures that is a different colour, seen as lines along edges. 1/32 texel is invisible.
 */
export const UV_INSET_TEXELS = 1 / 32;

/** Moves `value` toward `centre` by `amount`, never past it. */
const toward = (value: number, centre: number, amount: number) =>
  value < centre ? Math.min(value + amount, centre) : value > centre ? Math.max(value - amount, centre) : value;

/** Maps quads' texture-space UVs into the atlas, inset by UV_INSET_TEXELS. */
export function toMeshQuads(quads: Quad[], atlas: Atlas): MeshQuad[] {
  const du = UV_INSET_TEXELS / atlas.width;
  const dv = UV_INSET_TEXELS / atlas.height;
  return quads.map((q) => {
    const r = atlas.rects.get(q.texture)!;
    const mapped = q.uvs.map(([u, v]) => [r.u0 + u * (r.u1 - r.u0), r.v0 + v * (r.v1 - r.v0)]);
    const cu = mapped.reduce((s, [u]) => s + u, 0) / mapped.length;
    const cv = mapped.reduce((s, [, v]) => s + v, 0) / mapped.length;
    return {
      positions: q.positions.flat(),
      uvs: mapped.flatMap(([u, v]) => [toward(u, cu, du), toward(v, cv, dv)]),
      normal: q.normal,
      tint: q.tint,
      shade: q.shade,
    };
  });
}

export function renderItem(pack: Pack, itemId: string, options: RenderOptions = {}): ItemMesh {
  const ctx: EvalContext = {
    components: options.components ?? {},
    display: options.display ?? 'gui',
    use: Math.min(1, Math.max(0, options.use ?? 0)),
  };
  const { parts, warnings } = evaluateItem(pack, itemId, ctx);
  const resolver = new ModelResolver(pack);
  const images = new Map<string, RGBAImage>();
  const image = (id: string): RGBAImage => {
    let img = images.get(id);
    if (!img) {
      const loaded = loadTexture(pack, id);
      if (loaded.missing) warnings.push({ code: 'MISSING_TEXTURE', message: `missing texture ${id}` });
      img = loaded.image;
      images.set(id, img);
    }
    return img;
  };

  /** One entry per solid (element, generated item, placeholder), in draw order. */
  const solids: Quad[][] = [];
  const resolvedModels: string[] = [];
  let first: ResolvedModel | undefined;

  for (const part of parts) {
    const model = part.kind === 'model' ? resolver.resolve(part.model) : undefined;
    if (part.kind === 'model' && !model) warnings.push({ code: 'MISSING_MODEL', message: `missing model ${part.model}` });
    if (!model) {
      image(MISSING_TEXTURE);
      solids.push(placeholderQuads());
      continue;
    }
    first ??= model;
    resolvedModels.push(model.id);
    const tints = part.kind === 'model' ? part.tints.map((t) => resolveTint(t, ctx, pack)) : [];
    if (model.generated) {
      const layers: GeneratedLayer[] = [];
      for (let i = 0; model.textures[`layer${i}`]; i++) {
        const texture = model.textures[`layer${i}`];
        layers.push({ texture, image: image(texture), tint: tints[i] ?? WHITE });
      }
      solids.push(generatedQuads(layers));
    } else {
      let dropped = 0;
      for (const element of model.elements) {
        const solid: Quad[] = [];
        for (const q of elementQuads(element, tints)) {
          if (!isFiniteQuad(q)) {
            dropped++;
            continue;
          }
          image(q.texture);
          solid.push(q);
        }
        solids.push(solid);
      }
      if (dropped > 0) {
        warnings.push({ code: 'INVALID_GEOMETRY', message: `dropped ${dropped} face(s) with non-numeric geometry in ${model.id}` });
      }
    }
  }

  const atlas = buildAtlas(images);
  const meshQuads = toMeshQuads(separateCoplanar(solids).flat(), atlas);

  const c = ctx.components;
  return {
    item: c.item_model ?? withNs(itemId),
    quads: meshQuads,
    atlas: { png: atlas.png, width: atlas.width, height: atlas.height },
    glint: c.enchantment_glint_override ?? Object.keys(c.enchantments ?? {}).length > 0,
    glintTexture: pack.read(assetPath('minecraft:misc/enchanted_glint_item', 'textures', '.png')),
    display: first?.display ?? {},
    guiLight: first?.guiLight ?? 'side',
    resolvedModels,
    warnings,
  };
}

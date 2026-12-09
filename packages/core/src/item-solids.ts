import type { Pack } from './pack';
import type { Components } from './components';
import type { DisplayContext, ResolvedModel, Transform, Warning } from './types';
import { evaluateItem, type EvalContext, type ResolvedPart } from './evaluator';
import { ModelResolver } from './resolver';
import { resolveTint } from './tints';
import { elementQuads, WHITE, type Quad } from './geometry';
import { generatedQuads, type GeneratedLayer } from './generated';
import { loadTexture, MISSING_TEXTURE, type RGBAImage } from './textures';
import { isInvisible } from './mesh-quads';
import { specialSolids } from './special';
import { mirrors, transformDirection } from './transformation';
import { transformPoint, type Mat4 } from './player/mat4';

const PLACEHOLDER_FACES = Object.fromEntries(['down', 'up', 'north', 'south', 'west', 'east'].map((f) => [f, { texture: MISSING_TEXTURE }]));

function placeholderQuads(): Quad[] {
  return elementQuads({ from: [4, 4, 4], to: [12, 12, 12], faces: PLACEHOLDER_FACES }, []);
}

/** Malformed pack JSON can yield NaN, which JSON-serializes to null and silently collapses faces to the origin. */
function isFiniteQuad(q: Quad): boolean {
  return [...q.positions.flat(), ...q.uvs.flat(), ...q.normal].every(Number.isFinite);
}

export { toMeshQuads, UV_INSET_TEXELS } from './mesh-quads';

/** Quads (item pixels) through a transformation (blocks); a mirroring one reverses corner order to keep faces outward. */
export function transformQuads(quads: Quad[], m: Mat4): Quad[] {
  const flip = mirrors(m);
  return quads.map((q) => {
    const positions = q.positions.map((p) => transformPoint(m, [p[0] / 16, p[1] / 16, p[2] / 16]).map((v) => v * 16)) as Quad['positions'];
    return {
      ...q,
      positions: flip ? (positions.slice().reverse() as Quad['positions']) : positions,
      uvs: flip ? (q.uvs.slice().reverse() as Quad['uvs']) : q.uvs,
      normal: transformDirection(m, q.normal),
    };
  });
}

export interface ItemSolids {
  solids: Quad[][];
  images: Map<string, RGBAImage>;
  warnings: Warning[];
  display: Partial<Record<DisplayContext, Transform>>;
  guiLight: 'front' | 'side';
  resolvedModels: string[];
}

/** The item's geometry before atlas and mesh: what renderItem draws for `form: '2d'`. */
export function itemSolids(pack: Pack, itemId: string, ctx: { components: Components; display: DisplayContext; use: number }): ItemSolids {
  const { parts, warnings } = evaluateItem(pack, itemId, ctx as EvalContext);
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

  const addPart = (part: ResolvedPart): void => {
    if (part.kind === 'placeholder' && part.reason === 'special') {
      // Special models: the game's entity model; display transforms come from the base model, as in Minecraft
      const drawn = part.special ? specialSolids(part.special, ctx.components) : undefined;
      if (!drawn) {
        warnings.push({ code: 'UNSUPPORTED_SPECIAL', message: `special model "${String(part.special?.type ?? 'unknown')}" is not supported yet` });
        image(MISSING_TEXTURE);
        solids.push(placeholderQuads());
        return;
      }
      for (const solid of drawn.solids) for (const q of solid) image(q.texture);
      solids.push(...drawn.solids);
      warnings.push(...drawn.warnings);
      const base = part.base ? resolver.resolve(part.base) : undefined;
      if (base) {
        first ??= base;
        resolvedModels.push(base.id);
      }
      return;
    }
    const model = part.kind === 'model' ? resolver.resolve(part.model) : undefined;
    if (part.kind === 'model' && !model) warnings.push({ code: 'MISSING_MODEL', message: `missing model ${part.model}` });
    if (!model) {
      image(MISSING_TEXTURE);
      solids.push(placeholderQuads());
      return;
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
            continue; // skip just this face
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
  };
  for (const part of parts) {
    const start = solids.length;
    addPart(part);
    // 26.x item model transformation: moves this part (e.g. a bed's foot, a special model's placement)
    if (part.transform) for (let i = start; i < solids.length; i++) solids[i] = transformQuads(solids[i], part.transform);
  }

  // faces whose whole texture is below the cutout never show (Nexo's invisible GUI buttons): leave them out
  const invisible = new Set([...images].filter(([, img]) => isInvisible(img)).map(([id]) => id));
  if (invisible.size > 0) {
    for (let i = 0; i < solids.length; i++) solids[i] = solids[i].filter((q) => !invisible.has(q.texture));
    for (const id of invisible) images.delete(id);
  }

  return { solids, images, warnings, display: first?.display ?? {}, guiLight: first?.guiLight ?? 'side', resolvedModels };
}

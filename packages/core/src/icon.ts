import type { Pack } from './pack';
import type { Components } from './components';
import type { ResolvedModel } from './types';
import { evaluateItem, type EvalContext } from './evaluator';
import { ModelResolver } from './resolver';
import { resolveTint } from './tints';
import { loadTexture, missingImage, type RGBAImage } from './textures';
import { WHITE } from './geometry';
import { FACE_NAMES } from './types';

interface Layer { image: RGBAImage; tint: number }

/** Source-over composite of tinted layers at the largest layer's resolution (nearest-neighbour scaling). */
function composite(layers: Layer[]): RGBAImage {
  const width = Math.max(...layers.map((l) => l.image.width));
  const height = Math.max(...layers.map((l) => l.image.height));
  const out = new Uint8Array(width * height * 4);
  for (const { image, tint } of layers) {
    const tr = ((tint >> 16) & 255) / 255, tg = ((tint >> 8) & 255) / 255, tb = (tint & 255) / 255;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const sx = Math.floor((x * image.width) / width), sy = Math.floor((y * image.height) / height);
        const s = (sy * image.width + sx) * 4, d = (y * width + x) * 4;
        const a = image.data[s + 3] / 255;
        if (a === 0) continue;
        const da = out[d + 3] / 255;
        const oa = a + da * (1 - a);
        const mix = (src: number, dst: number) => Math.round((src * a + dst * da * (1 - a)) / oa);
        out[d] = mix(image.data[s] * tr, out[d]);
        out[d + 1] = mix(image.data[s + 1] * tg, out[d + 1]);
        out[d + 2] = mix(image.data[s + 2] * tb, out[d + 2]);
        out[d + 3] = Math.round(oa * 255);
      }
    }
  }
  return { width, height, data: out };
}

function firstFaceTexture(model: ResolvedModel): string | undefined {
  for (const el of model.elements) for (const f of FACE_NAMES) if (el.faces[f]) return el.faces[f]!.texture;
  return undefined;
}

/**
 * A flat inventory-style icon for item pickers: generated items composite their tinted layers; 3D models use
 * their particle texture (else their first face's texture); special models (chests, heads, shields…) use their
 * base model. Falls back to the missing-texture checkerboard. Throws UNKNOWN_ITEM like renderItem.
 */
export function itemIcon(pack: Pack, itemId: string, components: Components = {}): RGBAImage {
  const ctx: EvalContext = { components, display: 'gui', use: 0 };
  const { parts } = evaluateItem(pack, itemId, ctx);
  // Items that draw nothing (`minecraft:empty`, e.g. invisible GUI icons) get an honest empty slot.
  if (parts.length === 0) return { width: 16, height: 16, data: new Uint8Array(16 * 16 * 4) };
  const resolver = new ModelResolver(pack);
  for (const part of parts) {
    const modelId = part.kind === 'model' ? part.model : part.base;
    const model = modelId ? resolver.resolve(modelId) : undefined;
    if (!model) continue;
    if (model.generated) {
      const tints = part.kind === 'model' ? part.tints.map((t) => resolveTint(t, ctx, pack)) : [];
      const layers: Layer[] = [];
      for (let i = 0; model.textures[`layer${i}`]; i++) {
        layers.push({ image: loadTexture(pack, model.textures[`layer${i}`]).image, tint: tints[i] ?? WHITE });
      }
      if (layers.length) return composite(layers);
    }
    const texture = model.textures.particle ?? firstFaceTexture(model);
    if (texture) return loadTexture(pack, texture).image;
  }
  return missingImage();
}

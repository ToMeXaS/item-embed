import type { Pack } from './pack';
import type { Components } from './components';
import type { ResolvedModel } from './types';
import { evaluateItem, type EvalContext } from './evaluator';
import { ModelResolver } from './resolver';
import { resolveTint } from './tints';
import { decodePng, loadTexture, missingImage, type RGBAImage } from './textures';
import { renderItem } from './render';
import type { PlacedItem } from './manifest';
import { rasterize } from './raster';
import { specialSolids } from './special';
import { supportsForm3d, type ItemForm } from './form3d';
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

export interface IconOptions {
  /** Output width and height in pixels (default 64). */
  size?: number;
  /** `3d`: items with a 3D form (armour) are drawn as it. */
  form?: ItemForm;
  /** A manifest item's placed (furniture) form. */
  placed?: PlacedItem;
}

/**
 * An inventory-style icon for item pickers, size×size. Items whose models have geometry are rasterized in 3D
 * with their gui display transform, like Minecraft's item slots. Generated (flat) items composite their tinted
 * layers, scaled up nearest-neighbour; special models (chests, heads, shields) use their base model's particle
 * texture. Falls back to the missing-texture checkerboard. Throws UNKNOWN_ITEM like renderItem.
 */
export function itemIcon(pack: Pack, itemId: string, components: Components = {}, options: IconOptions = {}): RGBAImage {
  const size = options.size ?? 64;
  const ctx: EvalContext = { components, display: 'gui', use: 0 };
  const { parts } = evaluateItem(pack, itemId, ctx);
  // Items that draw nothing (`minecraft:empty`, e.g. invisible GUI icons) get an honest empty slot.
  if (parts.length === 0) return { width: size, height: size, data: new Uint8Array(size * size * 4) };
  if (options.form === '3d' && supportsForm3d(pack, itemId, components, options.placed)) {
    const mesh = renderItem(pack, itemId, { components, display: 'gui', form: '3d', placed: options.placed });
    const icon = rasterize({ quads: mesh.quads, atlas: decodePng(mesh.atlas.png), display: mesh.display.gui, guiLight: mesh.guiLight }, size);
    // a hairline form (tripwire string) can miss every pixel centre: fall back to the flat icon below
    if (icon.data.some((v, i) => i % 4 === 3 && v > 0)) return icon;
  }
  const resolver = new ModelResolver(pack);

  // 3D: every part is a plain model (special renderers have no mesh here) and at least one has elements.
  // 3D when every part can be drawn (plain models, supported special models) and one has geometry
  const drawable = parts.map((p) => {
    if (p.kind === 'model') {
      const m = resolver.resolve(p.model);
      return m ? { solid: !m.generated && m.elements.length > 0 } : undefined;
    }
    return p.reason === 'special' && p.special && specialSolids(p.special, components) ? { solid: true } : undefined;
  });
  if (drawable.every(Boolean) && drawable.some((d) => d!.solid)) {
    const mesh = renderItem(pack, itemId, { components, display: 'gui' });
    const icon = rasterize({ quads: mesh.quads, atlas: decodePng(mesh.atlas.png), display: mesh.display.gui, guiLight: mesh.guiLight }, size);
    if (icon.data.some((v, i) => i % 4 === 3 && v > 0)) return icon;
  }
  return resize(flatIcon(pack, parts, resolver, ctx), size);
}

/** Nearest-neighbour resize to size×size. */
function resize(image: RGBAImage, size: number): RGBAImage {
  if (image.width === size && image.height === size) return image;
  const out = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const s = (Math.floor((y * image.height) / size) * image.width + Math.floor((x * image.width) / size)) * 4;
      out.set(image.data.subarray(s, s + 4), (y * size + x) * 4);
    }
  }
  return { width: size, height: size, data: out };
}

function flatIcon(pack: Pack, parts: ReturnType<typeof evaluateItem>['parts'], resolver: ModelResolver, ctx: EvalContext): RGBAImage {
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

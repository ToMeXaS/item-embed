import type { Pack } from './pack';
import type { Components } from './components';
import type { DisplayContext, MeshQuad, Transform, Warning } from './types';
import { type EvalContext } from './evaluator';
import { buildAtlas } from './atlas';
import { separateCoplanar } from './coplanar';
import { isTranslucent, toMeshQuads } from './mesh-quads';
import type { ItemForm } from './form3d';
import type { PlacedItem } from './manifest';
import { form3dItemMesh, form3dSource } from './form3d-sources';
import { assetPath, withNs } from './ids';
import { itemSolids } from './item-solids';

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

export interface RenderOptions {
  components?: Components;
  display?: DisplayContext;
  use?: number;
  /** `3d`: items with a 3D form (armour, vehicles, entities, placed blocks, furniture) render as it; others render as usual with a NO_3D_FORM warning. */
  form?: ItemForm;
  /** A manifest item's placed (furniture) form, drawn by `form=3d`. */
  placed?: PlacedItem;
}

export { toMeshQuads, UV_INSET_TEXELS } from './mesh-quads';
export { itemSolids, transformQuads, type ItemSolids } from './item-solids';

export function renderItem(pack: Pack, itemId: string, options: RenderOptions = {}): ItemMesh {
  const ctx: EvalContext = {
    components: options.components ?? {},
    display: options.display ?? 'gui',
    use: Math.min(1, Math.max(0, options.use ?? 0)),
  };
  let noForm: Warning | undefined;
  if (options.form === '3d') {
    const source = form3dSource(pack, itemId, ctx.components, options.placed);
    if (source) return form3dItemMesh(pack, itemId, ctx, source);
    noForm = { code: 'NO_3D_FORM', message: `${withNs(itemId)} has no 3D form; showing the item` };
  }
  const { solids, images, warnings, display, guiLight, resolvedModels } = itemSolids(pack, itemId, ctx);
  if (noForm) warnings.push(noForm);

  const atlas = buildAtlas(images);
  const translucent = new Set([...images].filter(([, img]) => isTranslucent(img)).map(([id]) => id));
  const meshQuads = toMeshQuads(separateCoplanar(solids).flat(), atlas, translucent);

  const c = ctx.components;
  return {
    item: c.item_model ?? withNs(itemId),
    quads: meshQuads,
    atlas: { png: atlas.png, width: atlas.width, height: atlas.height },
    glint: c.enchantment_glint_override ?? Object.keys(c.enchantments ?? {}).length > 0,
    glintTexture: pack.read(assetPath('minecraft:misc/enchanted_glint_item', 'textures', '.png')),
    display,
    guiLight,
    resolvedModels,
    warnings,
  };
}

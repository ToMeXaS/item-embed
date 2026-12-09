import type { Pack } from './pack';
import { parseComponents, type Components } from './components';
import type { PlacedItem } from './manifest';
import type { ArmorSlot } from './player/model';
import type { DisplayContext, Warning } from './types';
import type { ItemMesh } from './render';
import type { Quad } from './geometry';
import { armourItemMesh, armourSlotOf } from './form3d';
import { entityFormOf, entitySolids, type EntityForm } from './entity-forms';
import { blockItem } from './block-data';
import { blockSolids } from './blockstate';
import { evaluateItem } from './evaluator';
import { ModelResolver } from './resolver';
import { itemSolids, transformQuads } from './item-solids';
import { form3dMesh, displayMatrix } from './form3d-mesh';
import { loadTexture, type RGBAImage } from './textures';
import { withNs } from './ids';
import { resolveTint } from './tints';
import { compose, identity, scaling, translation } from './player/mat4';

export type Form3dSource =
  | { kind: 'armour'; slot: ArmorSlot; assetId: string }
  | { kind: 'furniture'; placed: PlacedItem }
  | { kind: 'entity'; entity: EntityForm }
  | { kind: 'block'; block: string; state: Record<string, string>; tall: boolean };

/** Whether the item's own model is a flat sprite (every part resolves to builtin/generated). */
function hasFlatIcon(pack: Pack, itemId: string, components: Components): boolean {
  const { parts } = evaluateItem(pack, itemId, { components, display: 'gui', use: 0 });
  const resolver = new ModelResolver(pack);
  return parts.length > 0 && parts.every((p) => p.kind === 'model' && resolver.resolve(p.model)?.generated === true);
}

/** Which 3D form an item has: worn armour, a manifest's placed form, an entity (vehicle...), or a block drawn flat in 2D. */
export function form3dSource(pack: Pack, itemId: string, components: Components = {}, placed?: PlacedItem): Form3dSource | undefined {
  const worn = armourSlotOf(pack, itemId, components);
  if (worn) return { kind: 'armour', ...worn };
  if (placed) return { kind: 'furniture', placed };
  // a custom item (its item_model differs from its own id) is only ever furniture or armour, whatever its base item is
  if (components.item_model && components.item_model !== withNs(itemId)) return undefined;
  const entity = entityFormOf(itemId);
  if (entity) return { kind: 'entity', entity };
  const b = blockItem(itemId);
  // sprouts (crops, berries, cocoa) and flat wires look wrong drawn as their block
  if (b && (b.state.age !== undefined || b.block === 'minecraft:redstone_wire' || b.block === 'minecraft:tripwire')) return undefined;
  if (b && hasFlatIcon(pack, itemId, components)) {
    const resolver = new ModelResolver(pack);
    const state = b.tall ? { ...b.state, half: 'lower' } : b.state;
    if (blockSolids(pack, b.block, state, resolver).solids.flat().length > 0) return { kind: 'block', block: b.block, state: b.state, tall: b.tall };
  }
  return undefined;
}

export function form3dItemMesh(pack: Pack, itemId: string, ctx: { components: Components; display: DisplayContext; use: number }, source: Form3dSource): ItemMesh {
  if (source.kind === 'armour') return armourItemMesh(pack, itemId, ctx.components, source);
  const warnings: Warning[] = [];
  const images = new Map<string, RGBAImage>();
  const texture = (id: string): RGBAImage => {
    let img = images.get(id);
    if (!img) {
      const t = loadTexture(pack, id);
      if (t.missing) warnings.push({ code: 'MISSING_TEXTURE', message: `missing texture ${id}` });
      img = t.image;
      images.set(id, img);
    }
    return img;
  };
  const solids: Quad[][] = [];
  if (source.kind === 'entity') solids.push(...entitySolids(pack, source.entity, ctx.components, texture, warnings, images));
  else if (source.kind === 'block') {
    const resolver = new ModelResolver(pack);
    // the item definition's own tints (grass, fern, vine and lily pad carry constants)
    const tints = evaluateItem(pack, itemId, { components: ctx.components, display: 'gui', use: 0 }).parts
      .flatMap((p) => (p.kind === 'model' ? p.tints.map((t) => resolveTint(t, { components: ctx.components, display: 'gui', use: 0 }, pack)) : []));
    const halves: [Record<string, string>, number][] = source.tall
      ? [[{ ...source.state, half: 'lower' }, 0], [{ ...source.state, half: 'upper' }, 16]]
      : [[source.state, 0]];
    for (const [state, y] of halves) {
      const { solids: s, missing } = blockSolids(pack, source.block, state, resolver, y, tints);
      for (const m of missing) warnings.push({ code: 'MISSING_MODEL', message: `missing model ${m}` });
      for (const q of s.flat()) texture(q.texture);
      solids.push(...s);
    }
  } else {
    const p = source.placed;
    const c = itemSolids(pack, itemId, { components: parseComponents(p.components), display: p.display, use: 0 });
    for (const [id, img] of c.images) images.set(id, img);
    warnings.push(...c.warnings);
    const t = c.display[p.display];
    const m = compose(translation(...p.translation), scaling(...p.scale), t ? displayMatrix(t) : identity());
    solids.push(...c.solids.map((s) => transformQuads(s, m)));
  }
  return form3dMesh(pack, itemId, solids, images, warnings, [`3d:${source.kind}`], ctx.components);
}

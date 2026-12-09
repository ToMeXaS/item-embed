import { describe, it, expect } from 'vitest';
import { listItems } from '../src/listing';
import { parseManifest } from '../src/manifest';
import { parseComponents } from '../src/components';
import { renderItem } from '../src/render';
import { fixturePack, makePng } from './helpers';
import { hasVanilla, vanillaPack } from './vanilla';
import { CREATIVE_ORDER } from '../src/creative-order';

const A = 'assets/';
const model = (m: string, tints: unknown[] = []) => ({ type: 'minecraft:model', model: m, tints });
const pack = fixturePack({
  [`${A}minecraft/models/item/generated.json`]: { parent: 'builtin/generated' },
  [`${A}minecraft/models/item/feather.json`]: { parent: 'item/generated', textures: { layer0: 'item/feather' } },
  [`${A}minecraft/models/uuid_a.json`]: { parent: 'item/generated', textures: { layer0: 'item/a' } },
  [`${A}minecraft/models/uuid_b.json`]: { parent: 'item/generated', textures: { layer0: 'item/b' } },
  [`${A}minecraft/textures/item/feather.png`]: makePng(1, 1, () => [1, 1, 1, 255]),
  [`${A}minecraft/textures/item/a.png`]: makePng(1, 1, () => [2, 2, 2, 255]),
  [`${A}minecraft/textures/item/b.png`]: makePng(1, 1, () => [3, 3, 3, 255]),
  // Nexo-style: custom models hidden behind custom_model_data on a vanilla item
  [`${A}minecraft/items/feather.json`]: {
    model: {
      type: 'range_dispatch', property: 'custom_model_data',
      entries: [{ threshold: 1, model: model('uuid_a') }, { threshold: 2.5, model: model('uuid_b') }],
      fallback: model('item/feather'),
    },
  },
  // select on custom_model_data strings (index 1), with a list `when`
  [`${A}minecraft/items/paper.json`]: {
    model: {
      type: 'select', property: 'custom_model_data', index: 1,
      cases: [{ when: ['gem', 'jewel'], model: model('uuid_a') }],
      fallback: model('item/feather'),
    },
  },
  [`${A}minecraft/items/stick.json`]: { model: model('item/feather') },
  // not in the creative inventory: after the creative items
  [`${A}minecraft/items/knowledge_book.json`]: { model: model('item/feather') },
  // Nexo writes some items twice: the current id and an older folder path, same model (no tints on the old one)
  [`${A}nexo/items/forest_axe.json`]: { model: model('nexo:axe', [{ type: 'dye', default: -1 }]) },
  [`${A}nexo/items/nexo_tools/forest_axe.json`]: { model: model('nexo:axe') },
  [`${A}nexo/items/forest_sword.json`]: { model: model('nexo:sword') },
  // a different name that happens to share a model is a different item: kept
  [`${A}nexo/items/ceremonial_sword.json`]: { model: model('nexo:sword') },
});

describe('listItems', () => {
  it('lists item definitions, hiding older-path duplicates with the same model', () => {
    expect(new Set(listItems(pack).items)).toEqual(new Set(['minecraft:feather', 'minecraft:knowledge_book', 'minecraft:paper', 'minecraft:stick', 'nexo:ceremonial_sword', 'nexo:forest_axe', 'nexo:forest_sword']));
  });

  it("orders vanilla items like Minecraft's creative inventory, then the rest, then other namespaces", () => {
    // creative order: stick, feather (ingredients) … paper; knowledge_book is not in the creative inventory
    expect(listItems(pack).items).toEqual(['minecraft:stick', 'minecraft:feather', 'minecraft:paper', 'minecraft:knowledge_book', 'nexo:ceremonial_sword', 'nexo:forest_axe', 'nexo:forest_sword']);
  });

  it('lists custom_model_data variants with the components that select them', () => {
    expect(listItems(pack).variants).toEqual([
      { item: 'minecraft:feather', components: '{custom_model_data:{floats:[1.0f]}}', label: 'feather #1', model: 'minecraft:uuid_a' },
      { item: 'minecraft:feather', components: '{custom_model_data:{floats:[2.5f]}}', label: 'feather #2.5', model: 'minecraft:uuid_b' },
      { item: 'minecraft:paper', components: '{custom_model_data:{strings:["","gem"]}}', label: 'paper #gem', model: 'minecraft:uuid_a' },
    ]);
  });

  it('variant components really select the variant model', () => {
    for (const v of listItems(pack).variants) {
      expect(renderItem(pack, v.item, { components: parseComponents(v.components) }).resolvedModels).toEqual([v.model]);
    }
  });
});

describe.skipIf(!hasVanilla)('listItems (vanilla)', () => {
  it("follows the creative inventory, whose ids all exist in this version", () => {
    const v = vanillaPack();
    const ids = new Set(v.list('assets/minecraft/items/').map((p) => `minecraft:${p.slice('assets/minecraft/items/'.length, -'.json'.length)}`));
    expect(CREATIVE_ORDER.filter((id) => !ids.has(`minecraft:${id}`))).toEqual([]);
    const { items } = listItems(v);
    expect(items.slice(0, 3)).toEqual(['minecraft:oak_log', 'minecraft:oak_wood', 'minecraft:stripped_oak_log']);
    expect(items.slice(CREATIVE_ORDER.length)).toEqual(expect.arrayContaining(['minecraft:knowledge_book', 'minecraft:written_book']));
    expect(items).not.toContain('minecraft:air'); // draws nothing
  });
});

describe('listItems with an item manifest', () => {
  const manifest = parseManifest(
    {
      version: 1,
      items: [
        { id: 'nexo:forest_hat', name: 'Forest Hat', base: 'feather', components: '{custom_model_data:{floats:[1.0f]}}' },
        { id: 'nexo:forest_axe', name: 'Forest Axe', base: 'stick' },
        { id: 'nexo:cancel_icon', base: 'paper', hidden: true },
      ],
    },
    pack,
  );

  it('lists visible manifest items first, by id, with their names', () => {
    const { items, names } = listItems(pack, manifest);
    expect(items.slice(0, 2)).toEqual(['nexo:forest_hat', 'nexo:forest_axe']);
    expect(items).not.toContain('nexo:cancel_icon');
    expect(items.filter((i) => i === 'nexo:forest_axe')).toHaveLength(1); // its own item file isn't listed again
    expect(names).toEqual({ 'nexo:forest_hat': 'Forest Hat', 'nexo:forest_axe': 'Forest Axe' });
  });

  it('drops the custom_model_data variants a manifest item stands for', () => {
    const labels = listItems(pack, manifest).variants.map((v) => v.label);
    expect(labels).not.toContain('feather #1');
    expect(labels).toContain('feather #2.5');
  });

  it('without a manifest: unchanged, no names', () => {
    expect(listItems(pack).names).toEqual({});
  });
});

describe('listItems leaves out items that draw nothing', () => {
  const ghost = makePng(1, 1, () => [255, 255, 255, 3]); // below the cutout: invisible in game
  const invisiblePack = fixturePack({
    [`${A}minecraft/models/item/generated.json`]: { parent: 'builtin/generated' },
    [`${A}minecraft/models/item/feather.json`]: { parent: 'item/generated', textures: { layer0: 'item/feather' } },
    [`${A}minecraft/models/uuid_ghost.json`]: { parent: 'item/generated', textures: { layer0: 'item/ghost' } },
    [`${A}minecraft/textures/item/feather.png`]: makePng(1, 1, () => [1, 1, 1, 255]),
    [`${A}minecraft/textures/item/ghost.png`]: ghost,
    [`${A}minecraft/items/feather.json`]: {
      model: { type: 'range_dispatch', property: 'custom_model_data', entries: [{ threshold: 1, model: model('uuid_ghost') }], fallback: model('item/feather') },
    },
    [`${A}nexo/items/empty.json`]: { model: { type: 'minecraft:empty' } },
    [`${A}nexo/items/ghost_button.json`]: { model: model('uuid_ghost') },
    [`${A}nexo/items/hat.json`]: { model: model('item/feather') },
  }, 'invisible'); // its own id and hash: the listing caches by them

  it('hides empty models and models whose textures are all below the cutout', () => {
    const { items, variants } = listItems(invisiblePack);
    expect(items).toEqual(['minecraft:feather', 'nexo:hat']);
    expect(variants).toEqual([]);
  });

  it('hides invisible manifest items too', () => {
    const manifest = parseManifest(
      { version: 1, items: [{ id: 'nexo:ghost_icon', base: 'feather', components: '{custom_model_data:{floats:[1.0f]}}' }, { id: 'nexo:hat', base: 'feather' }] },
      invisiblePack,
    );
    expect(listItems(invisiblePack, manifest).items).toEqual(['nexo:hat', 'minecraft:feather']);
  });
});

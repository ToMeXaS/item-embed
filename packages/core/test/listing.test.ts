import { describe, it, expect } from 'vitest';
import { listItems } from '../src/listing';
import { parseComponents } from '../src/components';
import { renderItem } from '../src/render';
import { fixturePack, makePng } from './helpers';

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
  // Nexo writes some items twice: the current id and an older folder path, same model (no tints on the old one)
  [`${A}nexo/items/forest_axe.json`]: { model: model('nexo:axe', [{ type: 'dye', default: -1 }]) },
  [`${A}nexo/items/nexo_tools/forest_axe.json`]: { model: model('nexo:axe') },
  [`${A}nexo/items/forest_sword.json`]: { model: model('nexo:sword') },
  // a different name that happens to share a model is a different item: kept
  [`${A}nexo/items/ceremonial_sword.json`]: { model: model('nexo:sword') },
});

describe('listItems', () => {
  it('lists item definitions, hiding older-path duplicates with the same model', () => {
    expect(listItems(pack).items).toEqual(['minecraft:feather', 'minecraft:paper', 'minecraft:stick', 'nexo:ceremonial_sword', 'nexo:forest_axe', 'nexo:forest_sword']);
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

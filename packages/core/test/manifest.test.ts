import { describe, it, expect } from 'vitest';
import { parseManifest, resolveManifestItem } from '../src/manifest';
import { RenderError } from '../src/errors';
import { fixturePack } from './helpers';

const pack = fixturePack({
  'assets/minecraft/items/feather.json': { model: { type: 'minecraft:model', model: 'item/feather' } },
  'assets/minecraft/items/paper.json': { model: { type: 'minecraft:model', model: 'item/paper' } },
});
const item = (over: Record<string, unknown> = {}) => ({ id: 'nexo:forest_hat', name: 'Forest Hat', base: 'feather', components: '{custom_model_data:{floats:[3.0f]}}', ...over });
const bad = (json: unknown) => {
  try {
    parseManifest(json, pack);
  } catch (e) {
    expect(e).toBeInstanceOf(RenderError);
    expect((e as RenderError).code).toBe('BAD_MANIFEST');
    return (e as Error).message;
  }
  throw new Error('expected BAD_MANIFEST');
};

describe('parseManifest', () => {
  it('parses items: namespaced ids and bases, hidden defaults to false', () => {
    const m = parseManifest({ version: 1, items: [item(), { id: 'nexo:cancel_icon', base: 'minecraft:paper', hidden: true }] }, pack);
    expect(m.items).toEqual([
      { id: 'nexo:forest_hat', name: 'Forest Hat', base: 'minecraft:feather', components: '{custom_model_data:{floats:[3.0f]}}', hidden: false },
      { id: 'nexo:cancel_icon', base: 'minecraft:paper', components: '', hidden: true },
    ]);
    expect(m.byId.get('nexo:forest_hat')?.name).toBe('Forest Hat');
  });

  it('says what is wrong', () => {
    expect(bad({ version: 2, items: [] })).toMatch(/version/);
    expect(bad({ version: 1, items: 'x' })).toMatch(/items/);
    expect(bad({ version: 1, items: Array.from({ length: 5001 }, (_, i) => item({ id: `a:i${i}` })) })).toMatch(/5000/);
    expect(bad({ version: 1, items: [item(), item()] })).toMatch(/duplicate.*nexo:forest_hat/);
    expect(bad({ version: 1, items: [item({ base: 'nope' })] })).toMatch(/base.*minecraft:nope/);
    expect(bad({ version: 1, items: [item({ base: undefined })] })).toMatch(/base/);
    expect(bad({ version: 1, items: [item({ components: '{damage:' })] })).toMatch(/components/);
    expect(bad({ version: 1, items: [item({ id: 'Bad Id!' })] })).toMatch(/id/);
    expect(bad({ version: 1, items: [item({ name: 5 })] })).toMatch(/name/);
  });
});

describe('resolveManifestItem', () => {
  const m = parseManifest({ version: 1, items: [item()] }, pack);
  it('gives the base item and its components, with request components merged on top', () => {
    expect(resolveManifestItem(m, 'nexo:forest_hat', {})).toEqual({ item: 'minecraft:feather', components: { custom_model_data: { floats: [3], flags: [], strings: [], colors: [] } } });
    const r = resolveManifestItem(m, 'nexo:forest_hat', { enchantment_glint_override: true, custom_model_data: { floats: [9], flags: [], strings: [], colors: [] } })!;
    expect(r.components.enchantment_glint_override).toBe(true);
    expect(r.components.custom_model_data?.floats).toEqual([9]); // the request wins
  });
  it('is undefined for ids not in the manifest (or no manifest)', () => {
    expect(resolveManifestItem(m, 'minecraft:stick', {})).toBeUndefined();
    expect(resolveManifestItem(undefined, 'nexo:forest_hat', {})).toBeUndefined();
  });
});

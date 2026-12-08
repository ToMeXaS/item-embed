import { describe, it, expect } from 'vitest';
import { evaluateItem, type EvalContext } from '../src/evaluator';
import { RenderError } from '../src/errors';
import type { Components } from '../src/components';
import { fixturePack } from './helpers';
import { hasVanilla, vanillaPack } from './vanilla';

const I = 'assets/minecraft/items/';
const ctx = (components: Components = {}, extra: Partial<EvalContext> = {}): EvalContext => ({ components, display: 'gui', use: 0, ...extra });
const model = (m: string, tints: unknown[] = []) => ({ type: 'minecraft:model', model: m, tints });
const models = (r: ReturnType<typeof evaluateItem>) => r.parts.map((p) => (p.kind === 'model' ? p.model : `<${p.reason}>`));

const pack = fixturePack({
  [`${I}plain.json`]: { model: model('item/plain', [{ type: 'minecraft:dye', default: -1 }]) },
  [`${I}combo.json`]: { model: { type: 'minecraft:composite', models: [model('item/a'), { type: 'minecraft:empty' }, model('item/b')] } },
  [`${I}cond.json`]: { model: { type: 'minecraft:condition', property: 'minecraft:broken', on_true: model('item/broken'), on_false: model('item/ok') } },
  [`${I}sel.json`]: {
    model: {
      type: 'minecraft:select', property: 'minecraft:trim_material',
      cases: [{ when: ['minecraft:gold', 'minecraft:quartz'], model: model('item/trimmed') }],
      fallback: model('item/untrimmed'),
    },
  },
  [`${I}ctx.json`]: { model: { type: 'select', property: 'display_context', cases: [{ when: 'gui', model: model('item/gui') }], fallback: model('item/hand') } },
  [`${I}range.json`]: {
    model: {
      type: 'minecraft:range_dispatch', property: 'minecraft:custom_model_data', scale: 2,
      entries: [{ threshold: 1, model: model('item/one') }, { threshold: 3, model: model('item/three') }],
      fallback: model('item/zero'),
    },
  },
  [`${I}nofallback.json`]: { model: { type: 'minecraft:select', property: 'minecraft:charge_type', cases: [] } },
  [`${I}special.json`]: { model: { type: 'minecraft:special', base: 'item/x', model: { type: 'minecraft:head' } } },
  [`${I}weird.json`]: { model: { type: 'minecraft:condition', property: 'mod:unknown', on_true: model('item/t'), on_false: model('item/f') } },
});

describe('evaluateItem', () => {
  it('resolves a plain model with tints', () => {
    const r = evaluateItem(pack, 'plain', ctx());
    expect(r.parts).toEqual([{ kind: 'model', model: 'minecraft:item/plain', tints: [{ type: 'minecraft:dye', default: -1 }] }]);
    expect(r.warnings).toEqual([]);
  });

  it('flattens composites and skips empty', () => {
    expect(models(evaluateItem(pack, 'minecraft:combo', ctx()))).toEqual(['minecraft:item/a', 'minecraft:item/b']);
  });

  it('evaluates broken from damage/max_damage', () => {
    expect(models(evaluateItem(pack, 'cond', ctx({ damage: 9, max_damage: 10 })))).toEqual(['minecraft:item/broken']);
    expect(models(evaluateItem(pack, 'cond', ctx({ damage: 1, max_damage: 10 })))).toEqual(['minecraft:item/ok']);
  });

  it('selects on trim material with list cases and fallback', () => {
    const trim = (material: string) => ({ trim: { material, pattern: 'minecraft:sentry' } });
    expect(models(evaluateItem(pack, 'sel', ctx(trim('minecraft:quartz'))))).toEqual(['minecraft:item/trimmed']);
    expect(models(evaluateItem(pack, 'sel', ctx(trim('minecraft:iron'))))).toEqual(['minecraft:item/untrimmed']);
    expect(models(evaluateItem(pack, 'sel', ctx()))).toEqual(['minecraft:item/untrimmed']);
  });

  it('selects on display context', () => {
    expect(models(evaluateItem(pack, 'ctx', ctx()))).toEqual(['minecraft:item/gui']);
    expect(models(evaluateItem(pack, 'ctx', ctx({}, { display: 'ground' })))).toEqual(['minecraft:item/hand']);
  });

  it('range_dispatch picks the highest threshold ≤ value × scale', () => {
    const cmd = (f: number) => ({ custom_model_data: { floats: [f], flags: [], strings: [], colors: [] } });
    expect(models(evaluateItem(pack, 'range', ctx()))).toEqual(['minecraft:item/zero']);
    expect(models(evaluateItem(pack, 'range', ctx(cmd(0.5))))).toEqual(['minecraft:item/one']);
    expect(models(evaluateItem(pack, 'range', ctx(cmd(2))))).toEqual(['minecraft:item/three']);
  });

  it('missing fallback → missing placeholder + warning', () => {
    const r = evaluateItem(pack, 'nofallback', ctx());
    expect(models(r)).toEqual(['<missing>']);
    expect(r.warnings.map((w) => w.code)).toEqual(['MISSING_MODEL']);
  });

  it('special → placeholder carrying the renderer settings (the renderer draws or warns)', () => {
    const r = evaluateItem(pack, 'special', ctx());
    expect(models(r)).toEqual(['<special>']);
    const part = r.parts[0];
    expect(part.kind === 'placeholder' && part.special?.type).toBeTruthy();
    expect(r.warnings).toEqual([]);
  });

  it('unknown property → false + UNSUPPORTED_PROPERTY', () => {
    const r = evaluateItem(pack, 'weird', ctx());
    expect(models(r)).toEqual(['minecraft:item/f']);
    expect(r.warnings[0].code).toBe('UNSUPPORTED_PROPERTY');
  });

  it('item_model component overrides the definition lookup', () => {
    expect(models(evaluateItem(pack, 'cond', ctx({ item_model: 'minecraft:plain' })))).toEqual(['minecraft:item/plain']);
  });

  it('throws UNKNOWN_ITEM for unknown or invalid ids', () => {
    for (const id of ['nope', '../secret', 'A:B']) {
      try {
        evaluateItem(pack, id, ctx());
        expect.unreachable();
      } catch (e) {
        expect((e as RenderError).code).toBe('UNKNOWN_ITEM');
      }
    }
  });
});

describe.skipIf(!hasVanilla)('evaluateItem (vanilla 1.21.11)', () => {
  const v = () => vanillaPack();
  it('diamond sword', () => {
    expect(models(evaluateItem(v(), 'diamond_sword', ctx()))).toEqual(['minecraft:item/diamond_sword']);
  });
  it('bow pull stages', () => {
    expect(models(evaluateItem(v(), 'bow', ctx()))).toEqual(['minecraft:item/bow']);
    expect(models(evaluateItem(v(), 'bow', ctx({}, { use: 1 })))).toEqual(['minecraft:item/bow_pulling_2']);
  });
  it('crossbow charge types', () => {
    expect(models(evaluateItem(v(), 'crossbow', ctx({ charged_projectiles: ['minecraft:arrow'] })))).toEqual(['minecraft:item/crossbow_arrow']);
    expect(models(evaluateItem(v(), 'crossbow', ctx({ charged_projectiles: ['minecraft:firework_rocket'] })))).toEqual(['minecraft:item/crossbow_firework']);
  });
  it('leather helmet trims and dye tint', () => {
    const r = evaluateItem(v(), 'leather_helmet', ctx({ trim: { material: 'minecraft:quartz', pattern: 'minecraft:sentry' } }));
    expect(models(r)).toEqual(['minecraft:item/leather_helmet_quartz_trim']);
    const part = r.parts[0];
    expect(part.kind === 'model' && part.tints.some((t) => t.type === 'minecraft:dye')).toBe(true);
  });
});

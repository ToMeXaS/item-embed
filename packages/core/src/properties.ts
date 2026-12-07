import { stripNs } from './ids';
import type { EvalContext } from './evaluator';
import type { Warning } from './types';

type Node = Record<string, unknown>;
const index = (node: Node) => (typeof node.index === 'number' ? node.index : 0);

function unsupported(warnings: Warning[], kind: string, property: unknown): void {
  warnings.push({ code: 'UNSUPPORTED_PROPERTY', message: `${kind} property "${String(property)}" is not supported; using its default` });
}

export function conditionProperty(node: Node, ctx: EvalContext, warnings: Warning[]): boolean {
  const c = ctx.components;
  switch (stripNs(String(node.property))) {
    case 'using_item':
      return ctx.use > 0;
    case 'damaged':
      return (c.damage ?? 0) > 0;
    case 'broken':
      return c.max_damage !== undefined && (c.damage ?? 0) >= c.max_damage - 1;
    case 'has_component':
      return typeof node.component === 'string' && stripNs(node.component) in c;
    case 'custom_model_data':
      return c.custom_model_data?.flags[index(node)] ?? false;
    case 'selected':
    case 'carried':
    case 'extended_view':
    case 'keybind_down':
    case 'fishing_rod/cast':
    case 'bundle/has_selected_item':
    case 'view_entity':
    case 'component':
      return false;
    default:
      unsupported(warnings, 'condition', node.property);
      return false;
  }
}

export function selectProperty(node: Node, ctx: EvalContext, warnings: Warning[]): string | undefined {
  const c = ctx.components;
  switch (stripNs(String(node.property))) {
    case 'display_context':
      return ctx.display;
    case 'main_hand':
      return 'right';
    case 'charge_type': {
      const projectiles = c.charged_projectiles ?? [];
      if (projectiles.length === 0) return 'none';
      return projectiles.includes('minecraft:firework_rocket') ? 'rocket' : 'arrow';
    }
    case 'trim_material':
      return c.trim?.material;
    case 'custom_model_data':
      return c.custom_model_data?.strings[index(node)];
    case 'local_time':
    case 'context_dimension':
    case 'context_entity_type':
    case 'block_state':
    case 'component':
      return undefined;
    default:
      unsupported(warnings, 'select', node.property);
      return undefined;
  }
}

/** Full bow draw = 20 ticks, so `use` (0–1) maps to 0–20 ticks of use_duration. */
export function rangeProperty(node: Node, ctx: EvalContext, warnings: Warning[]): number {
  const c = ctx.components;
  switch (stripNs(String(node.property))) {
    case 'damage': {
      const damage = c.damage ?? 0;
      if (node.normalize === false) return damage;
      return c.max_damage ? Math.min(1, Math.max(0, damage / c.max_damage)) : 0;
    }
    case 'use_duration':
      return ctx.use * 20;
    case 'crossbow/pull':
      return ctx.use;
    case 'custom_model_data':
      return c.custom_model_data?.floats[index(node)] ?? 0;
    case 'count':
      return node.normalize === false ? 1 : 1 / 64;
    case 'time':
    case 'compass':
    case 'cooldown':
    case 'bundle/fullness':
    case 'use_cycle':
      return 0;
    default:
      unsupported(warnings, 'range_dispatch', node.property);
      return 0;
  }
}

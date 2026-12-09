import { readJson, type Pack } from './pack';
import { assetPath, ITEM_ID_RE, stripNs, withNs } from './ids';
import { RenderError } from './errors';
import { conditionProperty, rangeProperty, selectProperty } from './properties';
import type { Components } from './components';
import type { DisplayContext, Warning } from './types';
import type { Mat4 } from './player/mat4';
import { composeTransforms, transformationMatrix } from './transformation';

export interface EvalContext { components: Components; display: DisplayContext; use: number }
export interface TintSource { type: string; [key: string]: unknown }
/** Item model nodes may carry a transformation (26.x); a part gets the composed matrix of its node and ancestors. */
interface Placed { transform?: Mat4 }
export type ResolvedPart =
  | ({ kind: 'model'; model: string; tints: TintSource[] } & Placed)
  | ({
      kind: 'placeholder';
      reason: 'special' | 'missing';
      /** a special model's base model (display transforms, particle/icon) */
      base?: string;
      /** a special model's renderer settings (its model object: type, texture, kind…) */
      special?: Record<string, unknown>;
    } & Placed);

type Node = Record<string, unknown>;
const MAX_NESTING = 64;
const isNode = (v: unknown): v is Node => typeof v === 'object' && v !== null && !Array.isArray(v);
const toArray = (v: unknown): unknown[] => (Array.isArray(v) ? v : [v]);

function sameValue(when: unknown, value: string): boolean {
  if (typeof when !== 'string') return false;
  return when === value || (value.includes(':') && withNs(when) === value);
}

export function evaluateItem(pack: Pack, itemId: string, ctx: EvalContext): { parts: ResolvedPart[]; warnings: Warning[] } {
  const id = ctx.components.item_model ?? withNs(itemId);
  if (!ITEM_ID_RE.test(id) || id.includes('..')) throw new RenderError('UNKNOWN_ITEM', `invalid item id "${itemId}"`);
  const def = readJson(pack, assetPath(id, 'items', '.json'));
  if (!isNode(def) || def.model === undefined) throw new RenderError('UNKNOWN_ITEM', `no item definition for ${id} in pack ${pack.id}`);
  const parts: ResolvedPart[] = [];
  const warnings: Warning[] = [];
  evalNode(def.model, ctx, parts, warnings, 0, undefined);
  return { parts, warnings };
}

function evalNode(node: unknown, ctx: EvalContext, parts: ResolvedPart[], warnings: Warning[], depth: number, parent: Mat4 | undefined): void {
  if (depth > MAX_NESTING) throw new RenderError('INTERNAL', `item model nested deeper than ${MAX_NESTING}`);
  const transform = isNode(node) ? composeTransforms(parent, transformationMatrix(node.transformation)) : parent;
  const placed = transform ? { transform } : {};
  const next = (n: unknown) => evalNode(n, ctx, parts, warnings, depth + 1, transform);
  if (!isNode(node)) {
    parts.push({ kind: 'placeholder', reason: 'missing', ...placed });
    warnings.push({ code: 'MISSING_MODEL', message: 'item model branch has no model (missing fallback)' });
    return;
  }
  switch (stripNs(String(node.type))) {
    case 'model':
      parts.push({ kind: 'model', model: withNs(String(node.model)), tints: Array.isArray(node.tints) ? (node.tints as TintSource[]) : [], ...placed });
      return;
    case 'composite':
      for (const child of toArray(node.models ?? [])) next(child);
      return;
    case 'condition':
      next(conditionProperty(node, ctx, warnings) ? node.on_true : node.on_false);
      return;
    case 'select': {
      const value = selectProperty(node, ctx, warnings);
      const cases = Array.isArray(node.cases) ? (node.cases as Node[]) : [];
      const match = value === undefined ? undefined : cases.find((c) => toArray(c.when).some((w) => sameValue(w, value)));
      next(match ? match.model : node.fallback);
      return;
    }
    case 'range_dispatch': {
      const scale = typeof node.scale === 'number' ? node.scale : 1;
      const value = rangeProperty(node, ctx, warnings) * scale;
      const entries = (Array.isArray(node.entries) ? (node.entries as Node[]) : [])
        .filter((e) => typeof e.threshold === 'number')
        .sort((a, b) => (a.threshold as number) - (b.threshold as number));
      let chosen: unknown;
      for (const e of entries) if (value >= (e.threshold as number)) chosen = e.model;
      next(chosen ?? node.fallback);
      return;
    }
    case 'empty':
    case 'bundle/selected_item':
      return;
    case 'special': {
      // drawn by the renderer when it supports the type (it warns otherwise)
      parts.push({
        kind: 'placeholder',
        reason: 'special',
        special: isNode(node.model) ? node.model : { type: 'unknown' },
        ...(typeof node.base === 'string' ? { base: withNs(node.base) } : {}),
        ...placed,
      });
      return;
    }
    default:
      parts.push({ kind: 'placeholder', reason: 'missing', ...placed });
      warnings.push({ code: 'MISSING_MODEL', message: `unknown item model type "${String(node.type)}"` });
  }
}

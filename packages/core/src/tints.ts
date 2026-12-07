import type { Pack } from './pack';
import type { EvalContext, TintSource } from './evaluator';
import { parseColor } from './colors';
import { stripNs } from './ids';
import { loadTexture } from './textures';
import { WHITE } from './geometry';

const clamp01 = (n: number) => Math.min(1, Math.max(0, n));
const num = (v: unknown, fallback: number) => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);

export function resolveTint(src: TintSource, ctx: EvalContext, pack: Pack): number {
  const c = ctx.components;
  const fallback = parseColor(src.default) ?? WHITE;
  switch (stripNs(String(src.type))) {
    case 'constant':
      return parseColor(src.value) ?? WHITE;
    case 'dye':
      return c.dyed_color ?? fallback;
    case 'potion':
      return c.potion_contents?.custom_color ?? fallback;
    case 'custom_model_data':
      return c.custom_model_data?.colors[num(src.index, 0)] ?? fallback;
    case 'grass':
      return grassColor(pack, num(src.temperature, 0.5), num(src.downfall, 1));
    default:
      return fallback; // firework, map_color, team: defaults in v1
  }
}

function grassColor(pack: Pack, temperature: number, downfall: number): number {
  const { image, missing } = loadTexture(pack, 'minecraft:colormap/grass');
  if (missing) return 0x91bd59;
  const t = clamp01(temperature);
  const d = clamp01(downfall) * t;
  const x = Math.floor((1 - t) * (image.width - 1));
  const y = Math.floor((1 - d) * (image.height - 1));
  const i = (y * image.width + x) * 4;
  return (image.data[i] << 16) | (image.data[i + 1] << 8) | image.data[i + 2];
}

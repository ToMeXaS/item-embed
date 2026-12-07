/** Minecraft colours: signed/unsigned ARGB int, or [r, g, b] floats 0–1. Returns 0xRRGGBB. */
export function parseColor(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return (value >>> 0) & 0xffffff;
  if (Array.isArray(value) && value.length >= 3 && value.every((n) => typeof n === 'number')) {
    const [r, g, b] = value.slice(0, 3).map((n: number) => Math.round(Math.min(1, Math.max(0, n)) * 255));
    return (r << 16) | (g << 8) | b;
  }
  return undefined;
}

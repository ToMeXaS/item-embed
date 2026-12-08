/** Minecraft colours: signed/unsigned ARGB int, or [r, g, b] floats 0–1. Returns 0xRRGGBB. */
export function parseColor(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return (value >>> 0) & 0xffffff;
  if (Array.isArray(value) && value.length >= 3 && value.every((n) => typeof n === 'number')) {
    const [r, g, b] = value.slice(0, 3).map((n: number) => Math.round(Math.min(1, Math.max(0, n)) * 255));
    return (r << 16) | (g << 8) | b;
  }
  return undefined;
}

/** Minecraft's dye colours (DyeColor.textureDiffuseColor): banner and shield layers, by dye name. */
export const DYE_COLORS: Readonly<Record<string, number>> = {
  white: 0xf9fffe, orange: 0xf9801d, magenta: 0xc74ebd, light_blue: 0x3ab3da,
  yellow: 0xfed83d, lime: 0x80c71f, pink: 0xf38baa, gray: 0x474f52,
  light_gray: 0x9d9d97, cyan: 0x169c9c, purple: 0x8932b8, blue: 0x3c44aa,
  brown: 0x835432, green: 0x5e7c16, red: 0xb02e26, black: 0x1d1d21,
};

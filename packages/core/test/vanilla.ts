import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { loadPackFromPath } from '../src/node';
import type { Pack } from '../src/pack';
import VERSIONS from '../../../minecraft-version.json';

/** The Minecraft version the renderer targets (minecraft-version.json). */
export const MC_VERSION = VERSIONS.minecraft;

export const VANILLA_DIR =
  process.env.VANILLA_DIR ?? fileURLToPath(new URL(`../../../.cache/vanilla-${MC_VERSION}`, import.meta.url));
export const hasVanilla = existsSync(`${VANILLA_DIR}/assets/minecraft/items`);

if (!hasVanilla) console.warn(`[vanilla] ${MC_VERSION} assets missing — run pnpm fetch-vanilla to enable vanilla tests`);

let cached: Pack | undefined;
export function vanillaPack(): Pack {
  return (cached ??= loadPackFromPath('vanilla', VANILLA_DIR));
}

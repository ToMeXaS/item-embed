import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { loadPackFromPath } from '../src/node';
import type { Pack } from '../src/pack';

export const VANILLA_DIR =
  process.env.VANILLA_DIR ?? fileURLToPath(new URL('../../../.cache/vanilla-1.21.11', import.meta.url));
export const hasVanilla = existsSync(`${VANILLA_DIR}/assets/minecraft/items`);

if (!hasVanilla) console.warn('[vanilla] 1.21.11 assets missing — run `pnpm fetch-vanilla` to enable vanilla tests');

let cached: Pack | undefined;
export function vanillaPack(): Pack {
  return (cached ??= loadPackFromPath('vanilla', VANILLA_DIR));
}

import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export interface PackConfig { id: string; path: string; parent?: string }

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));

export function loadConfig(env: NodeJS.ProcessEnv = process.env) {
  const packsFile = resolve(env.PACKS_CONFIG ?? resolve(ROOT, 'packs/packs.json'));
  const packs: PackConfig[] = existsSync(packsFile)
    ? (JSON.parse(readFileSync(packsFile, 'utf8')).packs as PackConfig[]).map((p) => ({ ...p, path: resolve(dirname(packsFile), p.path) }))
    : [];
  return {
    port: Number(env.PORT ?? 3000),
    vanillaDir: resolve(env.VANILLA_DIR ?? resolve(ROOT, '.cache/vanilla-1.21.11')),
    viewerDir: resolve(env.VIEWER_DIR ?? resolve(ROOT, 'packages/viewer/dist')),
    packsFile,
    packs,
  };
}

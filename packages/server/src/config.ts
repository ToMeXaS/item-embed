import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** A pack the ItemEmbed plugin uploads through the API, authorized by the token in the `tokenEnv` variable. */
export interface PackConfig {
  id: string;
  upload: { tokenEnv: string };
  parent?: string;
}

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
/** The Minecraft version the renderer targets (minecraft-version.json at the repo root). */
const MC_VERSION: string = JSON.parse(readFileSync(resolve(ROOT, 'minecraft-version.json'), 'utf8')).minecraft;
const ID_RE = /^[a-z0-9_-]{1,64}$/;
const ENV_NAME_RE = /^[A-Za-z_][A-Za-z0-9_]{0,127}$/;

/** Validates packs.json content. */
export function parsePackConfigs(raw: unknown): PackConfig[] {
  const list = (raw as { packs?: unknown } | null)?.packs ?? [];
  if (!Array.isArray(list)) throw new Error('packs.json: "packs" must be an array');
  return list.map((entry: Record<string, unknown>, i) => {
    const at = `packs.json: packs[${i}]`;
    const { id, upload, parent } = entry ?? {};
    if (typeof id !== 'string' || !ID_RE.test(id)) throw new Error(`${at}: "id" must match ${ID_RE}`);
    if (entry.url !== undefined || entry.path !== undefined || upload === undefined) {
      throw new Error(`${at} (${id}): packs come from the ItemEmbed plugin; declare "upload": { "tokenEnv": "<variable holding its token>" }`);
    }
    const tokenEnv = (upload as { tokenEnv?: unknown } | null)?.tokenEnv;
    if (typeof tokenEnv !== 'string' || !ENV_NAME_RE.test(tokenEnv)) throw new Error(`${at} (${id}): "upload.tokenEnv" must name an environment variable`);
    const out: PackConfig = { id, upload: { tokenEnv } };
    if (parent !== undefined) {
      if (typeof parent !== 'string') throw new Error(`${at} (${id}): "parent" must be a string`);
      out.parent = parent;
    }
    return out;
  });
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env) {
  const packsFile = resolve(env.PACKS_CONFIG ?? resolve(ROOT, 'packs/packs.json'));
  const packs = existsSync(packsFile) ? parsePackConfigs(JSON.parse(readFileSync(packsFile, 'utf8'))) : [];
  return {
    port: Number(env.PORT ?? 3000),
    vanillaDir: resolve(env.VANILLA_DIR ?? resolve(ROOT, `.cache/vanilla-${MC_VERSION}`)),
    viewerDir: resolve(env.VIEWER_DIR ?? resolve(ROOT, 'packages/viewer/dist')),
    /** Uploaded packs and manifests (DATA_DIR/packs/<id>/). */
    dataDir: resolve(env.DATA_DIR ?? resolve(ROOT, '.data')),
    packsFile,
    packs,
  };
}

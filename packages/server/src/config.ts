import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * A pack is uploaded through the API by the ItemEmbed plugin (`upload`, authorized by the token in `tokenEnv`), or
 * a local folder/zip (`path`, reloaded when it changes unless `watch: false`; for tests and development).
 */
export interface PackConfig {
  id: string;
  path?: string;
  upload?: { tokenEnv: string };
  watch?: boolean;
  parent?: string;
}

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
/** The Minecraft version the renderer targets (minecraft-version.json at the repo root). */
const MC_VERSION: string = JSON.parse(readFileSync(resolve(ROOT, 'minecraft-version.json'), 'utf8')).minecraft;
const ID_RE = /^[a-z0-9_-]{1,64}$/;
const ENV_NAME_RE = /^[A-Za-z_][A-Za-z0-9_]{0,127}$/;

/** Validates packs.json content; relative paths resolve against the file's directory. */
export function parsePackConfigs(raw: unknown, baseDir: string): PackConfig[] {
  const list = (raw as { packs?: unknown } | null)?.packs ?? [];
  if (!Array.isArray(list)) throw new Error('packs.json: "packs" must be an array');
  return list.map((entry: Record<string, unknown>, i) => {
    const at = `packs.json: packs[${i}]`;
    const { id, path, upload, watch, parent } = entry ?? {};
    if (typeof id !== 'string' || !ID_RE.test(id)) throw new Error(`${at}: "id" must match ${ID_RE}`);
    if (entry.url !== undefined) throw new Error(`${at} (${id}): URL packs are not supported; let the ItemEmbed plugin upload the pack ("upload": { "tokenEnv": ... })`);
    if ([path, upload].filter((v) => v !== undefined).length !== 1) throw new Error(`${at} (${id}): set exactly one of "upload" or "path"`);
    const out: PackConfig = { id };
    if (upload !== undefined) {
      const tokenEnv = (upload as { tokenEnv?: unknown } | null)?.tokenEnv;
      if (typeof tokenEnv !== "string" || !ENV_NAME_RE.test(tokenEnv)) throw new Error(`${at} (${id}): "upload.tokenEnv" must name an environment variable`);
      out.upload = { tokenEnv };
    } else {
      if (typeof path !== 'string' || !path) throw new Error(`${at} (${id}): "path" must be a string`);
      out.path = resolve(baseDir, path);
    }
    if (watch !== undefined) {
      if (typeof watch !== "boolean") throw new Error(`${at} (${id}): "watch" must be true or false`);
      out.watch = watch;
    }
    if (parent !== undefined) {
      if (typeof parent !== 'string') throw new Error(`${at} (${id}): "parent" must be a string`);
      out.parent = parent;
    }
    return out;
  });
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env) {
  const packsFile = resolve(env.PACKS_CONFIG ?? resolve(ROOT, 'packs/packs.json'));
  const packs = existsSync(packsFile) ? parsePackConfigs(JSON.parse(readFileSync(packsFile, 'utf8')), dirname(packsFile)) : [];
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

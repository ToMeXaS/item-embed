import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** A pack is either a local folder/zip (`path`) or kept in sync with a URL (`url`, e.g. Nexo's self-host). */
export interface PackConfig { id: string; path?: string; url?: string; parent?: string; refreshSeconds?: number }

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
/** The Minecraft version the renderer targets (minecraft-version.json at the repo root). */
const MC_VERSION: string = JSON.parse(readFileSync(resolve(ROOT, 'minecraft-version.json'), 'utf8')).minecraft;
const ID_RE = /^[a-z0-9_-]{1,64}$/;
const MIN_REFRESH_SECONDS = 10;

/** Validates packs.json content; relative paths resolve against the file's directory. */
export function parsePackConfigs(raw: unknown, baseDir: string): PackConfig[] {
  const list = (raw as { packs?: unknown } | null)?.packs ?? [];
  if (!Array.isArray(list)) throw new Error('packs.json: "packs" must be an array');
  return list.map((entry: Record<string, unknown>, i) => {
    const at = `packs.json: packs[${i}]`;
    const { id, path, url, parent, refreshSeconds } = entry ?? {};
    if (typeof id !== 'string' || !ID_RE.test(id)) throw new Error(`${at}: "id" must match ${ID_RE}`);
    if ((path === undefined) === (url === undefined)) throw new Error(`${at} (${id}): set exactly one of "path" or "url"`);
    const out: PackConfig = { id };
    if (path !== undefined) {
      if (typeof path !== 'string' || !path) throw new Error(`${at} (${id}): "path" must be a string`);
      out.path = resolve(baseDir, path);
    } else {
      let parsed: URL;
      try {
        parsed = new URL(String(url));
      } catch {
        throw new Error(`${at} (${id}): "url" is not a valid URL`);
      }
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') throw new Error(`${at} (${id}): "url" must be http(s)`);
      out.url = String(url);
    }
    if (parent !== undefined) {
      if (typeof parent !== 'string') throw new Error(`${at} (${id}): "parent" must be a string`);
      out.parent = parent;
    }
    if (refreshSeconds !== undefined) {
      if (typeof refreshSeconds !== 'number' || !(refreshSeconds >= MIN_REFRESH_SECONDS)) {
        throw new Error(`${at} (${id}): "refreshSeconds" must be a number ≥ ${MIN_REFRESH_SECONDS}`);
      }
      out.refreshSeconds = refreshSeconds;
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
    /** Last good copy of each URL-backed pack. */
    packCacheDir: resolve(env.PACK_CACHE_DIR ?? resolve(ROOT, '.cache/packs')),
    packsFile,
    packs,
  };
}

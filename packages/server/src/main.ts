import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { loadPackFromPath } from '@mcr/core/node';
import { loadConfig } from './config';
import { PackRegistry } from './registry';
import { RemotePackSource } from './remote-pack';
import { buildApp } from './app';
import { SkinResolver } from './skins';
import { rendererVersion } from './version';
import { UrlPackCache } from './url-packs';
import { packFromUpload, UploadStore } from './upload-store';
import { watchPack } from './watch';
import { LayeredPack, parseManifest } from '@mcr/core';
import { fileURLToPath } from 'node:url';

// secrets such as upload tokens can live in the repo's .env (gitignored); the real environment wins
const envFile = fileURLToPath(new URL('../../../.env', import.meta.url));
if (existsSync(envFile)) process.loadEnvFile(envFile);

const config = loadConfig();
if (!existsSync(config.vanillaDir)) {
  console.error(`vanilla assets not found at ${config.vanillaDir} — run \`pnpm fetch-vanilla\` first`);
  process.exit(1);
}
const registry = new PackRegistry(loadPackFromPath('vanilla', config.vanillaDir));
const sources = new Map<string, RemotePackSource>();

const store = new UploadStore(config.dataDir);
const uploadTokens = new Map<string, string | undefined>();

for (const p of config.packs) {
  const parent = p.parent ?? 'vanilla';
  if (p.upload) {
    // uploaded through the API: the last upload from DATA_DIR (empty until the first one)
    const token = process.env[p.upload.tokenEnv] || undefined;
    if (!token) console.warn(`pack ${p.id}: ${p.upload.tokenEnv} is not set; uploads to it are refused`);
    uploadTokens.set(p.id, token);
    const stored = store.load(p.id);
    const pack = packFromUpload(p.id, stored.zip, stored.manifest);
    let manifest;
    try {
      manifest = stored.manifest !== undefined ? parseManifest(stored.manifest, new LayeredPack(p.id, [pack, registry.get(parent)])) : undefined;
    } catch (e) {
      console.warn(`pack ${p.id}: stored manifest ignored: ${(e as Error).message}`);
    }
    registry.add(pack, parent, manifest);
    continue;
  }
  if (p.path) {
    const path = p.path;
    registry.add(loadPackFromPath(p.id, path), parent);
    if (p.watch !== false) {
      // reload when the file changes (e.g. /nexo reload rewriting plugins/Nexo/pack/pack.zip); keep the last good copy
      watchPack(path, () => {
        try {
          registry.replace(loadPackFromPath(p.id, path));
          console.log(`pack ${p.id}: reloaded from ${path}`);
        } catch (e) {
          console.warn(`pack ${p.id}: reload failed, keeping the previous version: ${(e as Error).message}`);
        }
      });
    }
    continue;
  }
  const source = new RemotePackSource(
    { id: p.id, url: p.url!, cacheFile: join(config.packCacheDir, `${p.id}.zip`), refreshMs: (p.refreshSeconds ?? 60) * 1000 },
    (pack) => registry.replace(pack),
  );
  try {
    registry.add(await source.init(), parent);
  } catch (e) {
    // Unreachable URL and no cached copy yet: serve everything else, report this pack as missing.
    console.error(`pack ${p.id}: ${(e as Error).message} — skipped (no cached copy)`);
    continue;
  }
  source.start();
  sources.set(p.id, source);
}

const vanilla = registry.get('vanilla');
const skins = new SkinResolver({
  defaults: {
    classic: vanilla.read('assets/minecraft/textures/entity/player/wide/steve.png')!,
    slim: vanilla.read('assets/minecraft/textures/entity/player/slim/alex.png')!,
  },
  allowedHosts: (process.env.SKIN_HOSTS ?? '').split(',').map((h) => h.trim()).filter(Boolean),
});

// Mesh caches/ETags are tied to the renderer's code, so a renderer update reaches browsers immediately.
const version = rendererVersion(
  [fileURLToPath(new URL('../../core/src', import.meta.url)), fileURLToPath(new URL('.', import.meta.url))],
  process.env.RENDERER_VERSION,
);
// Anonymous URL-addressed packs (pack=https://…). UNSAFE_ALLOW_PRIVATE_PACK_URLS is for local development only:
// it allows http and private addresses (e.g. a Nexo self-host on localhost) and must never be set publicly.
const unsafeLocal = process.env.UNSAFE_ALLOW_PRIVATE_PACK_URLS === '1';
const urlPacks = process.env.URL_PACKS === 'off' ? undefined : new UrlPackCache({ base: vanilla, allowInsecure: unsafeLocal });
if (unsafeLocal) console.warn('UNSAFE_ALLOW_PRIVATE_PACK_URLS=1: URL packs may be fetched over http and from private addresses');
const uploads = uploadTokens.size ? { store, tokens: uploadTokens } : undefined;
const app = buildApp({ registry, sources, skins, urlPacks, uploads, rendererVersion: version, viewerDir: existsSync(config.viewerDir) ? config.viewerDir : undefined });
await app.listen({ port: config.port, host: '0.0.0.0' });
console.log(`renderer ${version}; packs: ${registry.ids().join(', ')}${sources.size ? ` (URL-backed: ${[...sources.keys()].join(', ')})` : ''}`);

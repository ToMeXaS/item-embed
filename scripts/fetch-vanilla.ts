import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync, existsSync, rmSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { unzipSync } from 'fflate';

const VERSION: string = JSON.parse(readFileSync(new URL('../minecraft-version.json', import.meta.url), 'utf8')).minecraft;
const MANIFEST = 'https://piston-meta.mojang.com/mc/game/version_manifest_v2.json';
const ROOT = fileURLToPath(new URL('..', import.meta.url));
const OUT = join(ROOT, '.cache', `vanilla-${VERSION}`);
const KEEP = /^assets\/minecraft\/(items|models|textures|equipment|blockstates)\/.+[^/]$/;

async function getJson<T>(url: string): Promise<T> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`GET ${url} → ${res.status}`);
  return (await res.json()) as T;
}

async function main(): Promise<void> {
  const marker = join(OUT, '.complete');
  if (existsSync(marker) && !process.argv.includes('--force')) {
    console.log(`vanilla ${VERSION} already present at ${OUT} (use --force to refetch)`);
    return;
  }
  const manifest = await getJson<{ versions: { id: string; url: string }[] }>(MANIFEST);
  const entry = manifest.versions.find((v) => v.id === VERSION);
  if (!entry) throw new Error(`version ${VERSION} not in Mojang manifest`);
  const version = await getJson<{ downloads: { client: { url: string; sha1: string } } }>(entry.url);
  const { url, sha1 } = version.downloads.client;

  console.log(`downloading client ${VERSION}…`);
  const res = await fetch(url);
  if (!res.ok) throw new Error(`GET ${url} → ${res.status}`);
  const jar = new Uint8Array(await res.arrayBuffer());
  const actual = createHash('sha1').update(jar).digest('hex');
  if (actual !== sha1) throw new Error(`client jar sha1 mismatch: ${actual} != ${sha1}`);

  rmSync(OUT, { recursive: true, force: true });
  const files = unzipSync(jar, { filter: (f) => KEEP.test(f.name) });
  for (const [name, data] of Object.entries(files)) {
    const target = join(OUT, name);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, data);
  }
  writeFileSync(marker, `${VERSION}\n`);
  console.log(`extracted ${Object.keys(files).length} files to ${OUT}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

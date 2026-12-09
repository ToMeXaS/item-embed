import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { createHash } from 'node:crypto';
import { unzipSync } from 'fflate';
import { MemoryPack, type Pack } from './pack';

/** Loads a resource pack (directory or .zip) fully into memory. */
export function loadPackFromPath(id: string, path: string): Pack {
  if (path.toLowerCase().endsWith('.zip')) return loadPackFromZip(id, new Uint8Array(readFileSync(path)));
  const files = new Map<string, Uint8Array>();
  walk(path, (file) => files.set(relative(path, file).split(sep).join('/'), new Uint8Array(readFileSync(file))));
  return new MemoryPack(id, files, hashFiles(files));
}

export class PackLimitError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PackLimitError';
  }
}

export interface ZipLimits { maxEntries?: number; maxUncompressedBytes?: number }

/** Only what rendering reads; shaders, sounds, fonts, lang… are dropped. */
const RENDER_PATH = /^(pack\.mcmeta|assets\/[a-z0-9_.-]+\/(items|models|textures|equipment|blockstates)\/.+)$/;

/** Normalized entry name, or undefined for directories, absolute paths and traversal attempts. */
function safeEntryName(raw: string): string | undefined {
  const name = raw.replace(/\\/g, '/');
  if (name.endsWith('/') || name.startsWith('/') || /^[a-zA-Z]:/.test(name)) return undefined;
  if (name.split('/').some((seg) => seg === '..' || seg === '.')) return undefined;
  return name;
}

/**
 * Loads an untrusted resource-pack zip: rejects archives over the limits (zip-bomb guard, checked from the
 * zip directory before inflating), skips unsafe entry names and keeps only render-relevant files.
 */
export function loadPackFromZip(id: string, bytes: Uint8Array, limits: ZipLimits = {}): Pack {
  const maxEntries = limits.maxEntries ?? 50_000;
  const maxBytes = limits.maxUncompressedBytes ?? 512 * 1024 * 1024;
  let entries = 0;
  let total = 0;
  const unzipped = unzipSync(bytes, {
    filter: (file) => {
      if (++entries > maxEntries) throw new PackLimitError(`pack ${id} has more than ${maxEntries} entries`);
      const name = safeEntryName(file.name);
      if (!name || !RENDER_PATH.test(name)) return false;
      total += file.originalSize;
      if (total > maxBytes) throw new PackLimitError(`pack ${id} unpacks to more than ${maxBytes} bytes`);
      return true;
    },
  });
  const files = new Map<string, Uint8Array>();
  for (const [raw, data] of Object.entries(unzipped)) files.set(safeEntryName(raw)!, data);
  return new MemoryPack(id, files, hashFiles(files));
}

function walk(dir: string, visit: (file: string) => void): void {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) walk(full, visit);
    else visit(full);
  }
}

function hashFiles(files: Map<string, Uint8Array>): string {
  const hash = createHash('sha1');
  for (const key of [...files.keys()].sort()) {
    hash.update(key);
    hash.update(files.get(key)!);
  }
  return hash.digest('hex').slice(0, 12);
}

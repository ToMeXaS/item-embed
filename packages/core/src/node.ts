import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { createHash } from 'node:crypto';
import { unzipSync } from 'fflate';
import { MemoryPack, type Pack } from './pack';

/** Loads a resource pack (directory or .zip) fully into memory. */
export function loadPackFromPath(id: string, path: string): Pack {
  const files = new Map<string, Uint8Array>();
  if (path.toLowerCase().endsWith('.zip')) {
    const entries = unzipSync(new Uint8Array(readFileSync(path)));
    for (const [name, data] of Object.entries(entries)) if (!name.endsWith('/')) files.set(name, data);
  } else {
    walk(path, (file) => files.set(relative(path, file).split(sep).join('/'), new Uint8Array(readFileSync(file))));
  }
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

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { MemoryPack, type Pack } from '@mcr/core';
import { loadPackFromZip } from '@mcr/core/node';

/** What an uploadable pack has on disk: its zip and its item manifest (parsed JSON), each optional. */
export interface StoredUpload { zip?: Uint8Array; manifest?: unknown }

/**
 * Uploaded packs on disk: DATA_DIR/packs/<id>/{pack.zip,manifest.json}. A save writes a complete new directory next
 * to the old one and renames it into place, so a crash mid-save never leaves a half-written pack. Parts not given
 * to save() are carried over from the current version.
 */
export class UploadStore {
  private readonly root: string;

  constructor(dataDir: string) {
    this.root = join(dataDir, 'packs');
  }

  load(id: string): StoredUpload {
    const dir = join(this.root, id);
    const out: StoredUpload = {};
    if (existsSync(join(dir, 'pack.zip'))) out.zip = new Uint8Array(readFileSync(join(dir, 'pack.zip')));
    if (existsSync(join(dir, 'manifest.json'))) out.manifest = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8'));
    return out;
  }

  save(id: string, next: StoredUpload): void {
    const merged = { ...this.load(id), ...next };
    mkdirSync(this.root, { recursive: true });
    const dir = join(this.root, id);
    const tmp = join(this.root, `.${id}.${process.pid}.${Date.now()}.tmp`);
    const old = join(this.root, `.${id}.${process.pid}.${Date.now()}.old`);
    mkdirSync(tmp);
    try {
      if (merged.zip) writeFileSync(join(tmp, 'pack.zip'), merged.zip);
      if (merged.manifest !== undefined) writeFileSync(join(tmp, 'manifest.json'), JSON.stringify(merged.manifest));
      if (existsSync(dir)) renameSync(dir, old);
      renameSync(tmp, dir);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
      rmSync(old, { recursive: true, force: true });
    }
  }
}

/**
 * The pack an upload serves: the zip's files (an empty pack before the first upload), with a hash over the zip and
 * the manifest so either change moves every cache key and ETag.
 */
export function packFromUpload(id: string, zip: Uint8Array | undefined, manifest: unknown): Pack {
  const hash = createHash('sha1');
  if (zip) hash.update(zip);
  hash.update(JSON.stringify(manifest ?? null));
  const digest = hash.digest('hex');
  if (!zip) return new MemoryPack(id, new Map(), digest);
  const loaded = loadPackFromZip(id, zip);
  const files = new Map(loaded.list('').map((p) => [p, loaded.read(p)!]));
  return new MemoryPack(id, files, digest);
}

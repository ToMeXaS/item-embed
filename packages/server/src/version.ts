import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

/**
 * Identifies the renderer's code. It is part of every mesh cache key and ETag, so after any renderer change a
 * browser revalidating an older cached mesh gets the new one instead of "304 Not Modified". The default is a
 * hash of the given source trees (core renders the meshes, server serializes them); `override` (env
 * RENDERER_VERSION, e.g. a release tag) wins when set.
 */
export function rendererVersion(sourceDirs: string[], override?: string): string {
  if (override) return override;
  const hash = createHash('sha1');
  for (const root of sourceDirs) {
    if (!existsSync(root)) continue;
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const full = join(dir, name);
        if (statSync(full).isDirectory()) walk(full);
        else files.push(full);
      }
    };
    walk(root);
    for (const file of files.sort()) {
      hash.update(relative(root, file).split(sep).join('/'));
      hash.update(readFileSync(file));
    }
  }
  return hash.digest('hex').slice(0, 12);
}

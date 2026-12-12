import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Vec3 } from '@mcr/core';

/** Scene names: what /itemembed scene upload <name> accepts, and safe as file names. */
export const SCENE_NAME = /^[a-z0-9][a-z0-9_-]{0,63}$/;

/** `facing`: Minecraft yaw degrees (0-360) the uploader was looking, when the upload said. */
export interface SceneInfo { name: string; size: Vec3; blocks: number; hash: string; facing?: number }

/**
 * A ?facing= value as stored: Minecraft yaw degrees turned into 0-360, to a tenth. Undefined when absent; null when
 * it isn't a number.
 */
export function parseFacing(raw: unknown): number | undefined | null {
  if (raw === undefined || raw === '') return undefined;
  const deg = typeof raw === 'string' && /^\s*-?\d+(\.\d+)?\s*$/.test(raw) ? Number(raw) : NaN;
  if (!Number.isFinite(deg)) return null;
  const turned = Math.round((((deg % 360) + 360) % 360) * 10) / 10;
  return turned === 360 ? 0 : turned;
}

/**
 * Uploaded schematics: DATA_DIR/scenes/<pack>/<name>.schem, with <name>.json holding its size, block count and
 * content hash (so listing never re-parses files). Kept apart from DATA_DIR/packs/<pack>/, which pack uploads
 * replace as a whole. Each file is written to a temporary name and renamed into place.
 */
export class SceneStore {
  private readonly root: string;

  constructor(dataDir: string) {
    this.root = join(dataDir, 'scenes');
  }

  private dir(pack: string): string {
    return join(this.root, pack);
  }

  save(pack: string, name: string, bytes: Uint8Array, info: { size: Vec3; blocks: number; facing?: number }): SceneInfo {
    if (!SCENE_NAME.test(name)) throw new Error(`bad scene name "${name}"`);
    const dir = this.dir(pack);
    mkdirSync(dir, { recursive: true });
    const full: SceneInfo = { name, ...info, hash: createHash('sha1').update(bytes).digest('hex').slice(0, 16) };
    const tmp = join(dir, `.${name}.${process.pid}.${Date.now()}.tmp`);
    writeFileSync(tmp, bytes);
    renameSync(tmp, join(dir, `${name}.schem`));
    writeFileSync(tmp, JSON.stringify(full));
    renameSync(tmp, join(dir, `${name}.json`));
    return full;
  }

  info(pack: string, name: string): SceneInfo | undefined {
    if (!SCENE_NAME.test(name)) return undefined;
    const json = join(this.dir(pack), `${name}.json`);
    if (!existsSync(json) || !existsSync(join(this.dir(pack), `${name}.schem`))) return undefined;
    return JSON.parse(readFileSync(json, 'utf8')) as SceneInfo;
  }

  list(pack: string): SceneInfo[] {
    const dir = this.dir(pack);
    if (!existsSync(dir)) return [];
    return readdirSync(dir)
      .filter((f) => f.endsWith('.json') && !f.startsWith('.'))
      .map((f) => this.info(pack, f.slice(0, -'.json'.length)))
      .filter((s): s is SceneInfo => !!s)
      .sort((a, b) => (a.name < b.name ? -1 : 1));
  }

  /** Removes a scene's files; false when there was no such scene. */
  delete(pack: string, name: string): boolean {
    if (!this.info(pack, name)) return false;
    // the description first: without it the scene is no longer listed, even if removing the file then fails
    rmSync(join(this.dir(pack), `${name}.json`), { force: true });
    rmSync(join(this.dir(pack), `${name}.schem`), { force: true });
    return true;
  }

  read(pack: string, name: string): Uint8Array | undefined {
    if (!SCENE_NAME.test(name)) return undefined;
    const path = join(this.dir(pack), `${name}.schem`);
    return existsSync(path) ? new Uint8Array(readFileSync(path)) : undefined;
  }
}

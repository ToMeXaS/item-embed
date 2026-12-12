import { createHash, timingSafeEqual } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import multipart from '@fastify/multipart';
import { LayeredPack, listItems, parseManifest, parseSchematic, RenderError, SchemError, solidBlockCount, unknownBlockWarnings, type ItemManifest, type Pack } from '@mcr/core';
import { parseFacing, SCENE_NAME, type SceneStore } from './scene-store';
import { PackLimitError } from '@mcr/core/node';
import type { PackRegistry } from './registry';
import { packFromUpload, type UploadStore } from './upload-store';

export interface UploadOptions {
  store: UploadStore;
  /** Uploadable packs: id → token (undefined when its token env var is unset: uploads refused). */
  tokens: ReadonlyMap<string, string | undefined>;
  /** Largest accepted pack zip (default 250 MiB, Minecraft's own server-pack limit). */
  maxPackBytes?: number;
  /** Enables PUT /api/packs/:id/scenes/:name (schematic backdrops for the playground). */
  scenes?: SceneStore;
  /** Largest accepted .schem file (default 20 MiB). */
  maxSceneBytes?: number;
  now?: () => number;
}

const MAX_FAILURES = 10;
const FAILURE_WINDOW_MS = 60_000;
const MAX_MANIFEST_BYTES = 8 * 1024 * 1024;

class UploadError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) {
    super(message);
  }
}

/** Equal-time comparison of two secrets (hashed first, so different lengths leak nothing either). */
function sameSecret(a: string, b: string): boolean {
  const h = (s: string) => createHash('sha256').update(s).digest();
  return timingSafeEqual(h(a), h(b));
}

/** The registry pack as it would be with `pack` (and its manifest) swapped in: for validating before the swap. */
function layered(registry: PackRegistry, id: string, pack: Pack): Pack {
  const parentId = registry.parentOf(id);
  return parentId ? new LayeredPack(id, [pack, registry.get(parentId)]) : pack;
}

/**
 * Self-hosted pack uploads: PUT /api/packs/:id (a zip, or multipart with `pack` and an optional `manifest`) and
 * PUT /api/packs/:id/manifest. Each uploadable pack has its own token; everything is validated before the stored
 * and live pack are replaced together.
 */
export async function registerUploadRoutes(app: FastifyInstance, registry: PackRegistry, opts: UploadOptions): Promise<void> {
  const maxPackBytes = opts.maxPackBytes ?? 250 * 1024 * 1024;
  const now = opts.now ?? Date.now;
  const failures = new Map<string, number[]>();

  await app.register(multipart, { limits: { fileSize: maxPackBytes, files: 2, fields: 0 } });
  app.addContentTypeParser(['application/zip', 'application/octet-stream'], { parseAs: 'buffer', bodyLimit: maxPackBytes }, (_req, body, done) => done(null, body));

  const authorize = (req: FastifyRequest): string => {
    const { id } = req.params as { id: string };
    const recent = (failures.get(req.ip) ?? []).filter((t) => t > now() - FAILURE_WINDOW_MS);
    failures.set(req.ip, recent);
    if (recent.length >= MAX_FAILURES) throw new UploadError(429, 'RATE_LIMITED', 'too many failed upload attempts; retry in a minute');
    registry.get(id); // 404 for unknown packs
    const header = req.headers.authorization ?? '';
    const given = /^Bearer (.+)$/.exec(header)?.[1];
    if (!given) throw new UploadError(401, 'UNAUTHORIZED', 'send the pack\'s upload token as "Authorization: Bearer <token>"');
    const expected = opts.tokens.get(id);
    if (!opts.tokens.has(id) || !expected || !sameSecret(given, expected)) {
      recent.push(now());
      throw new UploadError(403, 'FORBIDDEN', opts.tokens.has(id) ? 'wrong upload token (or uploads are not configured for this pack)' : `pack "${id}" does not accept uploads`);
    }
    return id;
  };

  const loadZip = (id: string, bytes: Uint8Array): Pack => {
    if (bytes.length > maxPackBytes) throw new UploadError(413, 'PACK_TOO_LARGE', `pack is larger than ${maxPackBytes} bytes`);
    let pack: Pack;
    try {
      pack = packFromUpload(id, bytes, undefined);
    } catch (e) {
      if (e instanceof PackLimitError) throw new UploadError(413, 'PACK_TOO_LARGE', e.message);
      throw new UploadError(400, 'BAD_PACK', `not a valid zip: ${(e as Error).message}`);
    }
    if (pack.list('assets/').length === 0) throw new UploadError(400, 'BAD_PACK', 'not a resource pack: no assets/ folder');
    return pack;
  };

  const checkManifest = (id: string, pack: Pack, raw: unknown): ItemManifest => parseManifest(raw, layered(registry, id, pack)); // RenderError BAD_MANIFEST → 400

  const swap = (id: string, zip: Uint8Array | undefined, manifestJson: unknown | undefined) => {
    const stored = opts.store.load(id);
    const nextZip = zip ?? stored.zip;
    const nextManifestJson = manifestJson !== undefined ? manifestJson : stored.manifest;
    const pack = packFromUpload(id, nextZip, nextManifestJson);
    const manifest = nextManifestJson !== undefined ? checkManifest(id, pack, nextManifestJson) : undefined;
    opts.store.save(id, { ...(zip ? { zip } : {}), ...(manifestJson !== undefined ? { manifest: manifestJson } : {}) });
    registry.replace(pack, manifest ?? { version: 1, items: [], byId: new Map() });
    const listing = listItems(registry.get(id), manifest);
    return {
      id,
      hash: registry.get(id).hash,
      items: pack.list('assets/').filter((p) => /^assets\/[^/]+\/items\/.+\.json$/.test(p)).length,
      manifestItems: manifest?.items.length ?? 0,
      listed: listing.items.length,
    };
  };

  const fail = (reply: FastifyReply, e: unknown) => {
    if (e instanceof UploadError) return reply.status(e.status).send({ code: e.code, message: e.message });
    if (e instanceof RenderError) throw e;
    const err = e as { code?: string; statusCode?: number; message?: string };
    if (err.code === 'FST_ERR_CTP_BODY_TOO_LARGE' || err.code === 'FST_REQ_FILE_TOO_LARGE' || err.statusCode === 413) {
      return reply.status(413).send({ code: 'PACK_TOO_LARGE', message: `pack is larger than ${maxPackBytes} bytes` });
    }
    throw e;
  };

  app.put('/api/packs/:id', { bodyLimit: maxPackBytes + 1024 * 1024 }, async (req, reply) => {
    try {
      const id = authorize(req);
      let zip: Uint8Array | undefined;
      let manifestJson: unknown;
      if (req.isMultipart()) {
        for await (const part of req.parts()) {
          if (part.type !== 'file') continue;
          const bytes = new Uint8Array(await part.toBuffer());
          if (part.fieldname === 'pack') zip = bytes;
          else if (part.fieldname === 'manifest') {
            if (bytes.length > MAX_MANIFEST_BYTES) throw new UploadError(413, 'PACK_TOO_LARGE', 'manifest is too large');
            try {
              manifestJson = JSON.parse(Buffer.from(bytes).toString('utf8'));
            } catch {
              throw new UploadError(400, 'BAD_MANIFEST', 'manifest is not valid JSON');
            }
          }
        }
        if (!zip) throw new UploadError(400, 'BAD_PACK', 'multipart upload needs a "pack" file part');
      } else {
        if (!Buffer.isBuffer(req.body)) throw new UploadError(400, 'BAD_PACK', 'send the pack as application/zip or multipart/form-data');
        zip = new Uint8Array(req.body);
      }
      loadZip(id, zip);
      return swap(id, zip, manifestJson);
    } catch (e) {
      return fail(reply, e);
    }
  });

  app.put('/api/packs/:id/manifest', { bodyLimit: MAX_MANIFEST_BYTES }, async (req, reply) => {
    try {
      const id = authorize(req);
      if (typeof req.body !== 'object' || req.body === null) throw new UploadError(400, 'BAD_MANIFEST', 'send the manifest as application/json');
      return swap(id, undefined, req.body);
    } catch (e) {
      return fail(reply, e);
    }
  });

  const scenes = opts.scenes;
  if (scenes) {
    const maxSceneBytes = opts.maxSceneBytes ?? 20 * 1024 * 1024;
    const tooLarge = { code: 'SCENE_TOO_LARGE', message: `the file is larger than ${maxSceneBytes} bytes` };
    app.put('/api/packs/:id/scenes/:name', {
      // Runs before the body is read: token first, then the declared size.
      onRequest: async (req, reply) => {
        try {
          authorize(req);
          if (Number(req.headers['content-length']) > maxSceneBytes) throw new UploadError(413, tooLarge.code, tooLarge.message);
        } catch (e) {
          return fail(reply, e);
        }
      },
      // A body over the parser's limit is a too-large scene here, not a too-large pack.
      errorHandler: (err, req, reply) => {
        const e = err as { code?: string; statusCode?: number };
        if (e.code === 'FST_ERR_CTP_BODY_TOO_LARGE' || e.statusCode === 413) return reply.status(413).send(tooLarge);
        return app.errorHandler(err, req, reply);
      },
    }, async (req, reply) => {
      try {
        const { id } = req.params as { id: string };
        const { name } = req.params as { name: string };
        if (!SCENE_NAME.test(name)) throw new UploadError(400, 'BAD_SCENE', 'scene names are lowercase letters, digits, "-" or "_" (at most 64)');
        const facing = parseFacing((req.query as Record<string, unknown>).facing);
        if (facing === null) throw new UploadError(400, 'BAD_SCENE', 'facing must be a number of degrees (Minecraft yaw: 0 south, 90 west, 180 north, 270 east)');
        if (!Buffer.isBuffer(req.body)) throw new UploadError(400, 'BAD_SCENE', 'send the .schem file as application/octet-stream');
        const bytes = new Uint8Array(req.body);
        if (bytes.length > maxSceneBytes) throw new UploadError(413, 'SCENE_TOO_LARGE', `the file is larger than ${maxSceneBytes} bytes`);
        let schem;
        try {
          schem = parseSchematic(bytes);
        } catch (e) {
          if (e instanceof SchemError) throw new UploadError(e.code === 'SCENE_TOO_LARGE' ? 413 : 400, e.code, e.message);
          throw e;
        }
        const info = scenes.save(id, name, bytes, { size: schem.size, blocks: solidBlockCount(schem), ...(facing !== undefined ? { facing } : {}) });
        return { name, size: info.size, blocks: info.blocks, ...(info.facing !== undefined ? { facing: info.facing } : {}), warnings: unknownBlockWarnings(registry.get(id), schem) };
      } catch (e) {
        return fail(reply, e);
      }
    });

    // /itemembed scene delete <name>: the same token as uploading
    app.delete('/api/packs/:id/scenes/:name', async (req, reply) => {
      try {
        authorize(req);
        const { id, name } = req.params as { id: string; name: string };
        if (!scenes.delete(id, name)) throw new UploadError(404, 'UNKNOWN_SCENE', `pack "${id}" has no scene "${name}"`);
        return { name, deleted: true };
      } catch (e) {
        return fail(reply, e);
      }
    });
  }
}

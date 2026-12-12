import Fastify, { type FastifyInstance, type FastifyReply } from 'fastify';
import fastifyStatic from '@fastify/static';
import compress from '@fastify/compress';
import { LRUCache } from 'lru-cache';
import { createHash } from 'node:crypto';
import {
  buildSceneMesh, parseSchematic, SceneTooComplexError, SchemError, MAX_SCENE_QUADS,
  canonicalKey, DISPLAY_CONTEXTS, encodePng, evaluateItem, itemIcon, listItems, resolveManifestItem, type Components, type PlacedItem, supportsForm3d, type ItemForm, parseComponents, PLAYER_SLOTS, RenderError, renderItem, renderPlayer, withNs,
  type DisplayContext, type ErrorCode, type Pack, type PlayerSlot, type SlotItem,
} from '@mcr/core';
import type { PackRegistry } from './registry';
import { BadSkinError, type SkinResolver } from './skins';
import { toPlayerWire, toSceneWire, toWire } from './wire';
import { registerUploadRoutes, type UploadOptions } from './uploads';
import type { SceneStore } from './scene-store';

export interface AppOptions {
  registry: PackRegistry;
  viewerDir?: string;
  cacheSize?: number;
  /** Enables /api/player/mesh. */
  skins?: SkinResolver;
  /** Renderer code version (see version.ts); part of every mesh cache key and ETag. */
  rendererVersion?: string;
  /** Enables PUT /api/packs/:id and /api/packs/:id/manifest for uploadable packs. */
  uploads?: UploadOptions;
  /** Enables GET /api/scenes and /api/scenes/:name/mesh. */
  scenes?: SceneStore;
  /** Most quads a scene mesh may have; a bigger scene answers 422 SCENE_TOO_COMPLEX. Default MAX_SCENE_QUADS. */
  maxSceneQuads?: number;
}

const STATUS: Record<ErrorCode, number> = {
  UNKNOWN_ITEM: 404, PACK_NOT_FOUND: 404, BAD_COMPONENTS: 400, BAD_MANIFEST: 400, UNSUPPORTED_SPECIAL: 422, INTERNAL: 500,
};
/** The form query param: absent → 2d; anything but 2d/3d → undefined (a 400). */
function parseForm(q: Record<string, unknown>): ItemForm | undefined {
  const v = first(q.form);
  return v === undefined || v === '2d' ? '2d' : v === '3d' ? '3d' : undefined;
}
/**
 * Rendered output (meshes, icons, item info) changes when the pack changes and when the renderer is updated: both
 * are in every ETag. So caches may keep it but must revalidate before use (a 304 when unchanged), never serve a
 * stale render. A max-age would let browsers show an old render for its whole lifetime after an update.
 */
const REVALIDATE = 'public, no-cache';
/** Vite names build assets by content hash: a new build is a new URL, so they may be cached for good. */
const HASHED_ASSET = /^\/assets\/[^/?]+-[\w-]{8}\.\w+(\?|$)/;
const BAD_FORM = { code: 'BAD_REQUEST', message: 'form must be 2d or 3d' } as const;
/** Only a 3D form joins cache keys, so every 2D key (and ETag) stays what it was. */
const formKey = (form: ItemForm) => (form === '3d' ? { form } : {});

/** Fastify can deliver a repeated query param as an array; use the first string value. */
function first(v: unknown): string | undefined {
  const x = Array.isArray(v) ? v[0] : v;
  return typeof x === 'string' ? x : undefined;
}

export function buildApp({
  registry, viewerDir, cacheSize = 500, skins, rendererVersion = '', uploads, scenes, maxSceneQuads = MAX_SCENE_QUADS,
}: AppOptions): FastifyInstance {
  const app = Fastify({
    logger: process.env.NODE_ENV !== 'test' && !process.env.VITEST,
    // Errors raised before routing (e.g. malformed URL) bypass setErrorHandler.
    frameworkErrors: (err, _req, reply) => {
      void (reply as FastifyReply).code(400).type('application/json').send(JSON.stringify({ code: 'BAD_REQUEST', message: 'bad request' }));
    },
  });
  const cache = new LRUCache<string, { etag: string; body: string }>({ max: cacheSize });
  const icons = new LRUCache<string, { etag: string; png: Buffer }>({ max: cacheSize * 4 });

  app.setErrorHandler((err: Error, _req, reply) => {
    if (err instanceof BadSkinError) return reply.status(400).send({ code: 'BAD_SKIN', message: err.message });
    if (err instanceof RenderError) {
      if (err.code === 'INTERNAL') app.log.error(err);
      return reply.status(STATUS[err.code]).send({ code: err.code, message: err.message });
    }
    const status = (err as { statusCode?: unknown }).statusCode;
    if (typeof status === 'number' && status >= 400 && status < 500) {
      return reply.status(status).send({ code: 'BAD_REQUEST', message: err.message });
    }
    app.log.error(err);
    return reply.status(500).send({ code: 'INTERNAL', message: 'internal error' });
  });

  /**
   * What a requested item id renders as: a manifest item (registered packs' own manifest) becomes its base item with
   * its components, the request's merged on top; any other id renders as itself.
   */
  function resolveRequest(pack: Pack, id: string, components: Components): { item: string; components: Components; as?: string; placed?: PlacedItem } {
    const manifest = registry.ids().includes(pack.id) ? registry.manifest(pack.id) : undefined;
    const m = resolveManifestItem(manifest, id, components);
    return m ? { ...m, as: withNs(id) } : { item: id, components };
  }

  /** pack=<registered id> (vanilla by default). */
  function resolvePack(q: Record<string, unknown>): { pack: Pack } {
    return { pack: registry.get(first(q.pack) ?? 'vanilla') };
  }

  app.setNotFoundHandler((_req, reply) => reply.status(404).send({ code: 'NOT_FOUND', message: 'not found' }));

  app.addHook('onSend', async (req, reply) => {
    if (req.url.startsWith('/api/')) reply.header('access-control-allow-origin', '*');
    if (viewerDir && reply.statusCode === 200 && HASHED_ASSET.test(req.url)) {
      reply.header('cache-control', 'public, max-age=31536000, immutable'); // pages keep their names: revalidated
    }
  });

  // gzip/br for text answers over 1 KiB: JSON, scripts, pages (a mesh shrinks ~5x, the viewer's script ~4x). Not PNG
  // icons, compressed already. The plugin's onRoute hook only sees routes declared after it has loaded, so every route
  // lives in the scope registered after it.
  app.register(compress, { threshold: 1024 });
  app.register(async (app) => {
    /** What the playground needs to know about an item: whether it has a 3D form (form=3d). */
    app.get('/api/item/:id/info', async (req, reply) => {
      const { id } = req.params as { id: string };
      const q = req.query as Record<string, unknown>;
      const { pack } = resolvePack(q);
      const components = parseComponents(first(q.components));
      const target = resolveRequest(pack, id, components);
      evaluateItem(pack, target.item, { components: target.components, display: 'gui', use: 0 }); // throws UNKNOWN_ITEM
      reply.header('cache-control', REVALIDATE);
      return { id: withNs(id), form3d: supportsForm3d(pack, target.item, target.components, target.placed) };
    });

    app.get('/api/item/:id/mesh', async (req, reply) => {
      const { id } = req.params as { id: string };
      const q = req.query as Record<string, unknown>;
      const form = parseForm(q);
      if (!form) return reply.status(400).send(BAD_FORM);
      const { pack } = resolvePack(q);
      const components = parseComponents(first(q.components));
      const displayParam = first(q.display) ?? '';
      const display: DisplayContext = (DISPLAY_CONTEXTS as readonly string[]).includes(displayParam) ? (displayParam as DisplayContext) : 'gui';
      const use = Math.min(1, Math.max(0, Number(first(q.use)) || 0));
      const key = canonicalKey({ renderer: rendererVersion, pack: pack.id, hash: pack.hash, id: withNs(id), components, display, use, placed: resolveRequest(pack, id, components).placed ?? null, ...formKey(form) });

      let entry = cache.get(key);
      if (!entry) {
        const target = resolveRequest(pack, id, components);
        const mesh = renderItem(pack, target.item, { components: target.components, display, use, form, placed: target.placed });
        if (target.as) mesh.item = target.as; // a manifest item is reported under its own id
        entry = { body: JSON.stringify(toWire(mesh)), etag: `"${createHash('sha1').update(key).digest('hex').slice(0, 16)}"` };
        cache.set(key, entry);
      }
      reply.header('etag', entry.etag).header('cache-control', REVALIDATE);
      if (req.headers['if-none-match'] === entry.etag) return reply.status(304).send();
      return reply.type('application/json').send(entry.body);
    });

    /** Inventory icon (PNG, size×size) for item pickers: 3D models are rasterized, flat items scaled up. */
    app.get('/api/item/:id/icon.png', async (req, reply) => {
      const { id } = req.params as { id: string };
      const q = req.query as Record<string, unknown>;
      const sizeParam = first(q.size);
      if (sizeParam !== undefined && !/^\d+$/.test(sizeParam)) {
        return reply.status(400).send({ code: 'BAD_REQUEST', message: 'size must be a whole number of pixels (16–256)' });
      }
      const size = sizeParam === undefined ? 64 : Math.min(256, Math.max(16, Number(sizeParam)));
      const form = parseForm(q);
      if (!form) return reply.status(400).send(BAD_FORM);
      const { pack } = resolvePack(q);
      const components = parseComponents(first(q.components));
      const key = canonicalKey({ renderer: rendererVersion, kind: 'icon', pack: pack.id, hash: pack.hash, id: withNs(id), components, size, placed: resolveRequest(pack, id, components).placed ?? null, ...formKey(form) });
      let entry = icons.get(key);
      if (!entry) {
        const target = resolveRequest(pack, id, components);
        entry = { png: Buffer.from(encodePng(itemIcon(pack, target.item, target.components, { size, form, placed: target.placed }))), etag: `"${createHash('sha1').update(key).digest('hex').slice(0, 16)}"` };
        icons.set(key, entry);
      }
      reply.header('etag', entry.etag).header('cache-control', REVALIDATE);
      if (req.headers['if-none-match'] === entry.etag) return reply.status(304).send();
      return reply.type('image/png').send(entry.png);
    });

    app.get('/api/player/mesh', async (req, reply) => {
      if (!skins) return reply.status(503).send({ code: 'UNAVAILABLE', message: 'player rendering is not configured' });
      const q = req.query as Record<string, unknown>;
      const { pack } = resolvePack(q);
      const modelParam = first(q.model);
      const model = modelParam === 'classic' || modelParam === 'slim' ? modelParam : 'auto';
      const slots: Partial<Record<PlayerSlot, SlotItem>> = {};
      for (const slot of PLAYER_SLOTS) {
        const item = first(q[slot])?.trim();
        if (!item) continue;
        try {
          slots[slot] = { item, components: parseComponents(first(q[`${slot}_components`])) };
        } catch (e) {
          if (e instanceof RenderError) throw new RenderError(e.code, `${slot}: ${e.message}`);
          throw e;
        }
      }
      const skin = await skins.resolve(first(q.skin), model);
      const key = canonicalKey({ renderer: rendererVersion, kind: 'player', pack: pack.id, hash: pack.hash, skin: skin.sha1, source: skin.source, slim: skin.slim, warning: skin.warning ?? null, slots });

      let entry = cache.get(key);
      if (!entry) {
        const mesh = renderPlayer(pack, { skin: { image: skin.image, slim: skin.slim }, slots });
        if (skin.warning) mesh.warnings.unshift({ code: 'SKIN_FALLBACK', message: skin.warning });
        entry = { body: JSON.stringify(toPlayerWire(mesh, skin)), etag: `"${createHash('sha1').update(key).digest('hex').slice(0, 16)}"` };
        cache.set(key, entry);
      }
      reply.header('etag', entry.etag).header('cache-control', REVALIDATE);
      if (req.headers['if-none-match'] === entry.etag) return reply.status(304).send();
      return reply.type('application/json').send(entry.body);
    });

    app.get('/api/packs', async () => ({ packs: registry.ids() }));

    app.get('/api/items', async (req) => {
      const q = req.query as Record<string, unknown>;
      const { pack } = resolvePack(q);
      // items: definitions (older-path duplicates hidden); variants: models only reachable via custom_model_data
      // manifest items (real ids, names) lead for registered packs that have one
      const manifest = registry.ids().includes(pack.id) ? registry.manifest(pack.id) : undefined;
      return { pack: pack.id, ...listItems(pack, manifest) };
    });

    if (scenes) {
      // scene meshes are large: few kept, bounded by size
      const sceneCache = new LRUCache<string, { etag: string; body: string }>({ max: 16, maxSize: 512 * 1024 * 1024, sizeCalculation: (e) => e.body.length + 1 });

      app.get('/api/scenes', async (req, reply) => {
        const { pack } = resolvePack(req.query as Record<string, unknown>);
        reply.header('cache-control', 'no-store');
        return { pack: pack.id, scenes: scenes.list(pack.id).map(({ name, size, blocks, facing }) => ({ name, size, blocks, ...(facing !== undefined ? { facing } : {}) })) };
      });

      app.get('/api/scenes/:name/mesh', async (req, reply) => {
        const { name } = req.params as { name: string };
        const { pack } = resolvePack(req.query as Record<string, unknown>);
        const info = scenes.info(pack.id, name);
        if (!info) return reply.status(404).send({ code: 'UNKNOWN_SCENE', message: `pack "${pack.id}" has no scene "${name}"` });
        // the facing joins the key: re-uploading the same file facing another way must not answer the old mesh
        const key = canonicalKey({ renderer: rendererVersion, scene: name, file: info.hash, pack: pack.id, hash: pack.hash, ...(info.facing !== undefined ? { facing: info.facing } : {}) });
        let entry = sceneCache.get(key);
        if (!entry) {
          let body: string;
          try {
            const wire = toSceneWire(buildSceneMesh(pack, parseSchematic(scenes.read(pack.id, name)!), { maxQuads: maxSceneQuads }));
            body = JSON.stringify(info.facing !== undefined ? { ...wire, facing: info.facing } : wire);
          } catch (e) {
            if (e instanceof SceneTooComplexError) return reply.status(422).send({ code: 'SCENE_TOO_COMPLEX', message: e.message });
            // a scene stored earlier that today's parser refuses
            if (e instanceof SchemError) return reply.status(400).send({ code: 'BAD_SCENE', message: e.message });
            throw e;
          }
          entry = { body, etag: `"${createHash('sha1').update(key).digest('hex').slice(0, 16)}"` };
          sceneCache.set(key, entry);
        }
        reply.header('etag', entry.etag).header('cache-control', REVALIDATE);
        if (req.headers['if-none-match'] === entry.etag) return reply.status(304).send();
        return reply.type('application/json').send(entry.body);
      });
    }

    // in its own scope: the zip/multipart body parsers apply to the upload routes only
    if (uploads) app.register(async (scope) => registerUploadRoutes(scope, registry, uploads));

    if (viewerDir) {
      app.register(fastifyStatic, { root: viewerDir, prefix: '/' });
      app.get('/api', (_req, reply) => reply.sendFile('api/index.html'));
      app.get('/', (_req, reply) => reply.redirect('/api'));
    }
  });

  return app;
}

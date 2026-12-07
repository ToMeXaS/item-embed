import Fastify, { type FastifyInstance, type FastifyReply } from 'fastify';
import fastifyStatic from '@fastify/static';
import { LRUCache } from 'lru-cache';
import { createHash } from 'node:crypto';
import {
  canonicalKey, DISPLAY_CONTEXTS, parseComponents, RenderError, renderItem, withNs,
  type DisplayContext, type ErrorCode,
} from '@mcr/core';
import type { PackRegistry } from './registry';
import { toWire } from './wire';

export interface AppOptions { registry: PackRegistry; viewerDir?: string; cacheSize?: number }

const STATUS: Record<ErrorCode, number> = {
  UNKNOWN_ITEM: 404, PACK_NOT_FOUND: 404, BAD_COMPONENTS: 400, UNSUPPORTED_SPECIAL: 422, INTERNAL: 500,
};
/** Fastify can deliver a repeated query param as an array; use the first string value. */
function first(v: unknown): string | undefined {
  const x = Array.isArray(v) ? v[0] : v;
  return typeof x === 'string' ? x : undefined;
}
const ITEMS_JSON = /^assets\/([^/]+)\/items\/(.+)\.json$/;

export function buildApp({ registry, viewerDir, cacheSize = 500 }: AppOptions): FastifyInstance {
  const app = Fastify({
    logger: process.env.NODE_ENV !== 'test' && !process.env.VITEST,
    // Errors raised before routing (e.g. malformed URL) bypass setErrorHandler.
    frameworkErrors: (err, _req, reply) => {
      void (reply as FastifyReply).code(400).type('application/json').send(JSON.stringify({ code: 'BAD_REQUEST', message: 'bad request' }));
    },
  });
  const cache = new LRUCache<string, { etag: string; body: string }>({ max: cacheSize });

  app.setErrorHandler((err: Error, _req, reply) => {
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

  app.setNotFoundHandler((_req, reply) => reply.status(404).send({ code: 'NOT_FOUND', message: 'not found' }));

  app.addHook('onSend', async (req, reply) => {
    if (req.url.startsWith('/api/')) reply.header('access-control-allow-origin', '*');
  });

  app.get('/api/item/:id/mesh', async (req, reply) => {
    const { id } = req.params as { id: string };
    const q = req.query as Record<string, unknown>;
    const pack = registry.get(first(q.pack) ?? 'vanilla');
    const components = parseComponents(first(q.components));
    const displayParam = first(q.display) ?? '';
    const display: DisplayContext = (DISPLAY_CONTEXTS as readonly string[]).includes(displayParam) ? (displayParam as DisplayContext) : 'gui';
    const use = Math.min(1, Math.max(0, Number(first(q.use)) || 0));
    const key = canonicalKey({ pack: pack.id, hash: pack.hash, id: withNs(id), components, display, use });

    let entry = cache.get(key);
    if (!entry) {
      const mesh = renderItem(pack, id, { components, display, use });
      entry = { body: JSON.stringify(toWire(mesh)), etag: `"${createHash('sha1').update(key).digest('hex').slice(0, 16)}"` };
      cache.set(key, entry);
    }
    reply.header('etag', entry.etag).header('cache-control', 'public, max-age=86400');
    if (req.headers['if-none-match'] === entry.etag) return reply.status(304).send();
    return reply.type('application/json').send(entry.body);
  });

  app.get('/api/packs', async () => ({ packs: registry.ids() }));

  app.get('/api/items', async (req) => {
    const q = req.query as Record<string, unknown>;
    const pack = registry.get(first(q.pack) ?? 'vanilla');
    const items = pack
      .list('assets/')
      .map((p) => ITEMS_JSON.exec(p))
      .filter((m): m is RegExpExecArray => m !== null)
      .map((m) => `${m[1]}:${m[2]}`);
    return { pack: pack.id, items };
  });

  if (viewerDir) {
    app.register(fastifyStatic, { root: viewerDir, prefix: '/' });
    app.get('/api', (_req, reply) => reply.sendFile('api/index.html'));
    app.get('/', (_req, reply) => reply.redirect('/api'));
  }

  return app;
}

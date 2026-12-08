import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createServer, type Server, type ServerResponse, type IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';
import { guardedGet, type GuardedGetOptions } from '../src/url-fetch';
import { PackUrlError } from '../src/url-guard';

let server: Server;
let port: number;
const seen: string[] = [];
const routes: Record<string, (req: IncomingMessage, res: ServerResponse) => void> = {
  '/pack.zip': (req, res) => {
    if (req.headers['if-none-match'] === '"v1"') return void res.writeHead(304).end();
    res.writeHead(200, { etag: '"v1"', 'last-modified': 'Mon, 07 Dec 2026 20:00:00 GMT', 'content-length': '5' }).end('hello');
  },
  '/to-good': (_req, res) => void res.writeHead(302, { location: `http://good.test:${port}/pack.zip` }).end(),
  '/to-evil': (_req, res) => void res.writeHead(302, { location: `http://evil.test:${port}/pack.zip` }).end(),
  '/loop': (_req, res) => void res.writeHead(302, { location: '/loop' }).end(),
  '/chunked': (_req, res) => {
    res.writeHead(200); // no content-length
    let n = 0;
    const t = setInterval(() => (n++ < 10 ? res.write(Buffer.alloc(1000)) : (clearInterval(t), res.end())), 1);
  },
  '/slow': (_req, res) => void setTimeout(() => res.writeHead(200).end('late'), 2000),
};

beforeAll(async () => {
  server = createServer((req, res) => {
    seen.push(`${req.headers.host}${req.url}`);
    (routes[req.url ?? ''] ?? ((_q, r) => r.writeHead(404).end()))(req, res);
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  port = (server.address() as AddressInfo).port;
});
afterAll(() => new Promise<void>((r) => server.close(() => r())));

/** good.test → 127.0.0.1 (allowed); evil.test → 127.0.0.2 (treated as private); mixed.test → both. */
const opts = (extra: Partial<GuardedGetOptions> = {}): GuardedGetOptions => ({
  maxBytes: 1_000_000,
  timeoutMs: 1000,
  allowInsecure: true, // the test server is plain http on a random port
  resolve: async (host) => ({ 'good.test': ['127.0.0.1'], 'evil.test': ['127.0.0.2'], 'mixed.test': ['127.0.0.1', '127.0.0.2'] })[host]?.map((address) => ({ address, family: 4 as const })) ?? [],
  isAllowedAddress: (ip) => ip === '127.0.0.1',
  ...extra,
});
const url = (host: string, path: string) => new URL(`http://${host}:${port}${path}`);
const failsWith = async (p: Promise<unknown>, re: RegExp) => {
  const err = await p.then(() => undefined, (e: unknown) => e);
  expect(err).toBeInstanceOf(PackUrlError);
  expect((err as Error).message).toMatch(re);
};

describe('guardedGet', () => {
  it('fetches the body with validators, and passes conditional headers through (304)', async () => {
    const res = await guardedGet(url('good.test', '/pack.zip'), opts());
    expect(res.status).toBe(200);
    expect(Buffer.from(res.body!).toString()).toBe('hello');
    expect(res.etag).toBe('"v1"');
    expect(res.lastModified).toBe('Mon, 07 Dec 2026 20:00:00 GMT');
    const again = await guardedGet(url('good.test', '/pack.zip'), opts({ headers: { 'if-none-match': '"v1"' } }));
    expect(again.status).toBe(304);
    expect(again.body).toBeUndefined();
  });

  it('refuses hosts that resolve to any disallowed address, before connecting', async () => {
    seen.length = 0;
    await failsWith(guardedGet(url('evil.test', '/pack.zip'), opts()), /not allowed/);
    await failsWith(guardedGet(url('mixed.test', '/pack.zip'), opts()), /not allowed/);
    await failsWith(guardedGet(url('nowhere.test', '/pack.zip'), opts()), /does not resolve/);
    expect(seen).toEqual([]);
  });

  it('follows redirects only to allowed hosts, re-checking every hop, with a hop limit', async () => {
    const ok = await guardedGet(url('good.test', '/to-good'), opts());
    expect(Buffer.from(ok.body!).toString()).toBe('hello');
    seen.length = 0;
    await failsWith(guardedGet(url('good.test', '/to-evil'), opts()), /not allowed/);
    expect(seen).toEqual([`good.test:${port}/to-evil`]); // the evil hop was never contacted
    await failsWith(guardedGet(url('good.test', '/loop'), opts()), /too many redirects/);
  });

  it('caps bodies while streaming (no content-length) and enforces the deadline', async () => {
    await failsWith(guardedGet(url('good.test', '/chunked'), opts({ maxBytes: 3000 })), /larger than 3000 bytes/);
    await failsWith(guardedGet(url('good.test', '/slow'), opts({ timeoutMs: 200 })), /timed out/);
  });

  it('without allowInsecure, http and explicit ports are refused up front', async () => {
    await failsWith(guardedGet(url('good.test', '/pack.zip'), opts({ allowInsecure: false })), /https/);
  });
});

import { describe, it, expect } from 'vitest';
import { createHash } from 'node:crypto';
import { zipSync, strToU8 } from 'fflate';
import { readJson, type Pack } from '@mcr/core';
import { UrlPackCache } from '../src/url-packs';
import { PackUrlError } from '../src/url-guard';
import type { GuardedResponse } from '../src/url-fetch';
import { fixturePack } from './fixture';

const zip = (version: string, pad = 0) =>
  zipSync({
    'pack.mcmeta': strToU8('{}'),
    'assets/nexo/items/sofa.json': strToU8(JSON.stringify({ version })),
    ...(pad ? { 'assets/nexo/textures/pad.png': new Uint8Array(pad) } : {}),
  });
const sha1 = (b: Uint8Array) => createHash('sha1').update(b).digest('hex');
const sofa = (p: Pack) => (readJson(p, 'assets/nexo/items/sofa.json') as { version: string }).version;
const URL_A = 'https://packs.example/a.zip';
const URL_B = 'https://packs.example/b.zip';

/** Fake origin: serves `bodies[url]` with an ETag, honours If-None-Match, records requests. */
function origin() {
  const bodies = new Map<string, Uint8Array>();
  const status = new Map<string, number>();
  const calls: { url: string; headers: Record<string, string> }[] = [];
  const fetch = async (url: URL, headers: Record<string, string>): Promise<GuardedResponse> => {
    calls.push({ url: url.href, headers });
    await new Promise((r) => setTimeout(r, 5));
    if (status.has(url.href)) return { status: status.get(url.href)! };
    const body = bodies.get(url.href);
    if (!body) return { status: 404 };
    const etag = `"${sha1(body).slice(0, 8)}"`;
    if (headers['if-none-match'] === etag) return { status: 304, etag };
    return { status: 200, etag, body };
  };
  return { bodies, status, calls, fetch };
}

function setup(extra: Partial<ConstructorParameters<typeof UrlPackCache>[0]> = {}) {
  let now = 1_000_000;
  const o = origin();
  o.bodies.set(URL_A, zip('a1'));
  o.bodies.set(URL_B, zip('b1'));
  const cache = new UrlPackCache({ base: fixturePack(), fetch: o.fetch, recheckMs: 60_000, now: () => now, ...extra });
  return { cache, o, advance: (ms: number) => (now += ms) };
}
const code = async (p: Promise<unknown>) => ((await p.then(() => undefined, (e) => e)) as PackUrlError | undefined)?.code;

describe('UrlPackCache', () => {
  it('fetches a URL pack once, layers it over the base pack, and serves it from cache', async () => {
    const { cache, o } = setup();
    const pack = await cache.get(URL_A, { client: 'ip1' });
    expect(pack.id).toBe(URL_A);
    expect(sofa(pack)).toBe('a1');
    expect(pack.read('assets/minecraft/items/stick.json')).toBeDefined(); // from the base (vanilla) pack
    expect(await cache.get(URL_A, { client: 'ip1' })).toBe(pack);
    expect(o.calls).toHaveLength(1);
  });

  it('rechecks lazily with a conditional request: 304 keeps the pack, new content swaps it', async () => {
    const { cache, o, advance } = setup();
    const first = await cache.get(URL_A, {});
    advance(61_000);
    expect(await cache.get(URL_A, {})).toBe(first);
    expect(o.calls[1].headers['if-none-match']).toMatch(/^"/);
    o.bodies.set(URL_A, zip('a2'));
    advance(61_000);
    const updated = await cache.get(URL_A, {});
    expect(sofa(updated)).toBe('a2');
    expect(updated.hash).not.toBe(first.hash);
  });

  it('a pinned sha1 is immutable (no rechecks) and a mismatch is a 409 after one refetch', async () => {
    const { cache, o, advance } = setup();
    const pin = sha1(zip('a1'));
    await cache.get(URL_A, { sha1: pin });
    advance(10 * 60_000);
    await cache.get(URL_A, { sha1: pin.toUpperCase() });
    expect(o.calls).toHaveLength(1);
    expect(await code(cache.get(URL_A, { sha1: 'f'.repeat(40) }))).toBe('PACK_SHA1_MISMATCH');
    expect(o.calls).toHaveLength(2);
    expect(await code(cache.get(URL_A, { sha1: 'nope' }))).toBe('BAD_PACK_URL');
  });

  it('concurrent requests for the same URL share one download', async () => {
    const { cache, o } = setup();
    const [a, b, c] = await Promise.all([cache.get(URL_A, {}), cache.get(URL_A, {}), cache.get(URL_A, {})]);
    expect(a).toBe(b);
    expect(b).toBe(c);
    expect(o.calls).toHaveLength(1);
  });

  it('first-fetch failures are errors; recheck failures keep serving the last good pack', async () => {
    const { cache, o, advance } = setup();
    o.status.set(URL_B, 500);
    expect(await code(cache.get(URL_B, {}))).toBe('PACK_FETCH_FAILED');
    const good = await cache.get(URL_A, {});
    o.status.set(URL_A, 503);
    advance(61_000);
    expect(await cache.get(URL_A, {})).toBe(good);
    expect(await code(cache.get('https://packs.example/missing.zip', {}))).toBe('PACK_FETCH_FAILED');
  });

  it('rejects invalid URLs before any network access', async () => {
    const { cache, o } = setup();
    expect(await code(cache.get('http://packs.example/a.zip', {}))).toBe('BAD_PACK_URL');
    expect(await code(cache.get('https://10.0.0.5/a.zip', {}))).toBe('BAD_PACK_URL');
    expect(o.calls).toHaveLength(0);
  });

  it('rate-limits new downloads per client; cache hits and other clients are unaffected', async () => {
    const { cache, o, advance } = setup({ newFetchesPerClientPerMinute: 2 });
    for (let i = 0; i < 3; i++) o.bodies.set(`https://packs.example/${i}.zip`, zip(`n${i}`));
    await cache.get('https://packs.example/0.zip', { client: 'ip1' });
    await cache.get('https://packs.example/1.zip', { client: 'ip1' });
    expect(await code(cache.get('https://packs.example/2.zip', { client: 'ip1' }))).toBe('RATE_LIMITED');
    await cache.get('https://packs.example/0.zip', { client: 'ip1' }); // cached: fine
    await cache.get('https://packs.example/2.zip', { client: 'ip2' }); // other client: fine
    advance(61_000);
    o.bodies.set('https://packs.example/3.zip', zip('n3'));
    await cache.get('https://packs.example/3.zip', { client: 'ip1' }); // window passed
    expect(o.calls.length).toBe(4);
  });

  it('evicts least-recently-used packs beyond the byte budget (they are refetched on demand)', async () => {
    const { cache, o } = setup({ maxCacheBytes: 15_000 });
    o.bodies.set(URL_A, zip('a1', 10_000));
    o.bodies.set(URL_B, zip('b1', 10_000));
    await cache.get(URL_A, {});
    await cache.get(URL_B, {}); // A no longer fits alongside B
    await cache.get(URL_A, {});
    expect(o.calls.map((c) => c.url)).toEqual([URL_A, URL_B, URL_A]);
  });
});

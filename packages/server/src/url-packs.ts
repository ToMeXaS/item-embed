import { createHash } from 'node:crypto';
import { LRUCache } from 'lru-cache';
import { LayeredPack, type Pack } from '@mcr/core';
import { loadPackFromZip } from '@mcr/core/node';
import { guardedGet, type GuardedResponse } from './url-fetch';
import { PackUrlError, parsePackUrl } from './url-guard';

export interface UrlPackCacheOptions {
  /** Pack every URL pack is layered over (vanilla). */
  base: Pack;
  /** Network access; defaults to guardedGet (SSRF-safe). Injectable for tests. */
  fetch?: (url: URL, headers: Record<string, string>) => Promise<GuardedResponse>;
  /** Local development only: http, explicit ports and private addresses. */
  allowInsecure?: boolean;
  /** How long a cached pack is used before it is revalidated (conditional GET). */
  recheckMs?: number;
  /** Budget for cached render files across all URL packs (least recently used are evicted). */
  maxCacheBytes?: number;
  maxDownloadBytes?: number;
  timeoutMs?: number;
  /** New (uncached) pack downloads one client may trigger per minute. */
  newFetchesPerClientPerMinute?: number;
  maxConcurrentDownloads?: number;
  now?: () => number;
}

interface Entry { pack: Pack; sha1: string; etag?: string; lastModified?: string; checkedAt: number; bytes: number }

const SHA1 = /^[0-9a-f]{40}$/;

class Semaphore {
  private active = 0;
  private readonly waiting: (() => void)[] = [];
  constructor(private readonly limit: number) {}
  async run<T>(fn: () => Promise<T>): Promise<T> {
    while (this.active >= this.limit) await new Promise<void>((r) => this.waiting.push(r));
    this.active++;
    try {
      return await fn();
    } finally {
      this.active--;
      this.waiting.shift()?.();
    }
  }
}

function packBytes(pack: Pack): number {
  return pack.list('').reduce((sum, path) => sum + (pack.read(path)?.byteLength ?? 0), 0);
}

/**
 * Anonymous, URL-addressed resource packs: the pack's URL is its identity (like Minecraft's `resource-pack`),
 * nothing is registered or stored permanently. Render files are kept in a size-bounded LRU and revalidated
 * lazily with conditional requests; a pinned `sha1` (Minecraft's `resource-pack-sha1`) makes a version immutable.
 */
export class UrlPackCache {
  private readonly entries: LRUCache<string, Entry>;
  private readonly inFlight = new Map<string, Promise<Pack>>();
  private readonly fetches = new Map<string, number[]>();
  private readonly downloads: Semaphore;
  private readonly now: () => number;
  private readonly recheckMs: number;
  private readonly perClient: number;
  private readonly fetchImpl: NonNullable<UrlPackCacheOptions['fetch']>;

  constructor(private readonly opts: UrlPackCacheOptions) {
    this.now = opts.now ?? Date.now;
    this.recheckMs = opts.recheckMs ?? 5 * 60_000;
    this.perClient = opts.newFetchesPerClientPerMinute ?? 10;
    this.downloads = new Semaphore(opts.maxConcurrentDownloads ?? 4);
    this.entries = new LRUCache<string, Entry>({
      maxSize: opts.maxCacheBytes ?? 512 * 1024 * 1024,
      sizeCalculation: (e) => Math.max(1, e.bytes),
    });
    const maxBytes = opts.maxDownloadBytes ?? 250 * 1024 * 1024; // Minecraft's own server-pack limit
    const timeoutMs = opts.timeoutMs ?? 30_000;
    // allowInsecure (local development) also lifts the public-address rule, e.g. for a pack server on localhost.
    const isAllowedAddress = opts.allowInsecure ? () => true : undefined;
    this.fetchImpl = opts.fetch ?? ((url, headers) => guardedGet(url, { headers, maxBytes, timeoutMs, allowInsecure: opts.allowInsecure, isAllowedAddress }));
  }

  async get(raw: string, { sha1, client }: { sha1?: string; client?: string } = {}): Promise<Pack> {
    const url = parsePackUrl(raw, { allowInsecure: this.opts.allowInsecure });
    const pin = sha1?.toLowerCase();
    if (pin !== undefined && !SHA1.test(pin)) throw new PackUrlError('BAD_PACK_URL', 'pack_sha1 must be 40 hex characters');
    const key = url.href;
    const entry = this.entries.get(key);
    if (entry && (pin ? entry.sha1 === pin : this.now() - entry.checkedAt < this.recheckMs)) return entry.pack;

    if (!entry) this.countNewFetch(client);
    let pending = this.inFlight.get(key);
    if (!pending) {
      pending = this.refresh(url, entry).finally(() => this.inFlight.delete(key));
      this.inFlight.set(key, pending);
    }
    const pack = await pending;
    if (pin && this.entries.get(key)?.sha1 !== pin) {
      throw new PackUrlError('PACK_SHA1_MISMATCH', `pack at ${key} has sha1 ${this.entries.get(key)?.sha1}, not ${pin}`);
    }
    return pack;
  }

  private countNewFetch(client: string | undefined): void {
    if (!client) return;
    const since = this.now() - 60_000;
    const recent = (this.fetches.get(client) ?? []).filter((t) => t > since);
    if (recent.length >= this.perClient) {
      throw new PackUrlError('RATE_LIMITED', `too many new pack downloads; try again in a minute`);
    }
    recent.push(this.now());
    this.fetches.set(client, recent);
  }

  /** Downloads or revalidates; a failed revalidation keeps serving the last good pack. */
  private async refresh(url: URL, stale: Entry | undefined): Promise<Pack> {
    const headers: Record<string, string> = {};
    if (stale?.etag) headers['if-none-match'] = stale.etag;
    else if (stale?.lastModified) headers['if-modified-since'] = stale.lastModified;
    let res: GuardedResponse;
    try {
      res = await this.downloads.run(() => this.fetchImpl(url, headers));
    } catch (e) {
      if (stale) return this.keep(url, stale);
      throw e instanceof PackUrlError ? e : new PackUrlError('PACK_FETCH_FAILED', (e as Error).message);
    }
    if (res.status === 304 && stale) return this.keep(url, stale);
    if (res.status !== 200 || !res.body) {
      if (stale) return this.keep(url, stale);
      throw new PackUrlError('PACK_FETCH_FAILED', `GET ${url.href} → HTTP ${res.status}`);
    }
    const sha1 = createHash('sha1').update(res.body).digest('hex');
    if (stale && stale.sha1 === sha1) return this.keep(url, { ...stale, etag: res.etag, lastModified: res.lastModified });
    let own: Pack;
    try {
      own = loadPackFromZip(url.href, res.body);
    } catch (e) {
      if (stale) return this.keep(url, stale);
      throw new PackUrlError('PACK_FETCH_FAILED', `pack at ${url.href} is not a usable resource pack: ${(e as Error).message}`);
    }
    const pack = new LayeredPack(url.href, [own, this.opts.base]);
    this.entries.set(url.href, { pack, sha1, etag: res.etag, lastModified: res.lastModified, checkedAt: this.now(), bytes: packBytes(own) });
    return pack;
  }

  private keep(url: URL, entry: Entry): Pack {
    this.entries.set(url.href, { ...entry, checkedAt: this.now() });
    return entry.pack;
  }
}

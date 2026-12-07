import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import type { Pack } from '@mcr/core';
import { loadPackFromZip } from '@mcr/core/node';

export interface RemoteSourceOptions {
  id: string;
  /** Operator-configured pack URL (e.g. Nexo's self-host); never taken from a request. */
  url: string;
  /** Last good zip, so a restart works while the URL is down. */
  cacheFile: string;
  refreshMs?: number;
  maxDownloadBytes?: number;
  timeoutMs?: number;
  log?: { info(msg: string): void; warn(msg: string): void };
}

export interface RefreshResult { changed: boolean; sha1: string }

const sha1Of = (bytes: Uint8Array) => createHash('sha1').update(bytes).digest('hex');

async function download(url: string, maxBytes: number, timeoutMs: number): Promise<Uint8Array> {
  const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs), redirect: 'follow' });
  if (!res.ok || !res.body) throw new Error(`GET ${url} → HTTP ${res.status}`);
  const declared = Number(res.headers.get('content-length'));
  if (declared > maxBytes) throw new Error(`pack at ${url} is larger than ${maxBytes} bytes`);
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
    size += chunk.byteLength;
    if (size > maxBytes) throw new Error(`pack at ${url} is larger than ${maxBytes} bytes`);
    chunks.push(chunk);
  }
  return new Uint8Array(Buffer.concat(chunks));
}

/**
 * Keeps a pack in sync with a URL: downloads it, swaps it in only when its SHA-1 changes, and keeps the last
 * good copy on disk. Failed refreshes never replace a working pack.
 */
export class RemotePackSource {
  sha1?: string;
  lastError?: string;
  lastChecked?: Date;
  private inFlight?: Promise<RefreshResult>;
  private timer?: NodeJS.Timeout;
  private readonly maxBytes: number;
  private readonly timeoutMs: number;
  private readonly log: NonNullable<RemoteSourceOptions['log']>;

  constructor(private readonly opts: RemoteSourceOptions, private readonly onUpdate: (pack: Pack) => void) {
    this.maxBytes = opts.maxDownloadBytes ?? 250 * 1024 * 1024; // Minecraft's own server-pack limit
    this.timeoutMs = opts.timeoutMs ?? 30_000;
    this.log = opts.log ?? console;
  }

  get id(): string {
    return this.opts.id;
  }

  /** First load: the URL if reachable, else the cached copy. Does not call onUpdate. */
  async init(): Promise<Pack> {
    try {
      const { pack } = await this.fetchAndLoad();
      return pack!;
    } catch (e) {
      if (!existsSync(this.opts.cacheFile)) throw e;
      this.log.warn(`pack ${this.id}: ${(e as Error).message}; using cached copy ${this.opts.cacheFile}`);
      const bytes = new Uint8Array(readFileSync(this.opts.cacheFile));
      this.sha1 = sha1Of(bytes);
      return loadPackFromZip(this.id, bytes);
    }
  }

  /** Re-downloads now; concurrent calls share one download. */
  refresh(): Promise<RefreshResult> {
    this.inFlight ??= this.fetchAndLoad()
      .then(({ changed, sha1, pack }) => {
        if (changed) {
          this.onUpdate(pack!);
          this.log.info(`pack ${this.id} updated (sha1 ${sha1.slice(0, 12)})`);
        }
        return { changed, sha1 };
      })
      .finally(() => (this.inFlight = undefined));
    return this.inFlight;
  }

  start(): void {
    const every = this.opts.refreshMs ?? 60_000;
    this.timer = setInterval(() => {
      this.refresh().catch((e: Error) => this.log.warn(`pack ${this.id} refresh failed: ${e.message}`));
    }, every);
    this.timer.unref();
  }

  stop(): void {
    clearInterval(this.timer);
  }

  private async fetchAndLoad(): Promise<{ changed: boolean; sha1: string; pack?: Pack }> {
    this.lastChecked = new Date();
    try {
      const bytes = await download(this.opts.url, this.maxBytes, this.timeoutMs);
      const sha1 = sha1Of(bytes);
      if (sha1 === this.sha1) {
        this.lastError = undefined;
        return { changed: false, sha1 };
      }
      const pack = loadPackFromZip(this.id, bytes); // validates before anything is swapped or cached
      mkdirSync(dirname(this.opts.cacheFile), { recursive: true });
      const tmp = `${this.opts.cacheFile}.tmp`;
      writeFileSync(tmp, bytes);
      renameSync(tmp, this.opts.cacheFile);
      this.sha1 = sha1;
      this.lastError = undefined;
      return { changed: true, sha1, pack };
    } catch (e) {
      this.lastError = (e as Error).message;
      throw e;
    }
  }
}

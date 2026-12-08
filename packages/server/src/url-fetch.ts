import { request as httpRequest, type IncomingMessage } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { lookup } from 'node:dns/promises';
import { isIP, type LookupFunction } from 'node:net';
import { isPublicAddress, PackUrlError, parsePackUrl } from './url-guard';

export interface ResolvedAddress { address: string; family: 4 | 6 }

export interface GuardedGetOptions {
  headers?: Record<string, string>;
  maxBytes: number;
  /** Deadline for the whole request, including redirects and the body. */
  timeoutMs: number;
  maxRedirects?: number;
  /** Local development only (http, explicit ports). */
  allowInsecure?: boolean;
  /** DNS resolution; injectable for tests. */
  resolve?: (hostname: string) => Promise<ResolvedAddress[]>;
  /** Which resolved addresses may be contacted; defaults to public addresses only. */
  isAllowedAddress?: (ip: string) => boolean;
}

export interface GuardedResponse { status: number; etag?: string; lastModified?: string; body?: Uint8Array }

const fail = (message: string) => new PackUrlError('PACK_FETCH_FAILED', message);

const systemResolve = async (hostname: string): Promise<ResolvedAddress[]> =>
  (await lookup(hostname, { all: true, verbatim: true })).map((a) => ({ address: a.address, family: a.family as 4 | 6 }));

/** Resolves once and requires every address to be allowed; the request then connects to that address only. */
async function pinAddress(url: URL, opts: GuardedGetOptions): Promise<ResolvedAddress> {
  const host = url.hostname.replace(/^\[|\]$/g, '');
  const allowed = opts.isAllowedAddress ?? isPublicAddress;
  const literal = isIP(host);
  let addresses: ResolvedAddress[];
  try {
    addresses = literal ? [{ address: host, family: literal as 4 | 6 }] : await (opts.resolve ?? systemResolve)(host);
  } catch {
    addresses = [];
  }
  if (addresses.length === 0) throw fail(`${host} does not resolve`);
  const denied = addresses.find((a) => !allowed(a.address));
  if (denied) throw fail(`${host} resolves to ${denied.address}, which is not allowed`);
  return addresses[0];
}

function requestOnce(url: URL, pinned: ResolvedAddress, headers: Record<string, string>, signal: AbortSignal): Promise<IncomingMessage> {
  // Pin the connection to the address we validated, so DNS can't change between check and connect.
  const pinnedLookup: LookupFunction = (_host, options, callback) => {
    if ((options as { all?: boolean }).all) (callback as (e: null, a: ResolvedAddress[]) => void)(null, [pinned]);
    else callback(null, pinned.address, pinned.family);
  };
  const request = url.protocol === 'https:' ? httpsRequest : httpRequest;
  return new Promise((resolve, reject) => {
    const req = request(url, { method: 'GET', headers, lookup: pinnedLookup, signal }, resolve);
    req.on('error', reject);
    req.end();
  });
}

async function readCapped(res: IncomingMessage, maxBytes: number): Promise<Uint8Array> {
  const declared = Number(res.headers['content-length']);
  if (declared > maxBytes) throw fail(`pack is larger than ${maxBytes} bytes`);
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of res as AsyncIterable<Buffer>) {
    size += chunk.byteLength;
    if (size > maxBytes) {
      res.destroy();
      throw fail(`pack is larger than ${maxBytes} bytes`);
    }
    chunks.push(chunk);
  }
  return new Uint8Array(Buffer.concat(chunks));
}

/**
 * GET for user-supplied URLs (SSRF-safe): every hop is validated with parsePackUrl, resolved once, checked
 * against the allowed-address rule and connected to the checked address only; redirects are followed
 * manually (bounded); the body is capped while streaming; one deadline covers everything.
 */
export async function guardedGet(start: URL, opts: GuardedGetOptions): Promise<GuardedResponse> {
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, opts.timeoutMs);
  try {
    let url = parsePackUrl(start.href, { allowInsecure: opts.allowInsecure });
    for (let hop = 0; ; hop++) {
      const pinned = await pinAddress(url, opts);
      const res = await requestOnce(url, pinned, { 'user-agent': 'mcr-pack-fetch', ...(opts.headers ?? {}) }, controller.signal);
      const location = res.headers.location;
      if (res.statusCode && res.statusCode >= 300 && res.statusCode < 400 && res.statusCode !== 304 && location) {
        res.resume();
        if (hop >= (opts.maxRedirects ?? 3)) throw fail('too many redirects');
        try {
          url = parsePackUrl(new URL(location, url).href, { allowInsecure: opts.allowInsecure });
        } catch (e) {
          throw fail(`redirect to ${location} is not allowed: ${(e as Error).message}`);
        }
        continue;
      }
      const status = res.statusCode ?? 0;
      const etag = res.headers.etag;
      const lastModified = res.headers['last-modified'];
      if (status !== 200) {
        res.resume();
        return { status, etag, lastModified };
      }
      return { status, etag, lastModified, body: await readCapped(res, opts.maxBytes) };
    }
  } catch (e) {
    if (timedOut) throw fail(`request timed out after ${opts.timeoutMs} ms`);
    if (e instanceof PackUrlError) throw e;
    throw fail((e as Error).message);
  } finally {
    clearTimeout(timer);
  }
}

import { BlockList, isIP } from 'node:net';

export type PackUrlErrorCode = 'BAD_PACK_URL' | 'PACK_FETCH_FAILED' | 'PACK_SHA1_MISMATCH' | 'RATE_LIMITED';
const STATUS: Record<PackUrlErrorCode, number> = { BAD_PACK_URL: 400, PACK_FETCH_FAILED: 502, PACK_SHA1_MISMATCH: 409, RATE_LIMITED: 429 };

export class PackUrlError extends Error {
  readonly status: number;
  constructor(readonly code: PackUrlErrorCode, message: string) {
    super(message);
    this.name = 'PackUrlError';
    this.status = STATUS[code];
  }
}

/** Everything that is not globally routable unicast: the server must never fetch from these on a user's behalf. */
const blocked = new BlockList();
for (const [net, prefix] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12],
  ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15],
  ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
] as const) blocked.addSubnet(net, prefix, 'ipv4');
for (const [net, prefix] of [
  ['::', 128], ['::1', 128], ['64:ff9b::', 96], ['64:ff9b:1::', 48], ['100::', 64], ['2001::', 32], ['2001:10::', 28],
  ['2001:db8::', 32], ['2002::', 16], ['fc00::', 7], ['fe80::', 10], ['ff00::', 8],
] as const) blocked.addSubnet(net, prefix, 'ipv6');

/** True only for globally routable unicast addresses (IPv4-mapped IPv6 is judged by its IPv4 part). */
export function isPublicAddress(ip: string): boolean {
  const family = isIP(ip);
  if (family === 4) return !blocked.check(ip, 'ipv4');
  if (family !== 6) return false;
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip);
  if (mapped) return !blocked.check(mapped[1], 'ipv4');
  if (/^::ffff:/i.test(ip)) return false; // hex-form mapped addresses: refuse rather than parse
  return !blocked.check(ip, 'ipv6');
}

export interface PackUrlOptions {
  /** Local development only: allow http, explicit ports and private addresses. */
  allowInsecure?: boolean;
}

const MAX_URL_LENGTH = 2048;

/**
 * Validates a user-supplied pack URL before anything is fetched: https only, default port, no credentials,
 * no non-public IP literals. Hostnames are checked again at connection time (see url-fetch.ts), because DNS
 * can point anywhere.
 */
export function parsePackUrl(raw: string, opts: PackUrlOptions = {}): URL {
  const bad = (why: string) => new PackUrlError('BAD_PACK_URL', `pack URL ${why}`);
  if (raw.length > MAX_URL_LENGTH) throw bad(`is longer than ${MAX_URL_LENGTH} characters`);
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw bad('is not a valid URL');
  }
  const insecure = opts.allowInsecure === true;
  if (url.protocol !== 'https:' && !(insecure && url.protocol === 'http:')) throw bad('must use https');
  if (url.username || url.password) throw bad('must not contain credentials');
  if (url.port && !insecure) throw bad('must not use an explicit port');
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (isIP(host) && !insecure && !isPublicAddress(host)) throw bad('points to a non-public address');
  return url;
}

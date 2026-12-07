import { createHash } from 'node:crypto';
import { LRUCache } from 'lru-cache';
import { decodePng, type RGBAImage } from '@mcr/core';

export class BadSkinError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'BadSkinError';
  }
}

export interface SkinResult {
  image: RGBAImage;
  slim: boolean;
  source: 'default' | 'mojang' | 'url';
  sha1: string;
  /** Username/UUID lookups can change when the player changes skin. */
  volatile: boolean;
  warning?: string;
}

export interface SkinResolverOptions {
  defaults: { classic: Uint8Array; slim: Uint8Array };
  allowedHosts?: string[];
  fetch?: typeof fetch;
  timeoutMs?: number;
  maxBytes?: number;
}

export const DEFAULT_SKIN_HOSTS = ['textures.minecraft.net'];
const MOJANG_HOSTS = ['api.mojang.com', 'sessionserver.mojang.com'];
const PROFILE_URL = 'https://api.mojang.com/users/profiles/minecraft/';
const SESSION_URL = 'https://sessionserver.mojang.com/session/minecraft/profile/';
const USERNAME = /^[A-Za-z0-9_]{1,16}$/;
const UUID = /^[0-9a-f]{8}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{12}$/i;
const PROFILE_TTL = 10 * 60_000;
const MISSING_TTL = 60_000;
const MAX_REDIRECTS = 3;

interface Loaded { image: RGBAImage; sha1: string }
type Profile = { url?: string; slim: boolean } | 'missing';

class Semaphore {
  private active = 0;
  private readonly queue: (() => void)[] = [];
  constructor(private readonly limit: number) {}
  async run<T>(fn: () => Promise<T>): Promise<T> {
    if (this.active >= this.limit) await new Promise<void>((r) => this.queue.push(r));
    this.active++;
    try {
      return await fn();
    } finally {
      this.active--;
      this.queue.shift()?.();
    }
  }
}

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const MOJANG_JSON_MAX = 64 * 1024;

/**
 * Read the declared size from the IHDR chunk so oversized images are rejected before decoding. Interlaced PNGs
 * are refused too: pngjs caps the inflated size only for non-interlaced images.
 */
function checkPngHeader(bytes: Uint8Array): void {
  const isPng = bytes.byteLength >= 24 && PNG_SIGNATURE.every((b, i) => bytes[i] === b) && String.fromCharCode(...bytes.subarray(12, 16)) === 'IHDR';
  const view = isPng ? new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength) : undefined;
  const width = view?.getUint32(16);
  const height = view?.getUint32(20);
  if (width !== 64 || (height !== 64 && height !== 32)) {
    throw new Error(`skin must be 64×64 or 64×32, got ${view ? `${width}×${height}` : 'a non-PNG file'}`);
  }
  if (bytes.byteLength < 29) throw new Error('truncated PNG header');
  if (bytes[28] !== 0) throw new Error('interlaced skins are not supported');
}

/** Stream a body, aborting once it exceeds `max` bytes (content-length may be absent). */
async function readLimited(res: Response, max: number, what: string): Promise<Uint8Array> {
  const tooBig = () => new Error(`${what} is larger than ${max} bytes`);
  const reader = res.body?.getReader();
  if (!reader) return new Uint8Array(0);
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > max) {
      await reader.cancel().catch(() => {});
      throw tooBig();
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) {
    out.set(c, off);
    off += c.byteLength;
  }
  return out;
}

function loadSkin(bytes: Uint8Array): Loaded {
  checkPngHeader(bytes);
  const image = decodePng(bytes);
  if (image.width !== 64 || (image.height !== 64 && image.height !== 32)) {
    throw new Error(`skin must be 64×64 or 64×32, got ${image.width}×${image.height}`);
  }
  return { image, sha1: createHash('sha1').update(bytes).digest('hex') };
}

export class SkinResolver {
  private readonly skinHosts: Set<string>;
  private readonly fetchImpl: typeof fetch;
  private readonly timeoutMs: number;
  private readonly maxBytes: number;
  private readonly defaults: { classic: Loaded; slim: Loaded };
  private readonly profiles = new LRUCache<string, Profile>({ max: 5000, ttl: PROFILE_TTL });
  private readonly images = new LRUCache<string, Loaded>({ max: 500 });
  private readonly mojang = new Semaphore(4);

  constructor(opts: SkinResolverOptions) {
    this.skinHosts = new Set([...DEFAULT_SKIN_HOSTS, ...(opts.allowedHosts ?? [])].map((h) => h.toLowerCase()));
    this.fetchImpl = opts.fetch ?? fetch;
    this.timeoutMs = opts.timeoutMs ?? 5_000;
    this.maxBytes = opts.maxBytes ?? 1024 * 1024;
    this.defaults = { classic: loadSkin(opts.defaults.classic), slim: loadSkin(opts.defaults.slim) };
  }

  async resolve(skin: string | undefined, model: 'auto' | 'classic' | 'slim'): Promise<SkinResult> {
    const s = skin?.trim() ?? '';
    if (!s) return this.fallback(model === 'slim', false);
    if (/^[a-z]+:\/\//i.test(s)) {
      this.checkSkinUrl(s);
      try {
        return { ...(await this.image(s)), slim: model === 'slim', source: 'url', volatile: false };
      } catch (e) {
        return this.fallback(model === 'slim', false, `skin ${s}: ${(e as Error).message}`);
      }
    }
    if (!USERNAME.test(s) && !UUID.test(s)) throw new BadSkinError(`"${s}" is not a Minecraft username, UUID or skin URL`);
    try {
      const profile = await this.profile(s);
      if (profile === 'missing') return this.fallback(model === 'slim', true, `no Minecraft profile "${s}"`);
      const slim = model === 'auto' ? profile.slim : model === 'slim';
      if (!profile.url) return this.fallback(slim, true);
      try {
        this.checkSkinUrl(profile.url);
      } catch (e) {
        return this.fallback(slim, true, `skin lookup for ${s} failed: ${(e as Error).message}`);
      }
      return { ...(await this.image(profile.url)), slim, source: 'mojang', volatile: true };
    } catch (e) {
      return this.fallback(model === 'slim', true, `skin lookup for ${s} failed: ${(e as Error).message}`);
    }
  }

  private fallback(slim: boolean, volatile: boolean, warning?: string): SkinResult {
    const d = slim ? this.defaults.slim : this.defaults.classic;
    return { image: d.image, sha1: d.sha1, slim, source: 'default', volatile, warning };
  }

  private checkSkinUrl(url: string): void {
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      throw new BadSkinError(`invalid skin URL ${url}`);
    }
    if (parsed.protocol !== 'https:') throw new BadSkinError(`skin URL must be https: ${url}`);
    if (!this.skinHosts.has(parsed.hostname)) throw new BadSkinError(`skin host ${parsed.hostname} is not allowed`);
    if (parsed.port !== '') throw new BadSkinError(`skin URL must not specify a port: ${url}`);
  }

  /** GET with manual redirects; every hop must stay on an allowed host. */
  private async get(url: string, hosts: Set<string>): Promise<Response> {
    let current = url;
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      const res = await this.fetchImpl(current, { redirect: 'manual', signal: AbortSignal.timeout(this.timeoutMs) });
      const location = res.headers.get('location');
      if (res.status >= 300 && res.status < 400 && location) {
        const next = new URL(location, current);
        if (next.protocol !== 'https:' || !hosts.has(next.hostname) || next.port !== '') throw new Error(`redirect to ${next.host} is not allowed`);
        current = next.toString();
        continue;
      }
      return res;
    }
    throw new Error('too many redirects');
  }

  private async image(url: string): Promise<Loaded> {
    const cached = this.images.get(url);
    if (cached) return cached;
    const res = await this.get(url, this.skinHosts);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const declared = Number(res.headers.get('content-length'));
    if (declared > this.maxBytes) throw new Error(`skin is larger than ${this.maxBytes} bytes`);
    const bytes = await readLimited(res, this.maxBytes, 'skin');
    const loaded = loadSkin(bytes);
    this.images.set(url, loaded);
    return loaded;
  }

  private async mojangJson(url: string): Promise<unknown | undefined> {
    return this.mojang.run(async () => {
      const res = await this.get(url, new Set([...MOJANG_HOSTS, ...this.skinHosts]));
      if (res.status === 204 || res.status === 404) return undefined;
      if (!res.ok) throw new Error(`Mojang API HTTP ${res.status}`);
      return JSON.parse(new TextDecoder().decode(await readLimited(res, MOJANG_JSON_MAX, 'response')));
    });
  }

  private async profile(nameOrUuid: string): Promise<Profile> {
    const key = nameOrUuid.toLowerCase();
    const cached = this.profiles.get(key);
    if (cached) return cached;
    let uuid = UUID.test(nameOrUuid) ? nameOrUuid.replace(/-/g, '').toLowerCase() : undefined;
    if (!uuid) {
      const byName = (await this.mojangJson(PROFILE_URL + encodeURIComponent(nameOrUuid))) as { id?: string } | undefined;
      if (!byName?.id) {
        this.profiles.set(key, 'missing', { ttl: MISSING_TTL });
        return 'missing';
      }
      if (!UUID.test(byName.id)) throw new Error('Mojang returned a malformed profile id');
      uuid = byName.id.replace(/-/g, '').toLowerCase();
    }
    const session = (await this.mojangJson(SESSION_URL + uuid)) as { properties?: { name: string; value: string }[] } | undefined;
    const textures = session?.properties?.find((p) => p.name === 'textures');
    if (!textures) {
      this.profiles.set(key, 'missing', { ttl: MISSING_TTL });
      return 'missing';
    }
    const decoded = JSON.parse(Buffer.from(textures.value, 'base64').toString('utf8')) as {
      textures?: { SKIN?: { url?: string; metadata?: { model?: string } } };
    };
    const skin = decoded.textures?.SKIN;
    const profile: Profile = { url: skin?.url?.replace(/^http:\/\//, 'https://'), slim: skin?.metadata?.model === 'slim' };
    this.profiles.set(key, profile);
    return profile;
  }
}

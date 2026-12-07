import { describe, it, expect } from 'vitest';
import pngjs from 'pngjs';
import { BadSkinError, SkinResolver } from '../src/skins';

const { PNG } = pngjs;
const png = (w: number, h: number, rgb: [number, number, number]) => {
  const p = new PNG({ width: w, height: h });
  for (let i = 0; i < w * h; i++) p.data.set([...rgb, 255], i * 4);
  return new Uint8Array(PNG.sync.write(p));
};
const STEVE = png(64, 64, [1, 1, 1]);
const ALEX = png(64, 64, [2, 2, 2]);
const NOTCH_SKIN = png(64, 64, [9, 9, 9]);
const UUID = '069a79f444e94726a5befca90e38aaf5';
const SKIN_URL = 'https://textures.minecraft.net/texture/abc';
const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64');

type Route = (url: string) => Response | Promise<Response>;
function fakeFetch(routes: Record<string, Route>) {
  const calls: string[] = [];
  const f = (async (input: string | URL) => {
    const url = String(input);
    calls.push(url);
    const route = routes[url];
    return route ? route(url) : new Response('not found', { status: 404 });
  }) as unknown as typeof fetch;
  return { f, calls };
}

const mojang = (slim: boolean): Record<string, Route> => ({
  'https://api.mojang.com/users/profiles/minecraft/Notch': () => Response.json({ id: UUID, name: 'Notch' }),
  [`https://sessionserver.mojang.com/session/minecraft/profile/${UUID}`]: () =>
    Response.json({ properties: [{ name: 'textures', value: b64({ textures: { SKIN: { url: 'http://textures.minecraft.net/texture/abc', ...(slim ? { metadata: { model: 'slim' } } : {}) } } }) }] }),
  [SKIN_URL]: () => new Response(NOTCH_SKIN),
});

const resolver = (routes: Record<string, Route>, extra: Partial<ConstructorParameters<typeof SkinResolver>[0]> = {}) => {
  const { f, calls } = fakeFetch(routes);
  return { r: new SkinResolver({ defaults: { classic: STEVE, slim: ALEX }, fetch: f, ...extra }), calls };
};
const pixel = (img: { data: Uint8Array }) => img.data[0];

describe('SkinResolver', () => {
  it('no skin → default Steve (classic) or Alex (slim)', async () => {
    const { r } = resolver({});
    const steve = await r.resolve(undefined, 'auto');
    expect([steve.source, steve.slim, pixel(steve.image), steve.volatile]).toEqual(['default', false, 1, false]);
    expect(pixel((await r.resolve('', 'slim')).image)).toBe(2);
  });

  it('username → Mojang profile → skin (https), slim from metadata, cached', async () => {
    const { r, calls } = resolver(mojang(true));
    const s = await r.resolve('Notch', 'auto');
    expect([s.source, s.slim, pixel(s.image), s.volatile, s.warning]).toEqual(['mojang', true, 9, true, undefined]);
    expect(s.sha1).toMatch(/^[0-9a-f]{40}$/);
    expect(calls).toContain(SKIN_URL); // http upgraded to https
    const n = calls.length;
    await r.resolve('notch', 'classic');
    expect(calls.length).toBe(n); // profile + image cached (case-insensitive)
    expect((await r.resolve('Notch', 'classic')).slim).toBe(false); // explicit model wins
  });

  it('UUID (dashed) goes straight to the session server', async () => {
    const { r, calls } = resolver(mojang(false));
    const s = await r.resolve('069a79f4-44e9-4726-a5be-fca90e38aaf5', 'auto');
    expect(s.source).toBe('mojang');
    expect(calls.some((c) => c.includes('api.mojang.com'))).toBe(false);
  });

  it('unknown name → default + SKIN_FALLBACK warning, negatively cached', async () => {
    const { r, calls } = resolver({ 'https://api.mojang.com/users/profiles/minecraft/Nobody': () => new Response(null, { status: 204 }) });
    const s = await r.resolve('Nobody', 'auto');
    expect([s.source, s.volatile]).toEqual(['default', true]);
    expect(s.warning).toMatch(/Nobody/);
    await r.resolve('Nobody', 'auto');
    expect(calls).toHaveLength(1);
  });

  it('Mojang errors (429) fall back and are not cached', async () => {
    const { r, calls } = resolver({ 'https://api.mojang.com/users/profiles/minecraft/Notch': () => new Response('slow down', { status: 429 }) });
    expect((await r.resolve('Notch', 'auto')).warning).toMatch(/429/);
    await r.resolve('Notch', 'auto');
    expect(calls).toHaveLength(2);
  });

  it('skin URLs: allowlisted https only; others are BadSkinError', async () => {
    const { r } = resolver({ [SKIN_URL]: () => new Response(NOTCH_SKIN) });
    const s = await r.resolve(SKIN_URL, 'auto');
    expect([s.source, s.slim, pixel(s.image)]).toEqual(['url', false, 9]);
    await expect(r.resolve('http://textures.minecraft.net/texture/abc', 'auto')).rejects.toThrow(BadSkinError);
    await expect(r.resolve('https://evil.example/skin.png', 'auto')).rejects.toThrow(BadSkinError);
    await expect(r.resolve('not a name!', 'auto')).rejects.toThrow(BadSkinError);
  });

  it('extra hosts via allowedHosts; redirects to other hosts are refused (fallback + warning)', async () => {
    const { r } = resolver(
      {
        'https://skins.example/a.png': () => new Response(NOTCH_SKIN),
        'https://skins.example/r.png': () => new Response(null, { status: 302, headers: { location: 'http://169.254.169.254/latest' } }),
      },
      { allowedHosts: ['skins.example'] },
    );
    expect((await r.resolve('https://skins.example/a.png', 'auto')).source).toBe('url');
    const redirected = await r.resolve('https://skins.example/r.png', 'auto');
    expect(redirected.source).toBe('default');
    expect(redirected.warning).toMatch(/not allowed/);
  });

  it('wrong image size or oversize download → default + warning', async () => {
    const { r } = resolver({ [SKIN_URL]: () => new Response(png(32, 32, [5, 5, 5])) });
    expect((await r.resolve(SKIN_URL, 'auto')).warning).toMatch(/64×64 or 64×32/);
    const { r: small } = resolver({ [SKIN_URL]: () => new Response(NOTCH_SKIN) }, { maxBytes: 10 });
    expect((await small.resolve(SKIN_URL, 'auto')).warning).toMatch(/larger than 10 bytes/);
  });

  it('rejects a PNG header declaring huge dimensions before decoding', async () => {
    const header = new Uint8Array(24);
    header.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
    new DataView(header.buffer).setUint32(16, 30000);
    new DataView(header.buffer).setUint32(20, 30000);
    const { r } = resolver({ [SKIN_URL]: () => new Response(header) });
    const s = await r.resolve(SKIN_URL, 'auto');
    expect(s.source).toBe('default');
    expect(s.warning).toMatch(/64×64 or 64×32, got 30000×30000/);
  });

  it('rejects interlaced PNGs before decoding (pngjs does not cap their inflate size)', async () => {
    const header = new Uint8Array(29);
    header.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
    new DataView(header.buffer).setUint32(16, 64);
    new DataView(header.buffer).setUint32(20, 64);
    header.set([8, 6, 0, 0, 1], 24); // bit depth, colour type, compression, filter, interlace = Adam7
    const { r } = resolver({ [SKIN_URL]: () => new Response(header) });
    const s = await r.resolve(SKIN_URL, 'auto');
    expect(s.source).toBe('default');
    expect(s.warning).toMatch(/interlaced skins are not supported/);
  });

  it('allowedHosts are case-insensitive', async () => {
    const { r } = resolver({ 'https://skins.example/a.png': () => new Response(NOTCH_SKIN) }, { allowedHosts: ['Skins.Example'] });
    expect((await r.resolve('https://skins.example/a.png', 'auto')).source).toBe('url');
  });

  it('skin URLs and redirects with an explicit port are refused', async () => {
    const { r, calls } = resolver({
      'https://textures.minecraft.net:8443/texture/abc': () => new Response(NOTCH_SKIN),
      'https://textures.minecraft.net/texture/r': () => new Response(null, { status: 302, headers: { location: 'https://textures.minecraft.net:8443/texture/abc' } }),
    });
    await expect(r.resolve('https://textures.minecraft.net:8443/texture/abc', 'auto')).rejects.toThrow(BadSkinError);
    const redirected = await r.resolve('https://textures.minecraft.net/texture/r', 'auto');
    expect(redirected.source).toBe('default');
    expect(redirected.warning).toMatch(/not allowed/);
    expect(calls.some((c) => c.includes(':8443'))).toBe(false);
  });

  it('bounds chunked downloads without content-length', async () => {
    const chunked = () =>
      new Response(
        new ReadableStream<Uint8Array>({
          start(c) {
            for (let i = 0; i < 5; i++) c.enqueue(new Uint8Array(6));
            c.close();
          },
        }),
      );
    const { r } = resolver({ [SKIN_URL]: chunked }, { maxBytes: 10 });
    expect((await r.resolve(SKIN_URL, 'auto')).warning).toMatch(/larger than 10 bytes/);
  });

  it('Mojang-supplied skin URL is checked on the first hop', async () => {
    const routes = mojang(false);
    routes[`https://sessionserver.mojang.com/session/minecraft/profile/${UUID}`] = () =>
      Response.json({ properties: [{ name: 'textures', value: b64({ textures: { SKIN: { url: 'https://evil.example/x.png' } } }) }] });
    const { r, calls } = resolver(routes);
    const s = await r.resolve('Notch', 'auto');
    expect(s.source).toBe('default');
    expect(s.warning).toMatch(/not allowed/);
    expect(calls.some((c) => c.includes('evil.example'))).toBe(false);
  });

  it('rejects a malformed profile id from the profile API', async () => {
    const { r, calls } = resolver({ 'https://api.mojang.com/users/profiles/minecraft/Notch': () => Response.json({ id: '../../x' }) });
    const s = await r.resolve('Notch', 'auto');
    expect(s.source).toBe('default');
    expect(s.warning).toBeTruthy();
    expect(calls.some((c) => c.includes('sessionserver'))).toBe(false);
  });
});

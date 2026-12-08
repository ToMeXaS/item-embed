import { describe, it, expect } from 'vitest';
import { buildApp } from '../src/app';
import { PackRegistry } from '../src/registry';
import { SkinResolver } from '../src/skins';
import type { ApiError, PlayerMeshJson } from '@mcr/core/wire';
import { playerPack, png } from './player-fixture';

const UUID = '069a79f444e94726a5befca90e38aaf5';
const UUID2 = '11111111111111111111111111111111';
const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64');
const fakeFetch = (async (input: string | URL) => {
  const url = String(input);
  if (url.endsWith('/minecraft/Notch')) return Response.json({ id: UUID });
  if (url.endsWith(`/profile/${UUID}`)) return Response.json({ properties: [{ name: 'textures', value: b64({ textures: { SKIN: { url: 'https://textures.minecraft.net/texture/n' } } }) }] });
  if (url.endsWith('/minecraft/Twin')) return Response.json({ id: UUID2 });
  if (url.endsWith(`/profile/${UUID2}`)) return Response.json({ properties: [{ name: 'textures', value: b64({ textures: { SKIN: { url: 'https://textures.minecraft.net/texture/twin' } } }) }] });
  if (url === 'https://textures.minecraft.net/texture/twin') return new Response(Buffer.from(playerPack().read('assets/minecraft/textures/entity/player/wide/steve.png')!));
  if (url === 'https://textures.minecraft.net/texture/n') return new Response(Buffer.from(png(64, 64, [9, 9, 9])));
  return new Response(null, { status: 404 });
}) as unknown as typeof fetch;

function app(withSkins = true) {
  const pack = playerPack();
  const registry = new PackRegistry(pack);
  const skins = new SkinResolver({
    defaults: { classic: pack.read('assets/minecraft/textures/entity/player/wide/steve.png')!, slim: pack.read('assets/minecraft/textures/entity/player/slim/alex.png')! },
    fetch: fakeFetch,
  });
  return buildApp({ registry, skins: withSkins ? skins : undefined });
}

describe('GET /api/player/mesh', () => {
  it('renders the default skin with armour and a held item', async () => {
    const res = await app().inject('/api/player/mesh?helmet=iron_helmet&mainhand=stick');
    expect(res.statusCode).toBe(200);
    expect(res.headers['cache-control']).toBe('public, no-cache');
    const body = res.json<PlayerMeshJson>();
    expect(body.skin).toEqual({ source: 'default', model: 'classic' });
    expect(body.parts.some((p) => p.name.startsWith('helmet:humanoid'))).toBe(true);
    expect(body.held.map((h) => h.slot)).toEqual(['mainhand']);
    expect(Buffer.from(body.atlas.png, 'base64').subarray(1, 4).toString()).toBe('PNG');
    expect(Buffer.from(body.held[0].mesh.atlas.png, 'base64').subarray(1, 4).toString()).toBe('PNG');
  });

  it('username skins are revalidated like everything else and change the ETag', async () => {
    const a = app();
    const plain = await a.inject('/api/player/mesh');
    const notch = await a.inject('/api/player/mesh?skin=Notch');
    expect(notch.statusCode).toBe(200);
    expect(notch.headers['cache-control']).toBe('public, no-cache');
    expect(notch.json<PlayerMeshJson>().skin.source).toBe('mojang');
    expect(notch.headers.etag).not.toBe(plain.headers.etag);
    const again = await a.inject({ url: '/api/player/mesh?skin=Notch', headers: { 'if-none-match': notch.headers.etag as string } });
    expect(again.statusCode).toBe(304);
  });

  it('identical skin bytes via different sources do not share a cache entry', async () => {
    const a = app();
    const def = await a.inject('/api/player/mesh');
    const twin = await a.inject('/api/player/mesh?skin=Twin');
    expect(def.json<PlayerMeshJson>().skin.source).toBe('default');
    expect(twin.json<PlayerMeshJson>().skin.source).toBe('mojang');
    expect(twin.headers.etag).not.toBe(def.headers.etag);
  });

  it('unknown username falls back with a SKIN_FALLBACK warning', async () => {
    const body = (await app().inject('/api/player/mesh?skin=Nobody')).json<PlayerMeshJson>();
    expect(body.skin.source).toBe('default');
    expect(body.warnings.map((w) => w.code)).toContain('SKIN_FALLBACK');
  });

  it('maps errors: BAD_SKIN, UNKNOWN_ITEM and BAD_COMPONENTS name the problem', async () => {
    const a = app();
    const bad = await a.inject('/api/player/mesh?skin=https://evil.example/s.png');
    expect([bad.statusCode, bad.json<ApiError>().code]).toEqual([400, 'BAD_SKIN']);
    const unknown = await a.inject('/api/player/mesh?boots=nope_boots');
    expect([unknown.statusCode, unknown.json<ApiError>().code]).toEqual([404, 'UNKNOWN_ITEM']);
    expect(unknown.json<ApiError>().message).toMatch(/^boots:/);
    const comps = await a.inject('/api/player/mesh?helmet=iron_helmet&helmet_components=%7Bbroken');
    expect([comps.statusCode, comps.json<ApiError>().code]).toEqual([400, 'BAD_COMPONENTS']);
    expect(comps.json<ApiError>().message).toMatch(/^helmet:/);
  });

  it('a non-wearable item renders without it and warns NOT_EQUIPPABLE', async () => {
    const body = (await app().inject('/api/player/mesh?helmet=stick')).json<PlayerMeshJson>();
    expect(body.warnings.map((w) => w.code)).toEqual(['NOT_EQUIPPABLE']);
  });

  it('503 when skin resolution is not configured', async () => {
    expect((await app(false).inject('/api/player/mesh')).statusCode).toBe(503);
  });
});

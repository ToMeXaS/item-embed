import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { zipSync, strToU8 } from 'fflate';
import type { Pack } from '@mcr/core';
import { RemotePackSource } from '../src/remote-pack';

const packZip = (version: string) =>
  zipSync({ 'pack.mcmeta': strToU8('{}'), 'assets/nexo/items/sofa.json': strToU8(JSON.stringify({ version })) });

const quiet = { info: () => {}, warn: () => {} };

let server: Server;
let url: string;
let body: Uint8Array;
let status: number;
let requests: number;
let cacheFile: string;

beforeEach(async () => {
  body = packZip('v1');
  status = 200;
  requests = 0;
  cacheFile = join(mkdtempSync(join(tmpdir(), 'mcr-remote-')), 'nexo.zip');
  server = createServer((_req, res) => {
    requests++;
    res.statusCode = status;
    res.setHeader('content-type', 'application/zip');
    res.end(status === 200 ? Buffer.from(body) : 'nope');
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/pack.zip`;
});

afterEach(async () => {
  await new Promise<void>((r) => server.close(() => r()));
});

const sofa = (p: Pack) => JSON.parse(new TextDecoder().decode(p.read('assets/nexo/items/sofa.json')!)).version;

describe('RemotePackSource', () => {
  it('init() downloads the pack and writes the on-disk cache', async () => {
    const source = new RemotePackSource({ id: 'nexo', url, cacheFile, log: quiet }, () => {});
    const pack = await source.init();
    expect(pack.id).toBe('nexo');
    expect(sofa(pack)).toBe('v1');
    expect(source.sha1).toMatch(/^[0-9a-f]{40}$/);
    expect(readFileSync(cacheFile)).toEqual(Buffer.from(body));
  });

  it('refresh() reports unchanged content without swapping the pack', async () => {
    const updates: Pack[] = [];
    const source = new RemotePackSource({ id: 'nexo', url, cacheFile, log: quiet }, (p) => updates.push(p));
    await source.init();
    expect(await source.refresh()).toEqual({ changed: false, sha1: source.sha1 });
    expect(updates).toHaveLength(0);
  });

  it('refresh() swaps in new content and updates the cache when the hash changes', async () => {
    const updates: Pack[] = [];
    const source = new RemotePackSource({ id: 'nexo', url, cacheFile, log: quiet }, (p) => updates.push(p));
    await source.init();
    const firstSha = source.sha1;
    body = packZip('v2');
    const result = await source.refresh();
    expect(result.changed).toBe(true);
    expect(result.sha1).not.toBe(firstSha);
    expect(updates.map(sofa)).toEqual(['v2']);
    expect(readFileSync(cacheFile)).toEqual(Buffer.from(body));
  });

  it('a failed refresh keeps the last good pack and records the error', async () => {
    const updates: Pack[] = [];
    const source = new RemotePackSource({ id: 'nexo', url, cacheFile, log: quiet }, (p) => updates.push(p));
    await source.init();
    const sha = source.sha1;
    status = 500;
    await expect(source.refresh()).rejects.toThrow(/HTTP 500/);
    expect(source.sha1).toBe(sha);
    expect(source.lastError).toMatch(/HTTP 500/);
    expect(updates).toHaveLength(0);
  });

  it('init() falls back to the cached copy when the URL is down', async () => {
    await new RemotePackSource({ id: 'nexo', url, cacheFile, log: quiet }, () => {}).init();
    status = 503;
    const pack = await new RemotePackSource({ id: 'nexo', url, cacheFile, log: quiet }, () => {}).init();
    expect(sofa(pack)).toBe('v1');
  });

  it('init() fails when the URL is down and there is no cache', async () => {
    status = 503;
    await expect(new RemotePackSource({ id: 'nexo', url, cacheFile, log: quiet }, () => {}).init()).rejects.toThrow(/HTTP 503/);
    expect(existsSync(cacheFile)).toBe(false);
  });

  it('rejects downloads over the size limit', async () => {
    const source = new RemotePackSource({ id: 'nexo', url, cacheFile, maxDownloadBytes: 10, log: quiet }, () => {});
    await expect(source.init()).rejects.toThrow(/larger than 10 bytes/);
  });

  it('concurrent refreshes share one download', async () => {
    const source = new RemotePackSource({ id: 'nexo', url, cacheFile, log: quiet }, () => {});
    await source.init();
    requests = 0;
    await Promise.all([source.refresh(), source.refresh(), source.refresh()]);
    expect(requests).toBe(1);
  });
});

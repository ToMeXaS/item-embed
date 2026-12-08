import { describe, it, expect } from 'vitest';
import { isPublicAddress, parsePackUrl, PackUrlError } from '../src/url-guard';

describe('isPublicAddress', () => {
  it('accepts public IPv4/IPv6', () => {
    for (const ip of ['8.8.8.8', '1.1.1.1', '93.184.216.34', '2606:4700:4700::1111', '2001:4860:4860::8888']) {
      expect(isPublicAddress(ip), ip).toBe(true);
    }
  });

  it('rejects private, loopback, link-local, CGNAT, multicast, reserved and mapped/embedded private addresses', () => {
    for (const ip of [
      '127.0.0.1', '127.8.8.8', '10.0.0.1', '172.16.0.1', '172.31.255.255', '192.168.1.1', '169.254.169.254',
      '100.64.0.1', '100.127.255.254', '0.0.0.0', '224.0.0.1', '255.255.255.255', '192.0.0.1', '198.18.0.1',
      '::', '::1', 'fe80::1', 'fc00::1', 'fd12:3456::1', 'ff02::1', '::ffff:127.0.0.1', '::ffff:10.0.0.1', '64:ff9b::7f00:1',
      'not-an-ip',
    ]) {
      expect(isPublicAddress(ip), ip).toBe(false);
    }
  });
});

describe('parsePackUrl', () => {
  it('accepts https URLs on the default port', () => {
    expect(parsePackUrl('https://acme.net/pack.zip').href).toBe('https://acme.net/pack.zip');
  });

  it('rejects non-https, credentials, explicit ports, IP literals that are not public, and junk', () => {
    for (const bad of [
      'http://acme.net/pack.zip', 'ftp://acme.net/pack.zip', 'https://user:pw@acme.net/pack.zip',
      'https://acme.net:8443/pack.zip', 'https://127.0.0.1/pack.zip', 'https://[::1]/pack.zip', 'https://10.1.2.3/p.zip',
      'not a url', 'https://' + 'a'.repeat(2100) + '.net/p.zip',
    ]) {
      expect(() => parsePackUrl(bad), bad).toThrow(PackUrlError);
    }
  });

  it('allowInsecure (local development only) permits http, ports and private literals', () => {
    expect(parsePackUrl('http://127.0.0.1:8082/', { allowInsecure: true }).href).toBe('http://127.0.0.1:8082/');
  });

  it('errors carry a code and HTTP status', () => {
    try {
      parsePackUrl('http://acme.net/p.zip');
      expect.unreachable();
    } catch (e) {
      expect((e as PackUrlError).code).toBe('BAD_PACK_URL');
      expect((e as PackUrlError).status).toBe(400);
    }
  });
});

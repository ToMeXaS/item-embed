import { describe, it, expect } from 'vitest';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { watchPack } from '../src/watch';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('watchPack', () => {
  it('calls back once after a burst of writes to a zip, and not for other files', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'mcr-watch-'));
    const file = join(dir, 'pack.zip');
    writeFileSync(file, 'v1');
    let calls = 0;
    const stop = watchPack(file, () => calls++, 120);
    await sleep(50);
    writeFileSync(join(dir, 'other.txt'), 'x');
    await sleep(250);
    expect(calls).toBe(0);
    for (let i = 0; i < 5; i++) {
      writeFileSync(file, `v${i}`);
      await sleep(15);
    }
    await sleep(400);
    expect(calls).toBe(1);
    stop();
    writeFileSync(file, 'after stop');
    await sleep(300);
    expect(calls).toBe(1);
  });

  it('watches a pack folder recursively', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'mcr-watch-'));
    mkdirSync(join(dir, 'assets', 'x'), { recursive: true });
    let calls = 0;
    const stop = watchPack(dir, () => calls++, 120);
    await sleep(50);
    writeFileSync(join(dir, 'assets', 'x', 'a.json'), '{}');
    await sleep(400);
    expect(calls).toBe(1);
    stop();
  });
});

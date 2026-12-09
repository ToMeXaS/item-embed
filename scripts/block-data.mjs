// Regenerates packages/core/src/block-data.json: which block each item places (default state, tall or not) and
// painting sizes, by running Minecraft 26.x's own code. Needs a JDK. Usage: pnpm block-data
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fetchClient, jdkTool, ROOT } from './mc-client.mjs';

const VERSION = JSON.parse(readFileSync(new URL('../minecraft-version.json', import.meta.url), 'utf8')).minecraft;
const OUT = join(ROOT, 'packages', 'core', 'src', 'block-data.json');

async function main() {
  const { dir, jar, libs, mappings } = await fetchClient(VERSION, { libraries: true });
  if (mappings) throw new Error('block-data needs an unobfuscated client (26.1+)');
  const work = join(dir, 'block-data');
  mkdirSync(work, { recursive: true });
  const sep = process.platform === 'win32' ? ';' : ':';
  const classpath = [jar, ...libs].join(sep);
  execFileSync(jdkTool('javac'), ['-cp', classpath, '-d', join(work, 'classes'), join(ROOT, 'scripts', 'block-data', 'BlockData.java')], { stdio: 'inherit' });
  const out = join(work, 'block-data.json');
  execFileSync(jdkTool('java'), ['-cp', [join(work, 'classes'), classpath].join(sep), 'mcrdump.BlockData', out], { cwd: work, stdio: 'ignore' });
  const data = JSON.parse(readFileSync(out, 'utf8'));
  if (Object.keys(data.items).length < 800) throw new Error('too few block items; the extraction needs updating');
  writeFileSync(OUT, `${JSON.stringify({ version: VERSION, ...data })}\n`);
  console.log(`wrote ${Object.keys(data.items).length} block items, ${Object.keys(data.paintings).length} paintings to ${OUT}`);
}
main().catch((e) => { console.error(e); process.exit(1); });

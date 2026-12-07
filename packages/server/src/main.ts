import { existsSync } from 'node:fs';
import { loadPackFromPath } from '@mcr/core/node';
import { loadConfig } from './config';
import { PackRegistry } from './registry';
import { buildApp } from './app';

const config = loadConfig();
if (!existsSync(config.vanillaDir)) {
  console.error(`vanilla assets not found at ${config.vanillaDir} — run \`pnpm fetch-vanilla\` first`);
  process.exit(1);
}
const registry = new PackRegistry(loadPackFromPath('vanilla', config.vanillaDir));
for (const p of config.packs) registry.add(loadPackFromPath(p.id, p.path), p.parent ?? 'vanilla');

const app = buildApp({ registry, viewerDir: existsSync(config.viewerDir) ? config.viewerDir : undefined });
await app.listen({ port: config.port, host: '0.0.0.0' });
console.log(`packs: ${registry.ids().join(', ')}`);

import { defineConfig } from '@playwright/test';
import { fileURLToPath } from 'node:url';

/** e2e pack registry: render-artifact fixtures + the local Nexo pack (skipped by its test if unreachable). */
const PACKS_CONFIG = fileURLToPath(new URL('./e2e/packs.json', import.meta.url));

export default defineConfig({
  testDir: 'e2e',
  timeout: 60_000,
  use: {
    baseURL: 'http://localhost:3100',
    launchOptions: { args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] },
  },
  webServer: {
    command: 'pnpm build && pnpm start',
    env: { PORT: '3100', PACKS_CONFIG },
    url: 'http://localhost:3100/api/items',
    timeout: 180_000,
    reuseExistingServer: false,
  },
});

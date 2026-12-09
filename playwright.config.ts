import { defineConfig, devices } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/** e2e pack registry: render-artifact fixtures + the local Nexo pack (skipped by its test if unreachable). */
const PACKS_CONFIG = fileURLToPath(new URL('./e2e/packs.json', import.meta.url));
/** Uploads go to a fresh directory each run; the uploadable e2e pack's token. */
const DATA_DIR = mkdtempSync(join(tmpdir(), 'mcr-e2e-data-'));
export const E2E_UPLOAD_TOKEN = 'e2e-upload-token';

export default defineConfig({
  testDir: 'e2e',
  timeout: 60_000,
  use: { baseURL: 'http://localhost:3100' },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'], launchOptions: { args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] } },
    },
    // Firefox renders through its own WebGL stack; render-artifact regressions must hold there too.
    { name: 'firefox', use: { ...devices['Desktop Firefox'] } },
  ],
  webServer: {
    command: 'pnpm build && pnpm start',
    env: { PORT: '3100', PACKS_CONFIG, DATA_DIR, E2E_UPLOAD_TOKEN },
    url: 'http://localhost:3100/api/items',
    timeout: 180_000,
    reuseExistingServer: false,
  },
});

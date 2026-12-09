import { defineConfig, devices } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, sep } from 'node:path';
import { zipSync } from 'fflate';

/** e2e pack registry: packs uploaded as the ItemEmbed plugin would (fixtures, uploads). */
const PACKS_CONFIG = fileURLToPath(new URL('./e2e/packs.json', import.meta.url));
/** Uploads go to a fresh directory each run; the uploadable e2e packs' token. */
const DATA_DIR = mkdtempSync(join(tmpdir(), 'mcr-e2e-data-'));
export const E2E_UPLOAD_TOKEN = 'e2e-upload-token';

/** Every file under `dir`, by its zip path. */
function filesOf(dir: string, root = dir, out: Record<string, Uint8Array> = {}): Record<string, Uint8Array> {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) filesOf(path, root, out);
    else out[relative(root, path).split(sep).join('/')] = new Uint8Array(readFileSync(path));
  }
  return out;
}

// The render-artifact fixtures, stored as if uploaded earlier: the server serves them as pack "fixtures" at start-up.
mkdirSync(join(DATA_DIR, 'packs', 'fixtures'), { recursive: true });
writeFileSync(
  join(DATA_DIR, 'packs', 'fixtures', 'pack.zip'),
  zipSync(filesOf(fileURLToPath(new URL('./e2e/fixtures/render-pack', import.meta.url)))),
);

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

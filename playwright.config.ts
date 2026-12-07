import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: 'e2e',
  timeout: 60_000,
  use: {
    baseURL: 'http://localhost:3100',
    launchOptions: { args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] },
  },
  webServer: {
    command: 'pnpm build && pnpm start',
    env: { PORT: '3100' },
    url: 'http://localhost:3100/api/items',
    timeout: 180_000,
    reuseExistingServer: false,
  },
});

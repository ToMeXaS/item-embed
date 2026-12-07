import { defineConfig } from 'vitest/config';

// Loading the vanilla pack takes ~5s per test file (vitest isolates files).
export default defineConfig({ test: { testTimeout: 60_000 } });

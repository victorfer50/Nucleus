import { defineConfig } from '@playwright/test';

// Tests de bout en bout sur l'application construite (out/), lancée par Electron.
export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 60_000,
  workers: 1,
  reporter: 'list',
});

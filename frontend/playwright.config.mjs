import {defineConfig} from '@playwright/test';

export default defineConfig({
  testDir: './browser',
  testMatch: '**/*.pw.mjs',
  use: {
    actionTimeout: 5000,
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
  },
  projects: [320, 390, 768, 1366].map((width) => ({
    name: String(width),
    use: {viewport: {width, height: 844}},
  })),
});

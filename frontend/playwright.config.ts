import { defineConfig, devices } from '@playwright/test';

/**
 * Browser-Tests gegen das gebaute Frontend und das echte Backend mit Daten im Speicher. Jeder Test
 * startet sein eigenes Backend (siehe e2e/fixtures.ts).
 */
export default defineConfig({
  testDir: 'e2e',
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    locale: 'de-DE',
    timezoneId: 'Europe/Berlin',
    trace: 'retain-on-failure',
    // Lokal lässt sich ein vorhandener Chrome nutzen, statt den von Playwright zu laden.
    ...(process.env.CHROME_PATH ? { launchOptions: { executablePath: process.env.CHROME_PATH } } : {}),
  },
  projects: [
    { name: 'handy', use: { ...devices['Pixel 7'] } },
    { name: 'rechner', use: { ...devices['Desktop Chrome'] } },
  ],
});
